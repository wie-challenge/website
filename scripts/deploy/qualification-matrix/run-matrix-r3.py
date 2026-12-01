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
RUNTIME_REVISION = "c4d282e37df13357b88993b06c9bbfe2aac06f36"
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

def run():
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
    candidates = [read_candidate(E / f"matrix-r3-candidate-{n:02}") for n in range(1, 11)]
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

    OUT.mkdir(mode=0o700, exist_ok=False)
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
    accepted = []
    completed = []
    # Discard the host-verified archives' temporary copies. The immutable host archives are retained.
    prior_stage = (E / "fresh-cutover-guest-staging").read_text().strip()
    for index, (_, digest, _) in enumerate(prior, 1):
        path = f"{prior_stage}/{index:02}/release.tar.gz"
        require(remote("sha256sum", path).split()[0] == digest, "fresh diagnostic upload changed")
        remote("rm", "--", path)
    # Previous synthetic candidate is outside the two verified retained slots.
    obsolete = read_candidate(E / "approved-dependency-candidate-01")
    remote("sudo", "flock", "-n", GLOCK, "python3", f"{shared}/retire.py", *obsolete[:2])

    def measure(label, assistant, replicate, candidate=None):
        deployment = candidate is not None
        run_id = f"qual-4998050f-m20r3-{label}"
        if deployment:
            identity, digest, directory = candidate
            stage_dir = f"{shared}/{replicate:02}-{int(assistant)}"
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
            "run_id": run_id, "controller_revision": RUNTIME_REVISION,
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
            if operation["complete"]:
                (trial_dir / "receipt-independent-verification.log").write_text(
                    remote("sudo", f"{BACKUP}/verify", identity) + "\n")
            remote("rm", "--", archive)
        require(result.returncode == 0 and operation["complete"],
                f"qualification gate failed for {run_id}: {operation.get('website_p95_regression_percent')}% p95 change")
        accepted.append(run_id)
        trial_row = {
            "run_id": run_id,
            "scenario": label,
            "assistant": assistant,
            "replicate": replicate,
            "website_p95_ms": operation["website_p95_ms"],
            "backup_id": operation.get("backup_receipts", {}).get("local", {}).get("id"),
            "backup_elapsed_seconds": operation.get("backup_receipts", {}).get("local", {}).get("elapsed_seconds"),
            "matched_control_run_id": manifest.get("matched_control_run_id"),
            "matched_control_website_p95_ms": manifest.get("matched_control_website_p95_ms"),
            "website_p95_regression_percent": operation.get("website_p95_regression_percent"),
            "complete": operation["complete"],
        }
        completed.append(trial_row)
        output(OUT / "accepted-trials.json", {"trials": completed})
        print(f"PASS {run_id}", flush=True)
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
        controls[(True, 1)] = measure("steady-assistant-01", True, 1)
        retained = prior[:]
        # The diagnostic left the first release active. The second becomes retireable after the first cutover.
        retained.reverse()
        for index, candidate in enumerate(candidates):
            replicate = index // 2 + 1
            assistant = bool(index % 2)
            scenario = "combined-assistant" if assistant else "deploy-backup-noassistant"
            measure(f"{scenario}-{replicate:02}", assistant, replicate, candidate)
            old = retained.pop(0)
            remote("sudo", "flock", "-n", GLOCK, "python3", f"{shared}/retire.py", *old[:2])
            retained.append(candidate)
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
        all_trials = retained + completed
        counts = {}
        for row in all_trials:
            scenario = row["scenario"]
            if scenario.startswith("steady-"):
                key = scenario
            elif scenario.startswith("deploy-backup-noassistant-"):
                key = "deploy-backup-noassistant"
            else:
                key = "deployment-backup-assistant"
            counts[key] = counts.get(key, 0) + int(row["complete"])
        matrix_complete = (
            len(all_trials) == 20
            and all(counts.get(name) == 5 for name in (
                "steady-noassistant", "steady-assistant",
                "deploy-backup-noassistant", "deployment-backup-assistant"))
        )
        summary = {
            "qualification_commit": RUNTIME_REVISION,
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
    run()
