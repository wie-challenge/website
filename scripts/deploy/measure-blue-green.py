#!/usr/bin/env python3
"""Measure loopback Nginx readiness and service cgroups around a disposable operation."""

import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
from urllib.error import URLError
from urllib.request import urlopen


UNITS = {
    "api_blue": "nasj-api@blue.service",
    "api_green": "nasj-api@green.service",
    "web_blue": "nasj-web@blue.service",
    "web_green": "nasj-web@green.service",
    "worker_blue": "nasj-worker@blue.service",
    "worker_green": "nasj-worker@green.service",
    "nginx": "nasj-bluegreen-nginx.service",
    "postgres": "postgresql@16-main.service",
    "broker": "rabbitmq-server.service",
}


def request(url: str, timeout: float) -> tuple[bool, float]:
    started = time.monotonic()
    try:
        with urlopen(url, timeout=timeout) as response:
            body = response.read(32768)
            if response.status != 200:
                return False, (time.monotonic() - started) * 1000
            if url.endswith("/api/health/ready"):
                return (b'"status":"ready"' in body or b'"status": "ready"' in body), (time.monotonic() - started) * 1000
            return True, (time.monotonic() - started) * 1000
    except (OSError, URLError, TimeoutError):
        return False, (time.monotonic() - started) * 1000


def cgroup_path(unit: str) -> Path | None:
    result = subprocess.run(["systemctl", "show", "--property=ControlGroup", "--value", unit], capture_output=True, text=True, timeout=2, check=False)
    group = result.stdout.strip().lstrip("/")
    if result.returncode or not group:
        return None
    path = Path("/sys/fs/cgroup") / group
    return path if path.is_dir() else None


def read_cgroup(path: Path | None) -> tuple[int, int]:
    if path is None:
        return 0, 0
    try:
        mem = int((path / "memory.current").read_text().strip())
    except (OSError, ValueError):
        mem = 0
    try:
        cpu_line = next(line for line in (path / "cpu.stat").read_text().splitlines() if line.startswith("usage_usec "))
        cpu = int(cpu_line.split()[1])
    except (OSError, ValueError, StopIteration):
        cpu = 0
    return mem, cpu


class Sampler:
    def __init__(self, base_url: str, interval: float = 0.25):
        self.base_url = base_url.rstrip("/")
        self.interval = interval
        self.stop_event = threading.Event()
        self.samples = []
        self.readiness = {"api": [], "web": []}
        self.cgroups = {label: cgroup_path(unit) for label, unit in UNITS.items()}

    def loop(self) -> None:
        previous_cpu = {}
        previous_time = time.monotonic()
        last_pg = 0.0
        last_pg_count = None
        cores = max(1, os.cpu_count() or 1)
        while not self.stop_event.is_set():
            started = time.monotonic()
            for kind, path in (("api", "/api/health/ready"), ("web", "/")):
                ok, latency = request(self.base_url + path, 2)
                self.readiness[kind].append({"ts": time.time(), "ok": ok, "latency_ms": round(latency, 3)})
            mem = {}
            cpu = {}
            for label, unit in UNITS.items():
                path = self.cgroups[label]
                if path is None or not path.exists():
                    path = cgroup_path(unit)
                    self.cgroups[label] = path
                mem[label], cpu[label] = read_cgroup(path)
            now = time.monotonic()
            elapsed = max(1e-6, now - previous_time)
            used = sum(max(0, cpu[key] - previous_cpu.get(key, cpu[key])) for key in cpu)
            capacity = elapsed * cores * 1_000_000
            cpu_pct = 100 * used / capacity if previous_cpu else 0
            previous_cpu, previous_time = cpu, now
            available = None
            try:
                available = int(next(line.split()[1] for line in Path("/proc/meminfo").read_text().splitlines() if line.startswith("MemAvailable:"))) * 1024
            except (OSError, StopIteration, ValueError):
                pass
            if now - last_pg >= 1:
                result = subprocess.run(["runuser", "-u", "postgres", "--", "psql", "-XAtq", "-d", "postgres", "-c", "SELECT count(*) FROM pg_stat_activity"], capture_output=True, text=True, timeout=3, check=False)
                last_pg_count = int(result.stdout.strip()) if result.returncode == 0 and result.stdout.strip().isdigit() else None
                last_pg = now
            self.samples.append({
                "ts": time.time(),
                "cpu_total_pct": round(cpu_pct, 2),
                "mem_available_bytes": available,
                "postgres_connections": last_pg_count,
                "cgroups": {key: {"memory_bytes": mem[key], "cpu_usage_usec": cpu[key]} for key in UNITS},
            })
            self.stop_event.wait(max(0, self.interval - (time.monotonic() - started)))

    def report(self) -> dict:
        api_latency = [x["latency_ms"] for x in self.readiness["api"] if x["ok"]]
        web_latency = [x["latency_ms"] for x in self.readiness["web"] if x["ok"]]
        def percentile95(values: list[float]) -> float | None:
            if not values:
                return None
            ordered = sorted(values)
            index = 0.95 * (len(ordered) - 1)
            low = int(index)
            high = min(low + 1, len(ordered) - 1)
            return round(ordered[low] + (ordered[high] - ordered[low]) * (index - low), 3)
        max_memory = {}
        for sample in self.samples:
            for unit, values in sample["cgroups"].items():
                max_memory[unit] = max(max_memory.get(unit, 0), values["memory_bytes"])
        return {
            "duration_seconds": round(self.samples[-1]["ts"] - self.samples[0]["ts"], 3) if len(self.samples) > 1 else 0,
            "samples": self.samples,
            "readiness": self.readiness,
            "summary": {
                "peak_combined_cpu_percent_of_guest": max((x["cpu_total_pct"] for x in self.samples), default=0),
                "peak_combined_cgroup_memory_bytes": max((sum(values["memory_bytes"] for values in sample["cgroups"].values()) for sample in self.samples), default=0),
                "peak_cgroup_memory_bytes": max_memory,
                "max_postgres_connections": max((x["postgres_connections"] or 0 for x in self.samples), default=0),
                "failed_readiness_probes": {name: sum(not x["ok"] for x in rows) for name, rows in self.readiness.items()},
                "api_ready_latency_ms_p95": percentile95(api_latency),
                "web_ready_latency_ms_p95": percentile95(web_latency),
            },
        }


def main() -> int:
    if len(sys.argv) < 4 or "--" not in sys.argv:
        print("usage: measure-blue-green.py CONFIG OUTPUT -- COMMAND [ARG ...]", file=sys.stderr)
        return 2
    sep = sys.argv.index("--")
    config = json.loads(Path(sys.argv[1]).read_text())
    sampler = Sampler(config["public_base_url"])
    thread = threading.Thread(target=sampler.loop, daemon=True)
    thread.start()
    command = subprocess.run(sys.argv[sep + 1:], check=False)
    sampler.stop_event.set()
    thread.join(timeout=5)
    state_path = Path(config["state_dir"]) / "state.json"
    state = json.loads(state_path.read_text()) if state_path.exists() else None
    output = {
        "command": sys.argv[sep + 1:],
        "command_exit_code": command.returncode,
        "state": state,
        **sampler.report(),
    }
    path = Path(sys.argv[2])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(output, sort_keys=True) + "\n")
    os.chmod(path, 0o600)
    print(json.dumps({"command_exit_code": command.returncode, "summary": output["summary"], "state": state}, sort_keys=True))
    return command.returncode


if __name__ == "__main__":
    raise SystemExit(main())
