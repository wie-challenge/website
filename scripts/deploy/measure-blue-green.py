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
    "assistant_worker": "nasj-ai-worker.service",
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


def read_cgroup(path: Path | None) -> tuple[int, int, int, int]:
    if path is None:
        return 0, 0, 0, 0
    try:
        mem = int((path / "memory.current").read_text().strip())
    except (OSError, ValueError):
        mem = 0
    try:
        cpu_line = next(line for line in (path / "cpu.stat").read_text().splitlines() if line.startswith("usage_usec "))
        cpu = int(cpu_line.split()[1])
    except (OSError, ValueError, StopIteration):
        cpu = 0
    try:
        values = dict(line.split() for line in (path / "cpu.stat").read_text().splitlines())
        throttled = int(values.get("throttled_usec", 0))
        nr_throttled = int(values.get("nr_throttled", 0))
    except (OSError, ValueError):
        throttled = nr_throttled = 0
    return mem, cpu, throttled, nr_throttled


def host_cpu_ticks() -> tuple[int, int]:
    fields = Path("/proc/stat").read_text().splitlines()[0].split()[1:]
    # guest and guest_nice are already included in user and nice.
    values = [int(value) for value in fields[:8]]
    idle = values[3] + (values[4] if len(values) > 4 else 0)
    return sum(values), idle


def pressure(path: str) -> dict | None:
    try:
        parsed = {}
        for line in Path(path).read_text().splitlines():
            parts = line.split()
            parsed[parts[0]] = {key: float(value) if "." in value else int(value) for key, value in (item.split("=", 1) for item in parts[1:])}
        return parsed
    except (OSError, ValueError):
        return None


class Sampler:
    def __init__(self, base_url: str, interval: float = 0.25):
        self.base_url = base_url.rstrip("/")
        self.interval = interval
        self.stop_event = threading.Event()
        self.samples = []
        self.readiness = {"api": [], "web": []}
        self.queue_probe_failures = 0
        self.postgres_probe_failures = 0
        self.cgroups = {label: cgroup_path(unit) for label, unit in UNITS.items()}

    def loop(self) -> None:
        previous_cpu = {}
        previous_throttled = {}
        previous_nr_throttled = {}
        previous_time = time.monotonic()
        previous_host_ticks = host_cpu_ticks()
        last_pg = 0.0
        last_pg_count = None
        last_pg_latency_ms = None
        last_queue = 0.0
        queue = None
        cores = max(1, os.cpu_count() or 1)
        while not self.stop_event.is_set():
            started = time.monotonic()
            for kind, path in (("api", "/api/health/ready"), ("web", "/")):
                ok, latency = request(self.base_url + path, 2)
                self.readiness[kind].append({"ts": time.time(), "ok": ok, "latency_ms": round(latency, 3)})
            mem, cpu, throttled, nr_throttled = {}, {}, {}, {}
            for label, unit in UNITS.items():
                path = self.cgroups[label]
                if path is None or not path.exists():
                    path = cgroup_path(unit)
                    self.cgroups[label] = path
                mem[label], cpu[label], throttled[label], nr_throttled[label] = read_cgroup(path)
            now = time.monotonic()
            elapsed = max(1e-6, now - previous_time)
            used = sum(max(0, cpu[key] - previous_cpu.get(key, cpu[key])) for key in cpu)
            capacity = elapsed * cores * 1_000_000
            service_cpu_pct = {key: round(100 * max(0, cpu[key] - previous_cpu.get(key, cpu[key])) / capacity, 3) for key in cpu}
            cpu_pct = 100 * used / capacity if previous_cpu else 0
            previous_cpu, previous_time = cpu, now
            host_ticks = host_cpu_ticks()
            total_delta = max(1, host_ticks[0] - previous_host_ticks[0])
            idle_delta = max(0, host_ticks[1] - previous_host_ticks[1])
            host_cpu_pct = 100 * (total_delta - idle_delta) / total_delta
            previous_host_ticks = host_ticks
            available = None
            try:
                available = int(next(line.split()[1] for line in Path("/proc/meminfo").read_text().splitlines() if line.startswith("MemAvailable:"))) * 1024
            except (OSError, StopIteration, ValueError):
                pass
            try:
                total_memory = int(next(line.split()[1] for line in Path("/proc/meminfo").read_text().splitlines() if line.startswith("MemTotal:"))) * 1024
            except (OSError, StopIteration, ValueError):
                total_memory = None
            if now - last_pg >= 1:
                pg_started = time.monotonic()
                try:
                    result = subprocess.run(["runuser", "-u", "postgres", "--", "psql", "-XAtq", "-d", "postgres", "-c", "SELECT count(*) FROM pg_stat_activity"], capture_output=True, text=True, timeout=3, check=False)
                except subprocess.TimeoutExpired:
                    result = None
                last_pg_count = int(result.stdout.strip()) if result and result.returncode == 0 and result.stdout.strip().isdigit() else None
                if last_pg_count is None:
                    self.postgres_probe_failures += 1
                last_pg_latency_ms = round((time.monotonic() - pg_started) * 1000, 3)
                last_pg = now
            if now - last_queue >= 1:
                try:
                    q = subprocess.run(["rabbitmqctl", "-q", "list_queues", "-p", "nasj-website", "name", "messages_ready", "messages_unacknowledged", "head_message_timestamp"], capture_output=True, text=True, timeout=3, check=False)
                except subprocess.TimeoutExpired:
                    self.queue_probe_failures += 1
                    q = None
                if q and q.returncode == 0:
                    queue = None
                    for line in q.stdout.splitlines():
                        parts = line.split("\t")
                        if parts and parts[0] == "nasouj.chat.v1" and len(parts) >= 3:
                            try:
                                head_ts = float(parts[3]) if len(parts) > 3 and parts[3] else None
                            except ValueError:
                                head_ts = None
                            queue = {"ready": int(parts[1]), "unacknowledged": int(parts[2]), "head_message_timestamp": head_ts, "oldest_ready_message_age_seconds": max(0, time.time() - head_ts / 1000) if head_ts and head_ts > 1e12 else (max(0, time.time() - head_ts) if head_ts else None)}
                elif q:
                    self.queue_probe_failures += 1
                last_queue = now
            self.samples.append({
                "ts": time.time(),
                "cpu_total_pct": round(cpu_pct, 2),
                "cpu_total_pct_of_guest_capacity": round(cpu_pct, 2),
                "cpu_host_pct_of_guest_capacity": round(host_cpu_pct, 2),
                "mem_available_bytes": available,
                "mem_total_bytes": total_memory,
                "memory_pressure": pressure("/proc/pressure/memory"),
                "io_pressure": pressure("/proc/pressure/io"),
                "postgres_connections": last_pg_count,
                "postgres_probe_latency_ms": last_pg_latency_ms,
                "assistant_queue": queue,
                "cgroups": {key: {"memory_bytes": mem[key], "cpu_usage_usec": cpu[key], "cpu_throttled_usec": throttled[key], "nr_throttled": nr_throttled[key], "cpu_percent_of_guest_capacity": service_cpu_pct[key]} for key in UNITS},
            })
            sample = self.samples[-1]
            for key in UNITS:
                sample["cgroups"][key]["cpu_throttled_usec_delta"] = max(0, throttled[key] - previous_throttled.get(key, throttled[key]))
                sample["cgroups"][key]["nr_throttled_delta"] = max(0, nr_throttled[key] - previous_nr_throttled.get(key, nr_throttled[key]))
            previous_throttled, previous_nr_throttled = throttled, nr_throttled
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
        max_service_cpu = {}
        throttle_usec = {}
        throttle_count = {}
        for sample in self.samples:
            for unit, values in sample["cgroups"].items():
                max_memory[unit] = max(max_memory.get(unit, 0), values["memory_bytes"])
                max_service_cpu[unit] = max(max_service_cpu.get(unit, 0), values["cpu_percent_of_guest_capacity"])
                throttle_usec[unit] = throttle_usec.get(unit, 0) + values.get("cpu_throttled_usec_delta", 0)
                throttle_count[unit] = throttle_count.get(unit, 0) + values.get("nr_throttled_delta", 0)
        pg_latency = [x["postgres_probe_latency_ms"] for x in self.samples if x["postgres_probe_latency_ms"] is not None]
        ready_queue = [x["assistant_queue"]["ready"] for x in self.samples if x["assistant_queue"]]
        unack_queue = [x["assistant_queue"]["unacknowledged"] for x in self.samples if x["assistant_queue"]]
        oldest_age = [x["assistant_queue"]["oldest_ready_message_age_seconds"] for x in self.samples if x["assistant_queue"] and x["assistant_queue"]["oldest_ready_message_age_seconds"] is not None]
        def p95(values: list[float]) -> float | None:
            if not values:
                return None
            ordered = sorted(values)
            return round(ordered[min(len(ordered) - 1, int(0.95 * (len(ordered) - 1)))], 3)
        return {
            "duration_seconds": round(self.samples[-1]["ts"] - self.samples[0]["ts"], 3) if len(self.samples) > 1 else 0,
            "samples": self.samples,
            "readiness": self.readiness,
            "summary": {
                "peak_combined_cpu_percent_of_guest": max((x["cpu_total_pct"] for x in self.samples), default=0),
                "peak_guest_cpu_percent_of_total_vcpu_capacity": max((x["cpu_host_pct_of_guest_capacity"] for x in self.samples), default=0),
                "peak_service_cpu_percent_of_guest_capacity": max_service_cpu,
                "peak_combined_cgroup_memory_bytes": max((sum(values["memory_bytes"] for values in sample["cgroups"].values()) for sample in self.samples), default=0),
                "peak_cgroup_memory_bytes": max_memory,
                "peak_guest_memory_used_bytes": max(((x["mem_total_bytes"] or 0) - (x["mem_available_bytes"] or 0) for x in self.samples), default=0),
                "guest_memory_total_bytes": next((x["mem_total_bytes"] for x in self.samples if x["mem_total_bytes"]), None),
                "max_postgres_connections": max((x["postgres_connections"] or 0 for x in self.samples), default=0),
                "postgres_probe_failures": self.postgres_probe_failures,
                "postgres_probe_latency_ms_p95": p95(pg_latency),
                "max_assistant_queue_ready": max(ready_queue, default=0),
                "max_assistant_queue_unacknowledged": max(unack_queue, default=0),
                "oldest_ready_message_age_seconds_peak": max(oldest_age, default=0),
                "assistant_queue_probe_failures": self.queue_probe_failures,
                "cgroup_cpu_throttled_usec_delta": throttle_usec,
                "cgroup_nr_throttled_delta": throttle_count,
                "peak_memory_pressure_some_avg10": max((s["memory_pressure"]["some"]["avg10"] for s in self.samples if s["memory_pressure"]), default=0),
                "peak_io_pressure_some_avg10": max((s["io_pressure"]["some"]["avg10"] for s in self.samples if s["io_pressure"]), default=0),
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
