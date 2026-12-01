#!/usr/bin/env python3
"""Run a fixed-rate assistant workload across one disposable blue-green cutover."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import sys
import time


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--load-script", type=Path, required=True)
    parser.add_argument("--accounts", type=Path, required=True)
    parser.add_argument("--load-output", type=Path, required=True)
    parser.add_argument("--load-report", type=Path, required=True)
    parser.add_argument("--load-stderr", type=Path, required=True)
    parser.add_argument("--operation-output", type=Path, required=True)
    parser.add_argument("--controller-script", type=Path, required=True)
    parser.add_argument("--controller-config", type=Path, required=True)
    parser.add_argument("--candidate-sha", required=True)
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--origin-url", required=True)
    parser.add_argument("--duration-seconds", type=int, default=60)
    parser.add_argument("--pre-deploy-seconds", type=int, default=20)
    parser.add_argument("--offered-rps", type=float, default=36)
    parser.add_argument("--assistant-offered-rps", type=float, default=0.5)
    parser.add_argument("--assistant-concurrency", type=int, default=4)
    parser.add_argument("--user-concurrency", type=int, default=4)
    parser.add_argument("--seed", type=int, default=2703)
    args = parser.parse_args()

    if args.duration_seconds <= args.pre_deploy_seconds or args.pre_deploy_seconds < 1:
        parser.error("duration must exceed a positive pre-deploy interval")
    for output in (args.load_output, args.load_report, args.load_stderr, args.operation_output):
        if output.exists():
            parser.error(f"refusing to overwrite trial output: {output}")
        output.parent.mkdir(parents=True, exist_ok=True)

    workload = [
        sys.executable,
        str(args.load_script),
        "--base-url", args.base_url,
        "--origin-url", args.origin_url,
        "--accounts", str(args.accounts),
        "--output", str(args.load_output),
        "--duration-seconds", str(args.duration_seconds),
        "--concurrency", str(args.user_concurrency),
        "--assistant-every", "1",
        "--assistant-concurrency", str(args.assistant_concurrency),
        "--rate-matched",
        "--offered-rps", str(args.offered_rps),
        "--assistant-offered-rps", str(args.assistant_offered_rps),
        "--seed", str(args.seed),
    ]
    args.load_report.parent.mkdir(parents=True, exist_ok=True)
    args.load_stderr.parent.mkdir(parents=True, exist_ok=True)
    started_epoch = time.time()
    with args.load_report.open("x") as stdout, args.load_stderr.open("x") as stderr:
        load = subprocess.Popen(workload, stdout=stdout, stderr=stderr)
        deployment_started_epoch = None
        deployment_finished_epoch = None
        deployment = None
        try:
            deadline = time.monotonic() + args.pre_deploy_seconds
            while time.monotonic() < deadline:
                if load.poll() is not None:
                    break
                time.sleep(min(0.2, deadline - time.monotonic()))
            if load.poll() is None:
                deployment_started_epoch = time.time()
                deployment = subprocess.run(
                    [
                        sys.executable,
                        str(args.controller_script),
                        str(args.controller_config),
                        "deploy",
                        args.candidate_sha,
                    ],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                deployment_finished_epoch = time.time()
            load_exit = load.wait(timeout=max(300, args.duration_seconds * 5))
        except Exception:
            load.terminate()
            try:
                load.wait(timeout=10)
            except subprocess.TimeoutExpired:
                load.kill()
                load.wait()
            raise

    operation = {
        "workload_process_started_epoch": started_epoch,
        "deployment_started_epoch": deployment_started_epoch,
        "deployment_finished_epoch": deployment_finished_epoch,
        "deployment_exit_code": deployment.returncode if deployment else None,
        "deployment_stdout": deployment.stdout if deployment else "",
        "deployment_stderr": deployment.stderr if deployment else "",
        "workload_exit_code": load_exit,
        "workload_command": workload,
        "candidate_sha": args.candidate_sha,
        "offered_rps": args.offered_rps,
        "assistant_offered_rps": args.assistant_offered_rps,
        "assistant_concurrency": args.assistant_concurrency,
        "duration_seconds": args.duration_seconds,
        "seed": args.seed,
    }
    with args.operation_output.open("x") as output:
        output.write(json.dumps(operation, sort_keys=True) + "\n")
    if deployment is None or deployment.returncode or load_exit:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
