#!/usr/bin/env python3
"""Tests for the measured cutover operation wrapper."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).with_name("run_blue_green_cutover_trial.py")


class CutoverTrialOperationTests(unittest.TestCase):
    def run_trial(self, root: Path, controller_exit: int) -> subprocess.CompletedProcess:
        load_script = root / "load.py"
        load_script.write_text("import time\ntime.sleep(3)\n")
        controller_script = root / "controller.py"
        controller_script.write_text(f"raise SystemExit({controller_exit})\n")
        accounts = root / "accounts.json"
        accounts.write_text("[]\n")
        names = ["requests.jsonl", "load-report.json", "load-stderr.log", "operation.json"]
        outputs = [root / name for name in names]
        return subprocess.run(
            [
                sys.executable, str(SCRIPT),
                "--load-script", str(load_script),
                "--accounts", str(accounts),
                "--load-output", str(outputs[0]),
                "--load-report", str(outputs[1]),
                "--load-stderr", str(outputs[2]),
                "--operation-output", str(outputs[3]),
                "--controller-script", str(controller_script),
                "--controller-config", str(root / "config.json"),
                "--candidate-sha", "a" * 40,
                "--base-url", "http://127.0.0.1:1",
                "--origin-url", "https://localhost",
                "--duration-seconds", "2",
                "--pre-deploy-seconds", "1",
            ],
            capture_output=True,
            text=True,
            check=False,
        )

    def test_starts_deploy_during_workload_and_records_both_results(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            result = self.run_trial(root, 0)
            self.assertEqual(result.returncode, 0, result.stderr)
            operation = json.loads((root / "operation.json").read_text())
            self.assertIsNotNone(operation["deployment_started_epoch"])
            self.assertLess(operation["deployment_started_epoch"], operation["deployment_finished_epoch"])
            self.assertEqual(operation["deployment_exit_code"], 0)
            self.assertEqual(operation["workload_exit_code"], 0)

    def test_reports_deployment_failure_after_workload_finishes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            result = self.run_trial(root, 7)
            self.assertEqual(result.returncode, 1)
            operation = json.loads((root / "operation.json").read_text())
            self.assertEqual(operation["deployment_exit_code"], 7)
            self.assertEqual(operation["workload_exit_code"], 0)


if __name__ == "__main__":
    unittest.main()
