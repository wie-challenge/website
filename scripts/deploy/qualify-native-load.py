#!/usr/bin/env python3
"""Reproducible HTTP/API/assistant load for the isolated NASJ qualification guest.

Input JSON is a list of {"email": ..., "password": ...} disposable accounts.
Each virtual user logs in once, then repeatedly requests the public website,
authenticated /me and /me/responsibilities, and (at the configured ratio) the
real NDJSON assistant endpoint. Each request is emitted as one JSONL record.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import http.cookiejar
import json
import random
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path


def percentile(values: list[float], p: float) -> float | None:
    if not values:
        return None
    values = sorted(values)
    pos = (len(values) - 1) * p
    low = int(pos)
    high = min(low + 1, len(values) - 1)
    return round(values[low] + (values[high] - values[low]) * (pos - low), 2)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--origin-url", help="browser Origin; defaults to base-url")
    parser.add_argument("--accounts", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--duration-seconds", type=float, default=60)
    parser.add_argument("--concurrency", type=int, default=4)
    parser.add_argument("--assistant-every", type=int, default=0, help="one assistant stream every N request cycles; 0 disables")
    parser.add_argument("--assistant-concurrency", type=int, default=1)
    parser.add_argument("--think-time-ms", type=int, default=250)
    parser.add_argument("--seed", type=int, default=2703)
    parser.add_argument("--target-rps", type=float, default=0, help="aggregate request-start rate; 0 uses closed-loop pacing")
    args = parser.parse_args()
    if args.duration_seconds <= 0 or args.concurrency <= 0 or args.assistant_every < 0 or args.assistant_concurrency <= 0 or args.think_time_ms < 0 or args.target_rps < 0:
        parser.error("duration/concurrency must be positive and assistant-every nonnegative")
    accounts = json.loads(args.accounts.read_text())
    if not accounts:
        parser.error("at least one disposable account is required")
    base = args.base_url.rstrip("/")
    origin = args.origin_url or base
    end = time.monotonic() + args.duration_seconds
    stop = threading.Event()
    guard = threading.Lock()
    pace_lock = threading.Lock()
    next_request_at = time.monotonic()
    rows: list[dict] = []
    cycle = 0

    def pace_request() -> None:
        nonlocal next_request_at
        if args.target_rps <= 0:
            return
        with pace_lock:
            scheduled = max(next_request_at, time.monotonic())
            next_request_at = scheduled + 1 / args.target_rps
        delay = scheduled - time.monotonic()
        if delay > 0:
            time.sleep(delay)

    def request(opener, method: str, path: str, body=None, headers: dict | None = None) -> dict:
        pace_request()
        started = time.monotonic()
        started_epoch = time.time()
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            base + path,
            data=data,
            method=method,
            headers={"Origin": origin, "Content-Type": "application/json", "Accept": "application/json", **(headers or {})},
        )
        status = 0
        first_token_ms = None
        event_types: list[str] = []
        assistant_text = ""
        request_ids: list[str] = []
        response_json = None
        set_cookies: list[str] = []
        error = None
        try:
            with opener.open(req, timeout=65) as res:
                status = res.status
                set_cookies = [value.split(";", 1)[0] for value in res.headers.get_all("Set-Cookie", [])]
                if path.endswith("/assistant/chat"):
                    while line := res.readline():
                        if not line.strip():
                            continue
                        event = json.loads(line)
                        event_types.append(event.get("type", "?"))
                        if event.get("requestId"):
                            request_ids.append(event["requestId"])
                        if event.get("type") == "delta":
                            assistant_text += event.get("text", "")
                        if event.get("type") == "delta" and first_token_ms is None:
                            first_token_ms = (time.monotonic() - started) * 1000
                else:
                    payload = res.read()
                    if path.startswith("/api/") and payload:
                        try:
                            response_json = json.loads(payload)
                        except json.JSONDecodeError:
                            pass
        except urllib.error.HTTPError as exc:
            status = exc.code
            error = f"HTTP_{exc.code}"
            payload = exc.read()
            try:
                response_json = json.loads(payload)
            except json.JSONDecodeError:
                pass
        except (OSError, urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            error = type(exc).__name__
        elapsed = (time.monotonic() - started) * 1000
        return {"op": path, "status": status, "started_epoch": started_epoch, "finished_epoch": time.time(), "latency_ms": round(elapsed, 2), "first_token_ms": round(first_token_ms, 2) if first_token_ms is not None else None, "ndjson_events": event_types, "assistant_text": assistant_text, "request_ids": request_ids, "set_cookies": set_cookies, "response_json": response_json, "error": error}

    def user_loop(index: int) -> None:
        nonlocal cycle
        account = accounts[index % len(accounts)]
        jar = http.cookiejar.CookieJar()
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
        login = request(opener, "POST", "/api/auth/sign-in/email", {"email": account["email"], "password": account["password"]})
        login["op"] = "login"
        with guard:
            rows.append(login)
        if login["status"] != 200:
            return
        cookie_header = "; ".join(login["set_cookies"])
        me = request(opener, "GET", "/api/v1/me", headers={"Cookie": cookie_header})
        with guard:
            rows.append(me)
        csrf = (me.get("response_json") or {}).get("csrfToken")
        if me["status"] != 200 or not csrf:
            return
        rng = random.Random(args.seed + index)
        while time.monotonic() < end and not stop.is_set():
            cycle += 1
            for path in ("/", "/api/v1/me", "/api/v1/me/responsibilities"):
                row = request(opener, "GET", path, headers={"Cookie": cookie_header})
                with guard:
                    rows.append(row)
            if args.think_time_ms:
                time.sleep(args.think_time_ms / 1000)

    def assistant_loop(index: int) -> None:
        account_index = (index + args.concurrency) % len(accounts)
        account = accounts[account_index]
        jar = http.cookiejar.CookieJar()
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
        login = request(opener, "POST", "/api/auth/sign-in/email", {"email": account["email"], "password": account["password"]})
        login["op"] = "assistant-login"
        with guard:
            rows.append(login)
        if login["status"] != 200:
            return
        cookie_header = "; ".join(login["set_cookies"])
        me = request(opener, "GET", "/api/v1/me", headers={"Cookie": cookie_header})
        with guard:
            rows.append(me)
        csrf = (me.get("response_json") or {}).get("csrfToken")
        if me["status"] != 200 or not csrf:
            return
        sequence = 0
        while time.monotonic() < end and not stop.is_set():
            marker = f"LOAD_USER_{account_index}_SEED_{args.seed}_{sequence}"
            row = request(opener, "POST", "/api/v1/assistant/chat", {"language": ("en", "fr", "ar")[account_index % 3], "messages": [{"role": "user", "content": "Qualification stream test " + marker}]}, {"Cookie": cookie_header, "X-CSRF-Token": csrf, "Accept": "application/x-ndjson"})
            row["assistant_complete"] = row["ndjson_events"][-1:] == ["done"]
            row["assistant_marker_echoed"] = marker in row["assistant_text"]
            with guard:
                rows.append(row)
            sequence += 1
            if args.assistant_every > 1:
                time.sleep(args.think_time_ms * args.assistant_every / 1000)

    started = time.time()
    pool_workers = args.concurrency + (args.assistant_concurrency if args.assistant_every else 0)
    with concurrent.futures.ThreadPoolExecutor(max_workers=pool_workers) as pool:
        futures = [pool.submit(user_loop, i) for i in range(args.concurrency)]
        if args.assistant_every:
            futures += [pool.submit(assistant_loop, i) for i in range(args.assistant_concurrency)]
        for future in futures:
            future.result()
    finished = time.time()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w") as stream:
        for row in rows:
            safe_row = {key: value for key, value in row.items() if key not in ("set_cookies", "response_json")}
            safe_row["cookie_count"] = len(row.get("set_cookies", []))
            safe_row["csrf_token_present"] = bool((row.get("response_json") or {}).get("csrfToken"))
            stream.write(json.dumps({"ts": time.time(), **safe_row}, sort_keys=True) + "\n")
    latencies = [row["latency_ms"] for row in rows if row["op"] not in ("login", "assistant-login") and row["status"]]
    website_latencies = [row["latency_ms"] for row in rows if row["op"] == "/" and row["status"]]
    authenticated_latencies = [row["latency_ms"] for row in rows if row["op"].startswith("/api/v1/me") and row["status"]]
    errors = [row for row in rows if row["error"] or not (200 <= row["status"] < 400) or row.get("assistant_complete") is False or row.get("assistant_marker_echoed") is True]
    assistant = [row for row in rows if row["op"].endswith("/assistant/chat")]
    report = {"started_epoch": started, "finished_epoch": finished, "duration_seconds": round(finished - started, 2), "configured_concurrency": args.concurrency, "assistant_concurrency": args.assistant_concurrency if args.assistant_every else 0, "think_time_ms": args.think_time_ms, "configured_duration_seconds": args.duration_seconds, "assistant_every": args.assistant_every, "seed": args.seed, "request_count": len(rows), "throughput_rps": round(len(rows) / max(0.001, finished - started), 3), "website_requests_per_second": round(sum(row["op"] == "/" for row in rows) / max(0.001, finished - started), 3), "error_count": len(errors), "assistant_streams": len(assistant), "assistant_completed": sum(bool(row.get("assistant_complete")) for row in assistant), "assistant_first_token_ms_p50": percentile([row["first_token_ms"] for row in assistant if row["first_token_ms"] is not None], .5), "assistant_completion_ms_p95": percentile([row["latency_ms"] for row in assistant if row.get("assistant_complete")], .95), "latency_ms": {"website_p50": percentile(website_latencies, .5), "website_p95": percentile(website_latencies, .95), "website_p99": percentile(website_latencies, .99), "authenticated_api_p50": percentile(authenticated_latencies, .5), "authenticated_api_p95": percentile(authenticated_latencies, .95), "authenticated_api_p99": percentile(authenticated_latencies, .99), "all_http_p50": percentile(latencies, .5), "all_http_p95": percentile(latencies, .95), "all_http_p99": percentile(latencies, .99)}, "output": str(args.output)}
    print(json.dumps(report, sort_keys=True))
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
