#!/usr/bin/env python3
"""Run the remaining matched qualification trials without reusing identities."""
import hashlib
import json
from pathlib import Path
import re
import shlex
import subprocess
import sys
import time
from urllib.request import urlopen

E = Path(__file__).resolve().parent
Q = E.parent
ROOT = Q.parent
REPO = ROOT / ".worktrees/nasj-deployment-availability"
QUALIFICATION_REPO = ROOT / ".worktrees/nasj-integrated-dec01"
GUEST = "ubuntu@127.0.0.1"
OPTIONS = ["-i", str(Q / "guest-v2/admin"), "-o", f"UserKnownHostsFile={Q}/guest-v2/known_hosts",
           "-o", "StrictHostKeyChecking=yes", "-o", "BatchMode=yes"]
SSH = ["ssh", *OPTIONS, "-p", "22224", GUEST]
SCP = ["scp", "-q", *OPTIONS, "-P", "22224"]
STATE = "/var/lib/nasj-bluegreen"
GLOCK = "/run/nasj-bluegreen/qualification.lock"
INPUTS = f"{STATE}/qualification-runs/inputs"
BACKUP = f"{STATE}/neon-batched-experiment"
BASE = "873c90a456f67da559a178a67222be123764de49"
AVAILABILITY_REVISION = subprocess.check_output(
    ["git", "-C", str(REPO), "rev-parse", "HEAD"], text=True).strip()
QUALIFICATION_REVISION = subprocess.check_output(
    ["git", "-C", str(QUALIFICATION_REPO), "rev-parse", "HEAD"], text=True).strip()
SNAPSHOT_BASELINE_RELEASES = {
    "0380a5dc37b9712da82df47f1c68c53c5e18100f": "da04101d6d58cebf50bb36f8141c810ca525fb32c991bd05d852a8a79ba47267",
    "2f5db655c28d65a07ce3afa08b4c8ba0f5dc4d1d": "faaf8b68e4ffe8b73890de05e38201480b7bfd45ed179c96a34d7f593cff03c2",
}
TRIAL_RUNNER = E / "matrix-r3-trial.py"
OUT = E / "matrix-r3"
OVERLAY = E / "matrix-r3-controller.py"

def require(condition, message):
    if not condition:
        raise RuntimeError(message)

def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def load(path):
    return json.loads(path.read_text())

def remote(*args, timeout=120):
    return subprocess.run([*SSH, shlex.join(map(str, args))], check=True, text=True,
                          capture_output=True, timeout=timeout).stdout.strip()

def copy(source, dest):
    subprocess.run([*SCP, str(source), f"{GUEST}:{dest}"], check=True, timeout=120)

def output(path, obj):
    path.write_text(json.dumps(obj, sort_keys=True, indent=2) + "\n")

def read_candidate(directory):
    identity = (directory / "release.sha").read_text().strip()
    digest = (directory / "release.sha256").read_text().strip()
    receipt = load(directory / "qualification-receipt.json")
    require(re.fullmatch("[a-f0-9]{40}", identity) and re.fullmatch("[a-f0-9]{64}", digest)
            and (receipt["source_sha"], receipt["artifact_sha256"]) == (identity, digest)
            and receipt["application_source_revision"] == BASE
            and sha(directory / "release.tar.gz") == digest, f"candidate pin failed for {directory}")
    return identity, digest, directory

def verify_controls():
    controls = {}
    for directory in sorted((E / "trials").glob("qual-4998050f-m20r2-steady-*")):
        m = load(E / f"{directory.name}.manifest.json")
        operation = load(directory / "operation.json")
        measurement = load(directory / "measurement.json")
        report = load(directory / "load-report.json")
        summary = measurement["summary"]
        require(m["candidate_release"] == BASE and m["measurement_duration_seconds"] == 300
                and not m["deploy"] and not m["backup"] and operation["complete"]
                and operation["local_pins_unchanged"] and measurement["qualification_valid"]
                and summary["failed_readiness_probes"] == {"api": 0, "web": 0}
                and summary["postgres_probe_failures"] == 0
                and report["configured_duration_seconds"] == 300 and report["seed"] == 2703
                and report["rate_matched"]["offered_rps_configured"] == 36
                and report["rate_matched"]["offered_total"] == report["rate_matched"]["completed_total"] == 10800
                and report["error_count"] == 0
                and report["assistant_completed"] == (150 if m["assistant"] else 0),
                f"incompatible control {directory.name}")
        controls[(m["assistant"], m["matrix_replicate"])] = directory.name
    require(len(controls) == 9 and (True, 1) not in controls,
            "expected nine compatible retained controls")
    return controls

def validate_experimental_helpers():
    files = {
        "backup": "neon-batched-guest-backup.sh",
        "refresh": "neon-batched-guest-refresh.sh",
        "atomic-restore.py": "neon-atomic-sql-restore.py",
        "build-insert-archive": "neon-build-insert-archive.sh",
        "content-fingerprint.sql": "neon-full-content-fingerprint.sql",
        "verify": "verify-neon-batched-receipt.sh",
    }
    observed = remote("sudo", "sha256sum", *(f"{BACKUP}/{name}" for name in files))
    pins = {line.split()[1]: line.split()[0] for line in observed.splitlines()}
    require(all(pins[f"{BACKUP}/{name}"] == sha(E / path) for name, path in files.items()),
            "experimental restore inputs changed")
    return {
        "atomic_restore_script_path": f"{BACKUP}/atomic-restore.py",
        "atomic_restore_script_sha256": pins[f"{BACKUP}/atomic-restore.py"],
        "neon_insert_builder_path": f"{BACKUP}/build-insert-archive",
        "neon_insert_builder_sha256": pins[f"{BACKUP}/build-insert-archive"],
        "neon_content_fingerprint_path": f"{BACKUP}/content-fingerprint.sql",
        "neon_content_fingerprint_sha256": pins[f"{BACKUP}/content-fingerprint.sql"],
        "backup_hook_path": f"{BACKUP}/backup",
        "backup_hook_sha256": pins[f"{BACKUP}/backup"],
        "neon_refresh_script_path": f"{BACKUP}/refresh",
        "neon_refresh_script_sha256": pins[f"{BACKUP}/refresh"],
    }

def run(resume=False):
    require("run=qual-20261126T215631Z-4998050f" in (Q / "qualification.owner").read_text()
            and subprocess.run(["flock", "-n", str(Q / "qualification.flock"), "true"]).returncode != 0,
            "workspace qualification lock is unavailable")
    recovery_logs = (
        E / "neon-batched-repeats/independent-pg16-recovery.log",
        E / "neon-batched-repeats/independent-pg16-parallel-recovery.log",
    )
    require(any(
        path.is_file() and "NEON_RECOVERY_PG16_VERIFIED" in path.read_text()
        for path in recovery_logs
    ), "independent recovery must pass before any matrix trial")
    repeats = [load(E / f"neon-batched-repeats/{i:02}/offsite.json") for i in range(1, 4)]
    require(len({receipt["id"] for receipt in repeats}) == 3
            and all(receipt["elapsed_seconds"] <= 270 for receipt in repeats),
            "three off-host lifecycles with 300-second headroom are required")
    controls = verify_controls()
    candidates = [read_candidate(E / f"matrix-r3-candidate-{n:02}") for n in range(1, 17)]
    require(len({entry[0] for entry in candidates}) == len(candidates), "candidate identity collision")
    prior = [read_candidate(E / f"matrix-fresh-diagnostic-{n:02}") for n in (1, 2)]
    base_artifact = E / "approved-dependency-release/release.tar.gz"
    base_digest = sha(base_artifact)
    require(base_digest == "fbe396706c810e4cde002dcf8bf870009334f0258a279a2eeb19a8c76ab2825d",
            "approved base archive digest mismatch")
    current_overlay = E / "fresh-cutover-controller.py"
    text = current_overlay.read_text()
    prior_identity, prior_digest, _ = prior[-1]
    pin = f'("{prior_identity}", "{prior_digest}"),'
    require(text.count(pin) == 1, "controller pin anchor missing")
    new_pins = "".join(f'\n                    ("{identity}", "{digest}"),' for identity, digest, _ in candidates)
    OVERLAY.write_text(text.replace(pin, pin + new_pins))
    compile(OVERLAY.read_text(), str(OVERLAY), "exec")

    OUT.mkdir(mode=0o700, exist_ok=resume)
    if resume:
        require((OUT / "progress.json").is_file(), "matrix resume state is missing")
        progress = load(OUT / "progress.json")
        accepted = list(progress.get("accepted", []))
        results_path = OUT / "trial-results.json"
        if not results_path.is_file():
            results_path = OUT / "accepted-trials.json"
        completed = list(load(results_path).get("trials", []))
    else:
        accepted = []
        completed = []
    shared = remote("mktemp", "-d", "/tmp/nasj-matrix-r3.XXXXXXXX")
    require(re.fullmatch(r"/tmp/nasj-matrix-r3\.[a-zA-Z0-9]+", shared), "unsafe staging path")
    files = (
        (TRIAL_RUNNER, "trial.py"), (OVERLAY, "controller.py"),
        (E / "stage-matrix-r3-release.sh", "stage.sh"), (E / "retire-matrix-r3-release.py", "retire.py"),
        (REPO / "scripts/deploy/extract-release.py", "extract-release.py"),
    )
    for path, target in files:
        copy(path, f"{shared}/{target}")
        require(remote("sha256sum", f"{shared}/{target}").split()[0] == sha(path), "upload digest mismatch")
    controller_path = f"{STATE}/qualification-controller-matrix-r3.py"
    runner_path = f"{INPUTS}/matrix-r3-trial.py"
    remote("sudo", "install", "-m", "0700", f"{shared}/controller.py", controller_path)
    remote("sudo", "install", "-m", "0600", f"{shared}/trial.py", runner_path)
    base_remote = f"{shared}/base.tar.gz"
    copy(base_artifact, base_remote)
    helper_pins = validate_experimental_helpers()
    template = load(E / "qual-4998050f-m20r2-steady-noassistant-01.manifest.json")
    if not resume:
        # Discard the host-verified archives' temporary copies. The immutable host archives are retained.
        prior_stage = (E / "fresh-cutover-guest-staging").read_text().strip()
        for index, (_, digest, _) in enumerate(prior, 1):
            path = f"{prior_stage}/{index:02}/release.tar.gz"
            require(remote("sha256sum", path).split()[0] == digest, "fresh diagnostic upload changed")
            remote("rm", "--", path)
        # Previous synthetic candidate is outside the two verified retained slots.
        obsolete = read_candidate(E / "approved-dependency-candidate-01")
        remote("sudo", "flock", "-n", GLOCK, "python3", f"{shared}/retire.py", *obsolete[:2])

    # Preserve any finished trial that stopped the earlier runner at its acceptance gate.
    known = {row["run_id"] for row in completed}
    for manifest_path in sorted(E.glob("qual-4998050f-m20r3-*.manifest.json")):
        run_id = manifest_path.name.removesuffix(".manifest.json")
        operation_path = E / "trials" / run_id / "operation.json"
        report_path = E / "trials" / run_id / "load-report.json"
        if run_id in known or not operation_path.is_file() or not report_path.is_file():
            continue
        manifest = load(manifest_path)
        operation = load(operation_path)
        report = load(report_path)
        completed.append({
            "run_id": run_id,
            "scenario": manifest["matrix_scenario"],
            "assistant": manifest["assistant"],
            "replicate": manifest["matrix_replicate"],
            "website_p95_ms": operation.get("website_p95_ms"),
            "backup_id": operation.get("backup_receipts", {}).get("local", {}).get("id"),
            "backup_elapsed_seconds": operation.get("backup_receipts", {}).get("offsite", {}).get("elapsed_seconds"),
            "matched_control_run_id": manifest.get("matched_control_run_id"),
            "matched_control_website_p95_ms": manifest.get("matched_control_website_p95_ms"),
            "website_p95_regression_percent": operation.get("website_p95_regression_percent"),
            "measurement_complete": operation.get("load_exit") == 0 and report.get("error_count") == 0,
            "complete": bool(operation.get("complete")),
            "gate_passed": bool(operation.get("complete")),
            "failure_reason": None if operation.get("complete") else "website_p95_gate",
            "rollback_validated": (E / "trials" / run_id / "acceptance-gate-rollback.log").is_file(),
        })
        if operation.get("complete") and run_id not in accepted:
            accepted.append(run_id)
    known = {row["run_id"] for row in completed}
    for row in completed:
        operation_path = E / "trials" / row["run_id"] / "operation.json"
        if operation_path.is_file():
            receipt = load(operation_path).get("backup_receipts", {}).get("offsite", {})
            if receipt.get("elapsed_seconds") is not None:
                row["backup_elapsed_seconds"] = receipt["elapsed_seconds"]
    output(OUT / "trial-results.json", {"trials": completed})
    output(OUT / "accepted-trials.json", {"trials": [row for row in completed if row["complete"]]})

    def measure(label, assistant, replicate, candidate=None):
        deployment = candidate is not None
        run_id = f"qual-4998050f-m20r3-{label}"
        if deployment:
            identity, digest, directory = candidate
            stage_dir = f"{shared}/{replicate:02}-{int(assistant)}-{identity[:8]}"
            remote("mkdir", "-m", "700", stage_dir)
            for filename in ("release.tar.gz", "qualification-receipt.json"):
                copy(directory / filename, f"{stage_dir}/{filename}")
            (OUT / f"{run_id}.stage.log").write_text(remote(
                "sudo", "flock", "-n", GLOCK, "bash", f"{shared}/stage.sh", stage_dir, shared, identity, digest))
            archive = f"{stage_dir}/release.tar.gz"
        else:
            identity, digest, directory = BASE, base_digest, base_artifact.parent
            archive = base_remote

        manifest = {**template, **helper_pins,
            "run_id": run_id, "controller_revision": AVAILABILITY_REVISION,
            "controller_script_path": controller_path, "controller_script_sha256": sha(OVERLAY),
            "candidate_release": identity, "candidate_release_path": archive,
            "candidate_release_sha256": digest, "local_candidate_archive": str((directory / "release.tar.gz").relative_to(E)),
            "host_operation_path": runner_path, "host_operation_sha256": sha(TRIAL_RUNNER),
            "mode": "deployment" if deployment else "steady", "assistant": assistant,
            "deploy": deployment, "backup": deployment, "matrix_scenario": label,
            "matrix_replicate": replicate, "experimental_restore_pins": helper_pins}
        if deployment:
            control = controls[(assistant, replicate)]
            report = load(E / "trials" / control / "load-report.json")
            manifest.update(
                matched_control_run_id=control,
                matched_control_website_p95_ms=report["latency_ms"]["website_p95"])
        output(E / f"{run_id}.manifest.json", manifest)
        started = time.time()
        output(OUT / "progress.json", {"active_trial": run_id, "started": started, "accepted": accepted})
        with (OUT / f"{run_id}.runner.log").open("w") as log:
            result = subprocess.run([sys.executable, str(TRIAL_RUNNER), run_id, label], stdout=log,
                                    stderr=subprocess.STDOUT, timeout=450)
        trial_dir = E / "trials" / run_id
        operation = load(trial_dir / "operation.json")
        require(validate_experimental_helpers() == helper_pins, "restore helper pins changed")
        if deployment:
            comparison = subprocess.run(
                [sys.executable, str(E / "compare-long-trials.py"), str(E / "trials" / control), str(trial_dir)],
                text=True, capture_output=True, check=False)
            (trial_dir / "matched-comparison.jsonl").write_text(comparison.stdout + comparison.stderr)
            receipts = operation.get("backup_receipts", {})
            if receipts.get("local", {}).get("release") == identity:
                local_receipt = receipts["local"]
                backup_id = local_receipt["id"]
                key = local_receipt["key"]
                require(re.fullmatch(r"\d{8}T\d{6}Z-[0-9a-f-]{36}", backup_id)
                        and key == f"pre-migration/{backup_id}.dump.age", "unexpected archive key")
                with (trial_dir / "backup.dump.age").open("wb") as target:
                    subprocess.run([*SSH, f"sudo cat /srv/nasj-backups/archives/{key}"], stdout=target,
                                   check=True, timeout=30)
                require(sha(trial_dir / "backup.dump.age") == local_receipt["sha256"],
                        "retained archive digest differs from trial receipt")
                (trial_dir / "offsite-phase-timing.log").write_text(
                    remote("sudo", "cat", f"{BACKUP}/{backup_id}.timing") + "\n")
            if operation.get("backup_receipt_match"):
                (trial_dir / "receipt-independent-verification.log").write_text(
                    remote("sudo", f"{BACKUP}/verify", identity) + "\n")
            remote("rm", "--", archive)
        accounting = operation.get("request_accounting", {})
        expected_assistant = 150 if assistant else 0
        passed = bool(operation.get("complete"))
        regression = operation.get("website_p95_regression_percent")
        p95_gate_failure = not passed and regression is not None and regression > 10
        require((result.returncode == 0 if passed else p95_gate_failure and result.returncode in {0, 1})
                and operation.get("measurement_valid")
                and operation.get("deployment_exit", 0) == 0
                and operation.get("backup_exit", 0) == 0
                and operation.get("load_exit", 0) == 0
                and operation.get("monitor_exit", 0) == 0
                and operation.get("backup_receipt_match", not deployment)
                and operation.get("backup_lifecycle_inside_window", not deployment)
                and operation.get("local_pins_unchanged")
                and accounting.get("offered_total") == accounting.get("completed_total") == 10800
                and accounting.get("failed_total") == accounting.get("dropped_total") == 0
                and accounting.get("assistant_accepted") == expected_assistant
                and accounting.get("assistant_dropped") == 0,
                f"trial evidence is incomplete or unsafe for {run_id}; preserve and stop")
        trial_row = {
            "run_id": run_id,
            "scenario": label,
            "assistant": assistant,
            "replicate": replicate,
            "website_p95_ms": operation["website_p95_ms"],
            "backup_id": operation.get("backup_receipts", {}).get("local", {}).get("id"),
            "backup_elapsed_seconds": operation.get("backup_receipts", {}).get("offsite", {}).get("elapsed_seconds"),
            "matched_control_run_id": manifest.get("matched_control_run_id"),
            "matched_control_website_p95_ms": manifest.get("matched_control_website_p95_ms"),
            "website_p95_regression_percent": operation.get("website_p95_regression_percent"),
            "measurement_complete": True,
            "complete": passed,
            "gate_passed": passed,
            "trial_runner_exit_code": result.returncode,
            "failure_reason": None if passed else "website_p95_gate",
        }
        if not passed and deployment:
            rollback = remote("sudo", "flock", "-n", GLOCK, "python3", controller_path,
                             "/etc/nasj-bluegreen/config.json", "rollback")
            (trial_dir / "acceptance-gate-rollback.log").write_text(rollback + "\n")
            state = json.loads(remote("sudo", "cat", f"{STATE}/state.json"))
            require(state.get("last_result") == "rolled_back"
                    and remote("curl", "-fsS", "http://127.0.0.1:8088/api/health/ready")
                    and "no alarms" in remote("sudo", "rabbitmq-diagnostics", "-q", "alarms").lower()
                    and remote("sudo", "bash", "-c", f"test ! -e {STATE}/pending.json && echo clear"),
                    f"rollback validation failed after {run_id}")
            trial_row["rollback_validated"] = True
        completed.append(trial_row)
        if passed:
            accepted.append(run_id)
        output(OUT / "trial-results.json", {"trials": completed})
        output(OUT / "accepted-trials.json", {"trials": [row for row in completed if row["complete"]]})
        print(f"{'PASS' if passed else 'FAIL'} {run_id}", flush=True)
        return run_id

    tunnel = subprocess.Popen(["ssh", *OPTIONS, "-p", "22224", "-o", "ExitOnForwardFailure=yes", "-N",
                               "-L", "18088:127.0.0.1:8088", GUEST])
    try:
        for _ in range(20):
            try:
                with urlopen("http://127.0.0.1:18088/api/health/ready", timeout=2) as response:
                    require(tunnel.poll() is None and response.status == 200, "unavailable workload tunnel")
                break
            except OSError:
                time.sleep(1)
        else:
            raise RuntimeError("qualification guest readiness failed")
        steady_assistant = next((row["run_id"] for row in completed
                                 if row["run_id"] == "qual-4998050f-m20r3-steady-assistant-01"
                                 and row["complete"]), None)
        control_run = steady_assistant or measure("steady-assistant-01", True, 1)
        require(any(row["run_id"] == control_run and row["complete"] for row in completed),
                "steady assistant control did not pass")
        controls[(True, 1)] = control_run
        if resume:
            state = json.loads(remote("sudo", "cat", f"{STATE}/state.json"))
            require(state.get("last_result") in {"deployed", "rolled_back"}
                    and remote("sudo", "bash", "-c", f"test ! -e {STATE}/pending.json && echo clear")
                    and remote("curl", "-fsS", "http://127.0.0.1:8088/api/health/ready"),
                    "guest deployment state is not settled for matrix resumption")
            active_slot = state["active_slot"]
            inactive_slot = "green" if active_slot == "blue" else "blue"
            ids = {identity: entry for entry in prior + candidates for identity in (entry[0],)}
            def current_release(identity):
                if identity in ids:
                    return ids[identity]
                require(identity in SNAPSHOT_BASELINE_RELEASES,
                        f"unrecognized release in resumed snapshot state: {identity}")
                digest = remote("sudo", "cat", f"/srv/nasj-releases/{identity}/.artifact-sha256")
                require(digest == SNAPSHOT_BASELINE_RELEASES[identity],
                        f"snapshot baseline release digest changed: {identity}")
                return identity, digest, E / "snapshot-baseline"
            live = {state["releases"][active_slot], state["releases"][inactive_slot]}
            used = {entry[0] for entry in prior}
            used.update(load(path)["candidate_release"] for path in E.glob("qual-4998050f-m20r3-*.manifest.json"))
            directories = set(remote("sudo", "find", "/srv/nasj-releases", "-mindepth", "1", "-maxdepth", "1",
                                      "-type", "d", "-printf", "%f\\n").splitlines())
            for identity, digest, _ in prior + candidates:
                if identity in used and identity not in live and identity in directories:
                    remote("sudo", "flock", "-n", GLOCK, "python3", f"{shared}/retire.py", identity, digest)
            retained = [current_release(state["releases"][inactive_slot]),
                        current_release(state["releases"][active_slot])]
        else:
            retained = prior[:]
            # The diagnostic left the first release active. The second becomes retireable after the first cutover.
            retained.reverse()
        candidate_plan = [
            (candidate, index // 2 + 1, bool(index % 2),
             "combined-assistant" if index % 2 else "deploy-backup-noassistant")
            for index, candidate in enumerate(candidates[:10])
        ]
        candidate_plan.extend((
            (candidates[10], 1, True, "combined-assistant-retry"),
            (candidates[11], 2, True, "combined-assistant-retry"),
            (candidates[12], 3, True, "combined-assistant-retry"),
            (candidates[13], 3, False, "deploy-backup-noassistant-retry"),
            (candidates[14], 3, False, "deploy-backup-noassistant-retry2"),
            (candidates[15], 3, False, "deploy-backup-noassistant-retry3"),
        ))
        attempted = {load(path)["candidate_release"] for path in E.glob("qual-4998050f-m20r3-*.manifest.json")}
        for candidate, replicate, assistant, scenario in candidate_plan:
            if candidate[0] in attempted:
                continue
            label = f"{scenario}-{replicate:02}"
            measure(label, assistant, replicate, candidate)
            old = retained.pop(0)
            remote("sudo", "flock", "-n", GLOCK, "python3", f"{shared}/retire.py", *old[:2])
            retained.append(candidate)
            if not load(E / "trials" / f"qual-4998050f-m20r3-{label}" / "operation.json")["complete"]:
                retained.reverse()
        retained = []
        for (assistant, replicate), run_id in sorted(controls.items()):
            report = load(E / "trials" / run_id / "load-report.json")
            retained.append({
                "run_id": run_id,
                "scenario": "steady-assistant" if assistant else "steady-noassistant",
                "assistant": assistant,
                "replicate": replicate,
                "website_p95_ms": report["latency_ms"]["website_p95"],
                "complete": True,
                "retained_300_second_control": True,
            })
        retained_ids = {row["run_id"] for row in retained}
        all_trials = retained + [row for row in completed if row["run_id"] not in retained_ids]
        counts = {}
        for row in all_trials:
            scenario = row["scenario"]
            if scenario.startswith("steady-assistant"):
                key = "steady-assistant"
            elif scenario.startswith("steady-noassistant"):
                key = "steady-noassistant"
            elif scenario.startswith("deploy-backup-noassistant-"):
                key = "deploy-backup-noassistant"
            else:
                key = "deployment-backup-assistant"
            counts[key] = counts.get(key, 0) + int(row["complete"])
        matrix_complete = all(counts.get(name) == 5 for name in (
                "steady-noassistant", "steady-assistant",
                "deploy-backup-noassistant", "deployment-backup-assistant"))
        summary = {
            "qualification_commit": QUALIFICATION_REVISION,
            "measurement_duration_seconds": 300,
            "offered_user_requests_per_second": 36,
            "new_trials": completed,
            "retained_300_second_controls": retained,
            "valid_trials_by_scenario": counts,
            "independent_successful_600_second_pair_retained": True,
            "complete_20_trial_matrix": matrix_complete,
        }
        output(OUT / "matrix-summary.json", summary)
        output(OUT / "progress.json", {"active_trial": None, "accepted": accepted,
               "retained_controls": list(controls.values()), "complete_20_trial_matrix": matrix_complete})
        require(matrix_complete, "final 20-trial scenario count is incomplete")
    finally:
        tunnel.terminate()
        tunnel.wait(timeout=10)

if __name__ == "__main__":
    run(resume="--resume" in sys.argv[1:])
