#!/usr/bin/env python3
"""Reconcile an interrupted blue-green activation inside D5's transaction."""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path

SHA = re.compile(r"^[0-9a-f]{40}$")
DIGEST = re.compile(r"^[0-9a-f]{64}$")
BLUE_GREEN_PHASES = {
    "activating", "activation_preparing", "candidate_starting",
    "candidate_ready_check", "route_validation", "route_switching",
    "traffic_switched", "drain_complete", "drain_expired",
    "worker_stopping", "worker_stopped", "worker_handover_complete",
    "old_slot_retiring", "activation_complete", "adapter_rolled_back",
    "recovery_rolled_back",
}
MIGRATION_PHASES = {"migration_running", "migration_complete"}


class RecoveryError(RuntimeError):
    pass


def run(argv: list[str], check: bool = True) -> subprocess.CompletedProcess:
    result = subprocess.run(argv, text=True, capture_output=True, timeout=30)
    if check and result.returncode:
        raise RecoveryError(f"{argv[0]} failed: {(result.stderr or result.stdout).strip()[-250:]}")
    return result


def atomic_write(path: Path, data: bytes, mode: int = 0o600) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        os.fchmod(fd, mode)
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
        dfd = os.open(path.parent, os.O_DIRECTORY)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def secure_file(path: Path, owner_uid: int, mode_mask: int = 0o077) -> None:
    st = path.lstat()
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
        raise RecoveryError(f"unsafe D5 state file: {path}")
    if st.st_uid != owner_uid or stat.S_IMODE(st.st_mode) & mode_mask:
        raise RecoveryError(f"unsafe D5 state ownership or permissions: {path}")


def secure_directory(path: Path, owner_uid: int, mode_mask: int = 0o022) -> None:
    st = path.lstat()
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
        raise RecoveryError(f"unsafe D5 directory: {path}")
    if st.st_uid != owner_uid or stat.S_IMODE(st.st_mode) & mode_mask:
        raise RecoveryError(f"unsafe D5 directory ownership or permissions: {path}")


def proc_start_ticks(pid: int) -> int | None:
    try:
        tail = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
        return int(tail[19])
    except (OSError, ValueError, IndexError):
        return None


def read_pending(path: Path, owner_uid: int) -> tuple[str, str, dict[str, str]]:
    secure_file(path, owner_uid, 0o077)
    lines = path.read_text().splitlines()
    if len(lines) < 6 or not lines[0].startswith("/") or not lines[1].startswith("/"):
        raise RecoveryError("malformed D5 pending transaction")
    fields: dict[str, str] = {}
    for line in lines[2:]:
        if "=" not in line:
            raise RecoveryError("malformed D5 pending field")
        key, value = line.split("=", 1)
        if not key or key in fields:
            raise RecoveryError("duplicate or empty D5 pending field")
        fields[key] = value
    strategy = fields.get("strategy")
    phase = fields.get("phase")
    if strategy not in {"native", "blue-green"}:
        raise RecoveryError("pending D5 transaction has an unknown strategy; operator recovery required")
    if not SHA.fullmatch(fields.get("sha", "")) or not re.fullmatch(r"sha256:[0-9a-f]{64}", fields.get("digest", "")):
        raise RecoveryError("invalid D5 pending release identity")
    if phase not in BLUE_GREEN_PHASES | MIGRATION_PHASES:
        raise RecoveryError("unknown persisted activation phase; failing closed")
    if fields.get("migration") not in {"unchanged", "approved_expand_contract"}:
        raise RecoveryError("D5 migration state is absent or unresolved; failing closed")
    if fields.get("migration") == "approved_expand_contract" and fields.get("backup_verified") != "true":
        raise RecoveryError("approved migration has no verified backup evidence")
    if phase in MIGRATION_PHASES:
        if fields.get("migration") != "approved_expand_contract" or fields.get("backup_verified") != "true":
            raise RecoveryError("interrupted migration lacks authorized backup evidence; failing closed")
        approval = fields.get("migration_approval", "")
        if not re.fullmatch(rf"expand-contract (?:bootstrap|[0-9a-f]{{40}}) sha256:{fields['digest'][7:]}", approval):
            raise RecoveryError("interrupted migration authorization does not bind its release identities")
    return lines[0], lines[1], fields


def held_lock(fd: int) -> None:
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as exc:
        raise RecoveryError("D5 deployment lock is occupied") from exc


def recover_installation(config: dict, cmd) -> str:
    journal = Path(config.get("install_journal", "/var/lib/nasj-deploy/bluegreen-install/install-transaction.json"))
    state = Path(config["d5_state_dir"])
    secure_directory(state, int(config.get("owner_uid", 0)))
    if journal.parent.parent.resolve() != state.resolve():
        raise RecoveryError("package journal is outside the D5 state directory")
    if journal.parent.exists():
        secure_directory(journal.parent, int(config.get("owner_uid", 0)))
    if not journal.exists():
        return "clean"
    secure_file(journal, int(config.get("owner_uid", 0)), 0o077)
    try:
        transaction = json.loads(journal.read_text())
        entries = transaction["entries"]
        if transaction.get("phase") not in {"snapshotted", "replacing", "applied_unvalidated", "committed", "rolled_back"}:
            raise ValueError("unknown installation journal phase")
        allowed = {
            "usr/local/libexec/nasj-bluegreen-activate",
            "usr/local/libexec/nasj-bluegreen-api",
            "usr/local/libexec/nasj-bluegreen-recovery-guard",
            "usr/local/libexec/nasj-bluegreen-recover.py",
            "usr/local/libexec/nasj-bluegreen-web",
            "usr/local/libexec/nasj-bluegreen-worker",
            "usr/local/libexec/nasj-package-transaction.py",
            "usr/local/sbin/nasj-deploy",
            "etc/nasj/bluegreen/adapter.json",
            "etc/nasj/bluegreen/nginx-blue-green.conf.example",
            "etc/nasj/activation-strategy",
            "etc/systemd/system/nasj-api@.service",
            "etc/systemd/system/nasj-web@.service",
            "etc/systemd/system/nasj-worker@.service",
            "etc/systemd/system/nasj-bluegreen-recover.service",
        }
        for entry in entries:
            rel = entry["path"]
            if not isinstance(rel, str) or rel not in allowed:
                raise ValueError("installation journal contains an out-of-package path")
    except (ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        raise RecoveryError("installation journal is invalid; refusing package rollback") from exc
    if transaction["phase"] in {"committed", "rolled_back"}:
        return "clean"
    utility = config.get("package_transaction", "/usr/local/libexec/nasj-package-transaction.py")
    utility_path = Path(utility)
    if not utility_path.is_file() or utility_path.is_symlink():
        raise RecoveryError("installation journal exists but trusted package transaction utility is unavailable")
    utility_stat = utility_path.stat()
    if utility_stat.st_uid != int(config.get("owner_uid", 0)) or stat.S_IMODE(utility_stat.st_mode) != 0o755:
        raise RecoveryError("package transaction utility ownership or mode is unsafe")
    result = cmd(["/usr/bin/python3", utility, "recover", "--root", config.get("install_root", "/")])
    if result.returncode:
        raise RecoveryError("interrupted package installation could not be restored")
    return "recovered"


def configured_activation_strategy(config: dict, owner_uid: int) -> str:
    """Read D5's existing deployment setting; absence keeps native activation."""
    path = Path(config.get("deployment_config", "/etc/nasj/deploy.conf"))
    if not path.exists():
        return "native"
    secure_file(path, owner_uid, 0o077)
    values: dict[str, str] = {}
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            raise RecoveryError("D5 deployment configuration is malformed")
        key, value = line.split("=", 1)
        if key in values:
            raise RecoveryError(f"duplicate D5 deployment setting: {key}")
        values[key] = value
    strategy = values.get("ACTIVATION_STRATEGY", "native")
    if strategy not in {"native", "blue-green"}:
        raise RecoveryError("D5 activation strategy is invalid; refusing startup recovery")
    return strategy


def recover_active_slot(config: dict, cmd, owner_uid: int) -> str:
    """Rebuild volatile blue-green runtime state from D5's committed state.

    systemd runs this before Nginx. The D5 current record, canonical release
    link, and actual active-route symlink must agree before services start.
    """
    if configured_activation_strategy(config, owner_uid) != "blue-green":
        return "NO_PENDING_D5_TRANSACTION"
    migration_pending = Path(config.get("migration_pending", "/var/lib/nasj-deploy/migration.pending"))
    if migration_pending.exists():
        raise RecoveryError("D5 migration remains pending; refusing active-slot startup")

    state = Path(config["d5_state_dir"])
    current_path = state / "current"
    secure_file(current_path, owner_uid, 0o077)
    current = current_path.read_text().strip()
    match = re.fullmatch(r"([0-9a-f]{40}) ([0-9a-f]{64})", current)
    if not match:
        raise RecoveryError("D5 current release identity is malformed; refusing active-slot startup")
    sha, digest = match.groups()

    release_root = Path(config["release_root"])
    secure_directory(release_root, owner_uid)
    release = release_root / sha
    if release.is_symlink() or not release.is_dir():
        raise RecoveryError("D5 current release directory is missing or unsafe")
    secure_directory(release, owner_uid)
    secure_file(release / ".release.json", owner_uid, 0o022)
    secure_file(release / ".artifact-sha256", owner_uid, 0o022)
    manifest = json.loads((release / ".release.json").read_text())
    if manifest.get("sha") != sha or (release / ".artifact-sha256").read_text().strip() != digest:
        raise RecoveryError("D5 current release manifest or digest disagrees with its committed identity")
    if not isinstance(manifest.get("worker_protocol"), str) or not manifest["worker_protocol"]:
        raise RecoveryError("current release has no worker protocol contract; refusing worker startup")

    claims = Path(config.get("claims_dir", "/var/lib/nasj-deploy/provenance-claims"))
    auth_dir = Path(config.get("authorization_dir", "/etc/nasj/releases"))
    authorized = False
    claim = claims / sha / "digest"
    auth = auth_dir / sha
    if claims.exists():
        secure_directory(claims, owner_uid)
    if auth_dir.exists():
        secure_directory(auth_dir, owner_uid)
    for receipt in (claim, auth):
        if receipt.exists():
            secure_file(receipt, owner_uid, 0o022 if receipt == auth else 0o077)
            authorized = authorized or receipt.read_text().strip() == f"sha256:{digest}"
    if not authorized:
        raise RecoveryError("D5 current release authorization is missing or mismatched")

    current_link = Path(config.get("current_link", "/srv/nasj"))
    if not current_link.is_symlink() or current_link.resolve() != release.resolve():
        raise RecoveryError("D5 current pointer and canonical release link disagree")
    routes = Path(config["routes_dir"])
    active_route = Path(config["active_route"])
    secure_directory(routes, owner_uid)
    expected_routes = {slot: routes / f"routes.{slot}.conf" for slot in ("blue", "green")}
    if not active_route.is_symlink():
        raise RecoveryError("active D5 route is not a slot symlink")
    observed_route = active_route.resolve()
    slot = next((name for name, route in expected_routes.items() if observed_route == route.resolve()), None)
    if slot is None:
        raise RecoveryError("active D5 route does not select a known slot")

    ports = config["ports"][slot]
    route_file = expected_routes[slot]
    secure_file(route_file, owner_uid, 0o022)
    expected_config = (
        f"upstream nasj_api {{ server 127.0.0.1:{ports['api']}; }}\n"
        f"upstream nasj_web {{ server 127.0.0.1:{ports['web']}; }}\n"
    )
    if route_file.read_text() != expected_config:
        raise RecoveryError("active route content does not match the selected slot's private ports")
    cmd([config["nginx_bin"], "-t", "-c", config["nginx_config"]])

    env_dir = Path(config.get("slot_env_dir", "/run/nasj-bluegreen"))
    env_dir.mkdir(parents=True, exist_ok=True)
    env_dir_stat = env_dir.stat()
    if env_dir_stat.st_uid != owner_uid or stat.S_IMODE(env_dir_stat.st_mode) & 0o077:
        raise RecoveryError("blue-green runtime environment directory permissions are unsafe")
    runtime_env = config.get("runtime_env", "/etc/nasj/runtime.env")
    for kind in ("api", "web", "worker"):
        fields = [f"RUNTIME_ENV={runtime_env}", f"RELEASE_PATH={release}"]
        if kind != "worker":
            fields.append(f"{kind.upper()}_PORT={ports[kind]}")
        atomic_write(env_dir / f"{kind}-{slot}.env", ("\n".join(fields) + "\n").encode())

    def active(unit: str) -> bool:
        return cmd(["systemctl", "is-active", "--quiet", unit], False).returncode == 0

    other = "green" if slot == "blue" else "blue"
    for unit in (f"nasj-api@{slot}.service", f"nasj-web@{slot}.service"):
        if not active(unit):
            cmd(["systemctl", "start", unit])

    deadline = time.monotonic() + int(config.get("ready_timeout", 45))
    while time.monotonic() < deadline:
        api_ok = cmd(["curl", "-fsS", "--max-time", "2", f"http://127.0.0.1:{ports['api']}/api/health/ready"], False).returncode == 0
        web_ok = cmd(["curl", "-fsS", "--max-time", "2", "-o", "/dev/null", f"http://127.0.0.1:{ports['web']}/"], False).returncode == 0
        if active(f"nasj-api@{slot}.service") and active(f"nasj-web@{slot}.service") and api_ok and web_ok:
            break
        time.sleep(.25)
    else:
        raise RecoveryError(f"committed {slot} API/web services failed private readiness")

    # The committed route has no pending drain. Retire any stale non-routed
    # slot services only after the selected slot is proven ready.
    for unit in (f"nasj-api@{other}.service", f"nasj-web@{other}.service"):
        if active(unit):
            cmd(["systemctl", "stop", unit])
            if active(unit):
                raise RecoveryError(f"stale {other} service did not stop")

    worker_units = [f"nasj-worker@{name}.service" for name in ("blue", "green") if active(f"nasj-worker@{name}.service")]
    legacy = config.get("legacy_worker_unit", "nasj-worker.service")
    legacy_active = active(legacy)
    if len(worker_units) > 1 or (worker_units and legacy_active):
        raise RecoveryError("singleton worker ownership is ambiguous during active-slot startup")
    wanted = f"nasj-worker@{slot}.service"
    current_worker = worker_units[0] if worker_units else None
    if current_worker and current_worker != wanted:
        raise RecoveryError("singleton worker release does not match the committed active slot")
    if legacy_active:
        # D5's already-committed blue-green selection supersedes the native
        # worker. Stop it before acquiring the slot's persistent flock.
        cmd(["systemctl", "stop", legacy])
        if active(legacy):
            raise RecoveryError("legacy D5 worker did not stop before slot ownership handover")
    if not current_worker:
        cmd(["systemctl", "start", wanted])
    if not active(wanted):
        raise RecoveryError("committed active-slot worker failed to acquire singleton ownership")
    if active(legacy) or active(f"nasj-worker@{other}.service"):
        raise RecoveryError("more than one D5 singleton worker is active after startup recovery")
    return f"ACTIVE_BLUE_GREEN_SLOT_RECOVERED slot={slot} sha={sha}"


def recovery(config: dict, lock_fd: int, cmd=run) -> str:
    held_lock(lock_fd)
    owner_uid = int(config.get("owner_uid", 0))
    secure_directory(Path(config["d5_state_dir"]), owner_uid)

    # Resolve a package file transaction first. A deployment must not run with
    # a mixture of old and new recovery or activation executables.
    install_result = recover_installation(config, cmd)

    pending = Path(config["pending"])
    d5_state_dir = Path(config["d5_state_dir"])
    secure_directory(d5_state_dir, owner_uid)
    if pending.parent.resolve() != d5_state_dir.resolve():
        raise RecoveryError("D5 pending transaction is outside the authoritative state directory")
    if not pending.exists():
        if install_result != "clean":
            return "INSTALLATION_RECOVERED_NO_DEPLOYMENT_PENDING"
        return recover_active_slot(config, cmd, owner_uid)

    old_text, candidate_text, fields = read_pending(pending, owner_uid)
    if fields.get("phase") in MIGRATION_PHASES:
        # Prisma may have committed one or more schema effects before D5 could
        # persist completion. Preserve the authoritative transaction and backup
        # for operator-led reconciliation; never reverse a schema automatically.
        raise RecoveryError(
            f"D5 migration interrupted at {fields['phase']}; transaction retained; "
            "verified release-bound backup required for manual recovery; no automatic schema reversal"
        )
    if fields.get("strategy") != "blue-green":
        raise RecoveryError("pending D5 transaction is not blue-green; operator recovery required")
    if Path(config.get("migration_pending", "/var/lib/nasj-deploy/migration.pending")).exists():
        raise RecoveryError("D5 migration remains pending; retaining transaction for operator review")

    release_root = Path(config["release_root"])
    secure_directory(release_root, owner_uid)
    root = release_root.resolve()
    old, candidate = Path(old_text), Path(candidate_text)
    sha, digest = fields["sha"], fields["digest"][7:]
    for label, path in (("old", old), ("candidate", candidate)):
        if path.parent.resolve() != root or path.is_symlink() or not path.is_dir():
            raise RecoveryError(f"{label} release path is outside the immutable D5 release root")
        secure_directory(path, owner_uid)
        secure_file(path / ".release.json", owner_uid, 0o022)
        secure_file(path / ".artifact-sha256", owner_uid, 0o022)
    old_manifest = json.loads((old / ".release.json").read_text())
    candidate_manifest = json.loads((candidate / ".release.json").read_text())
    old_digest = (old / ".artifact-sha256").read_text().strip()
    candidate_digest = (candidate / ".artifact-sha256").read_text().strip()
    if candidate.name != sha or candidate_manifest.get("sha") != sha or candidate_digest != digest:
        raise RecoveryError("candidate release identity or artifact digest differs from D5 transaction")
    if not DIGEST.fullmatch(candidate_digest):
        raise RecoveryError("candidate release digest is malformed")
    old_sha = old_manifest.get("sha", "bootstrap")
    if old_sha != "bootstrap" and not SHA.fullmatch(str(old_sha)):
        raise RecoveryError("old release manifest identity is malformed")
    if not DIGEST.fullmatch(old_digest):
        raise RecoveryError("old release artifact digest is malformed")
    if fields["migration"] == "approved_expand_contract":
        expected_approval = f"expand-contract {old_sha} sha256:{digest}"
        if fields.get("migration_approval") != expected_approval:
            raise RecoveryError("D5 migration approval does not bind old and candidate releases")

    # D5 itself accepts either its one-use provenance claim or its explicit
    # manual digest authorization. Recovery relies on those existing records;
    # it does not invent or require a separate receipt format.
    claims = Path(config.get("claims_dir", "/var/lib/nasj-deploy/provenance-claims"))
    if claims.exists():
        secure_directory(claims, owner_uid)
    claim = claims / sha / "digest"
    claim_ok = False
    if claim.exists():
        secure_file(claim, owner_uid, 0o077)
        claim_ok = claim.read_text().strip() == f"sha256:{digest}"
    auth_dir = Path(config.get("authorization_dir", "/etc/nasj/releases"))
    if auth_dir.exists():
        secure_directory(auth_dir, owner_uid)
    auth = auth_dir / sha
    auth_ok = False
    if auth.exists():
        # D5's existing manual digest authorizations are root-owned and may be
        # mode 0644 under /etc/nasj (directory mode 0711). Match D5's contract.
        secure_file(auth, owner_uid, 0o022)
        auth_ok = auth.read_text().strip() == f"sha256:{digest}"
    if not (claim_ok or auth_ok):
        raise RecoveryError("D5 provenance claim or manual digest authorization is missing")

    state = Path(config["d5_state_dir"])
    current_path, previous_path = state / "current", state / "previous"
    secure_directory(state, owner_uid)
    if current_path.exists():
        secure_file(current_path, owner_uid, 0o077)
    if previous_path.exists():
        secure_file(previous_path, owner_uid, 0o077)
    current = current_path.read_text().strip() if current_path.exists() else ""
    previous = previous_path.read_text().strip() if previous_path.exists() else ""
    old_identity = f"{old_manifest.get('sha', 'bootstrap')} {old_digest}"
    candidate_identity = f"{sha} {digest}"
    if current and current not in (old_identity, candidate_identity):
        raise RecoveryError("D5 current pointer matches neither release in pending transaction")
    if not current:
        raise RecoveryError("D5 current release pointer is missing; failing closed")
    if current == candidate_identity and previous and previous != old_text:
        raise RecoveryError("D5 previous pointer conflicts with pending transaction")

    current_link = Path(config.get("current_link", "/srv/nasj"))
    secure_directory(current_link.parent, owner_uid)
    if not current_link.is_symlink():
        raise RecoveryError("D5 canonical release link is missing or not a symlink")
    observed_release_link = current_link.resolve()
    if observed_release_link not in (old.resolve(), candidate.resolve()):
        raise RecoveryError("D5 canonical release link matches neither transaction release")

    def reconcile_release_link(target: Path) -> None:
        if target not in (old.resolve(), candidate.resolve()):
            raise RecoveryError("refusing to point D5 canonical release link outside transaction")
        if current_link.resolve() == target:
            return
        stage = Path(tempfile.mkdtemp(prefix=".nasj-recovery-switch.", dir=current_link.parent))
        try:
            link = stage / "current"
            link.symlink_to(target)
            os.replace(link, current_link)
            dfd = os.open(current_link.parent, os.O_DIRECTORY)
            try:
                os.fsync(dfd)
            finally:
                os.close(dfd)
        finally:
            stage.rmdir()

    routes, active = Path(config["routes_dir"]), Path(config["active_route"])
    secure_directory(routes, owner_uid)
    blue_route, green_route = routes / "routes.blue.conf", routes / "routes.green.conf"
    if not blue_route.is_file() or not green_route.is_file():
        raise RecoveryError("blue/green Nginx route definitions are missing")
    secure_file(blue_route, owner_uid, 0o022)
    secure_file(green_route, owner_uid, 0o022)
    if not active.is_symlink():
        raise RecoveryError("active Nginx route is not the expected D5 slot symlink")
    observed = active.resolve() if active.exists() else None
    slots = fields.get("active_slot"), fields.get("candidate_slot")
    if slots == (None, None):
        if observed == blue_route.resolve():
            slots = ("blue", "green")
        elif observed == green_route.resolve():
            slots = ("green", "blue")
        else:
            raise RecoveryError("cannot infer slots from actual Nginx route")
    if any(slot not in ("blue", "green") for slot in slots) or slots[0] == slots[1]:
        raise RecoveryError("invalid persisted slot identities")
    old_slot, new_slot = slots
    old_route, candidate_route = routes / f"routes.{old_slot}.conf", routes / f"routes.{new_slot}.conf"
    route_old, route_candidate = observed == old_route.resolve(), observed == candidate_route.resolve()
    if not (route_old or route_candidate):
        raise RecoveryError("active Nginx route is ambiguous; refusing traffic mutation")
    # Validate the actual include graph even after a crash between atomic route
    # replacement and Nginx reload.
    cmd([config["nginx_bin"], "-t", "-c", config["nginx_config"]])

    def active_unit(unit: str) -> bool:
        return cmd(["systemctl", "is-active", "--quiet", unit], False).returncode == 0

    def persist_transaction(fields_to_write: dict[str, str]) -> None:
        merged = dict(fields)
        merged.update(fields_to_write)
        lines = [old_text, candidate_text] + [f"{key}={value}" for key, value in merged.items()]
        atomic_write(pending, ("\n".join(lines) + "\n").encode())
        fields.update(fields_to_write)

    def nginx_child_identities() -> list[dict[str, int]]:
        if not active_unit(config.get("nginx_unit", "nginx.service")):
            return []
        try:
            master = int(Path(config.get("nginx_pid_file", "/run/nginx.pid")).read_text().strip())
        except (OSError, ValueError) as exc:
            raise RecoveryError("cannot identify Nginx master for bounded drain") from exc
        result = cmd(["ps", "-o", "pid=", "--ppid", str(master)], False)
        identities = []
        for value in result.stdout.split():
            if value.isdigit():
                ticks = proc_start_ticks(int(value))
                if ticks is not None:
                    identities.append({"pid": int(value), "start_ticks": ticks})
        return identities

    def drain_identity_alive(identity: dict[str, int], boot_id: str) -> bool:
        if boot_id != Path("/proc/sys/kernel/random/boot_id").read_text().strip():
            return False
        return proc_start_ticks(identity["pid"]) == identity["start_ticks"]

    def service_ready(slot: str) -> bool:
        ports = config["ports"][slot]
        units = (f"nasj-api@{slot}.service", f"nasj-web@{slot}.service")
        return all(active_unit(unit) for unit in units) and \
            cmd(["curl", "-fsS", "--max-time", "2", f"http://127.0.0.1:{ports['api']}/api/health/ready"], False).returncode == 0 and \
            cmd(["curl", "-fsS", "--max-time", "2", "-o", "/dev/null", f"http://127.0.0.1:{ports['web']}/"], False).returncode == 0

    def prepare_slot_env(slot: str, kinds: tuple[str, ...]) -> None:
        release = old if slot == old_slot else candidate if slot == new_slot else None
        if release is None:
            raise RecoveryError("cannot bind runtime environment to an authorized D5 release")
        env_dir = Path(config.get("slot_env_dir", "/run/nasj-bluegreen"))
        env_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        env_stat = env_dir.lstat()
        if not stat.S_ISDIR(env_stat.st_mode) or env_stat.st_uid != owner_uid or stat.S_IMODE(env_stat.st_mode) & 0o077:
            raise RecoveryError("blue-green runtime environment directory permissions are unsafe")
        for kind in kinds:
            values = [f"RUNTIME_ENV={config['runtime_env']}", f"RELEASE_PATH={release}"]
            if kind != "worker":
                values.append(f"{kind.upper()}_PORT={config['ports'][slot][kind]}")
            atomic_write(env_dir / f"{kind}-{slot}.env", ("\n".join(values) + "\n").encode())

    def ensure_ready(slot: str) -> None:
        prepare_slot_env(slot, ("api", "web"))
        if not active_unit(f"nasj-api@{slot}.service") or not active_unit(f"nasj-web@{slot}.service"):
            cmd(["systemctl", "start", f"nasj-api@{slot}.service", f"nasj-web@{slot}.service"])
        deadline = time.monotonic() + int(config.get("ready_timeout", 45))
        while time.monotonic() < deadline:
            if service_ready(slot):
                return
            time.sleep(0.25)
        raise RecoveryError(f"{slot} API/web private readiness failed; retaining D5 pending transaction")

    workers = [slot for slot in ("blue", "green") if active_unit(f"nasj-worker@{slot}.service")]
    legacy_worker = active_unit(config.get("legacy_worker_unit", "nasj-worker.service"))
    if len(workers) > 1 or (workers and legacy_worker):
        raise RecoveryError("singleton worker ownership is ambiguous; refusing to start or stop workers")
    worker_slot = workers[0] if workers else None

    def worker_protocol_compatible() -> bool:
        return bool(old_manifest.get("worker_protocol")) and old_manifest.get("worker_protocol") == candidate_manifest.get("worker_protocol")

    def restore_worker(slot: str) -> None:
        nonlocal worker_slot, legacy_worker
        wanted = f"nasj-worker@{slot}.service"
        other = "green" if slot == "blue" else "blue"
        if worker_slot == other:
            if not worker_protocol_compatible():
                raise RecoveryError("worker protocol compatibility is unproven; retaining pending transaction")
            cmd(["systemctl", "stop", f"nasj-worker@{other}.service"])
            if active_unit(f"nasj-worker@{other}.service"):
                raise RecoveryError("previous singleton worker did not stop")
            worker_slot = None
        if legacy_worker:
            if slot != old_slot:
                raise RecoveryError("legacy worker cannot own candidate release during blue-green finalization")
            return
        if worker_slot is None:
            prepare_slot_env(slot, ("worker",))
            cmd(["systemctl", "start", wanted])
            if not active_unit(wanted):
                raise RecoveryError(f"{wanted} failed to acquire singleton ownership")
            worker_slot = slot
        if worker_slot != slot:
            raise RecoveryError("singleton worker owner does not match selected release")

    def reconcile_route(route: Path) -> None:
        route_changed = active.resolve() != route.resolve()
        if route_changed:
            tmp = active.with_name(f".routes.recovery.{os.getpid()}")
            tmp.unlink(missing_ok=True)
            tmp.symlink_to(route)
            os.replace(tmp, active)
        cmd([config["nginx_bin"], "-t", "-c", config["nginx_config"]])
        if active_unit(config.get("nginx_unit", "nginx.service")):
            if not route_changed:
                return
            if fields.get("recovery_drain_target") == str(route) and fields.get("recovery_drain_complete") == "true":
                return
            target_matches = fields.get("recovery_drain_target") == str(route)
            if target_matches and fields.get("recovery_drain_workers") and fields.get("recovery_drain_boot_id"):
                identities = json.loads(fields["recovery_drain_workers"])
                boot_id = fields["recovery_drain_boot_id"]
            else:
                identities = nginx_child_identities()
                boot_id = Path("/proc/sys/kernel/random/boot_id").read_text().strip()
                persist_transaction({
                    "recovery_drain_target": str(route),
                    "recovery_drain_workers": json.dumps(identities, separators=(",", ":")),
                    "recovery_drain_boot_id": boot_id,
                    "recovery_drain_complete": "false",
                })
            try:
                # Call the already-running Nginx master directly. This service
                # is ordered Before=nginx.service during boot; asking systemd
                # to reload Nginx from inside that unit can wait on its own
                # ordering edge and deadlock the authoritative recovery.
                cmd([config["nginx_bin"], "-s", "reload", "-c", config["nginx_config"]])
            except Exception:
                # A failed reload leaves the old worker generation serving its
                # previous configuration. Stop it to avoid traffic to a slot
                # recovery has rejected; the selected route remains on disk.
                cmd(["systemctl", "stop", config.get("nginx_unit", "nginx.service")], False)
                raise
            timeout = min(30, max(0, int(config.get("drain_timeout", 30))))
            deadline = time.monotonic() + timeout
            while any(drain_identity_alive(identity, boot_id) for identity in identities) and time.monotonic() < deadline:
                time.sleep(min(0.2, max(0, deadline - time.monotonic())))
            if any(drain_identity_alive(identity, boot_id) for identity in identities):
                raise RecoveryError("bounded Nginx worker drain expired; old slot retained and D5 transaction remains pending")
            persist_transaction({"recovery_drain_complete": "true"})

    # Runtime state outranks the recorded phase. A ready candidate carrying
    # traffic and the sole worker is committed through D5's existing pointers.
    if route_candidate and service_ready(new_slot) and worker_slot == new_slot and not legacy_worker:
        if current not in (old_identity, candidate_identity):
            raise RecoveryError("cannot finalize candidate because D5 current pointer is inconsistent")
        reconcile_route(candidate_route)
        for unit in (f"nasj-api@{old_slot}.service", f"nasj-web@{old_slot}.service"):
            cmd(["systemctl", "stop", unit], False)
            if active_unit(unit):
                raise RecoveryError("old slot retirement did not complete; retaining D5 transaction")
        reconcile_release_link(candidate)
        atomic_write(previous_path, (old_text + "\n").encode())
        atomic_write(current_path, (candidate_identity + "\n").encode())
        if not (active.resolve() == candidate_route.resolve() and service_ready(new_slot) and active_unit(f"nasj-worker@{new_slot}.service")):
            raise RecoveryError("candidate postconditions changed before D5 finalization")
        pending.unlink()
        dfd = os.open(pending.parent, os.O_DIRECTORY)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)
        return "FINALIZED_D5_TRANSACTION"

    # Otherwise restore the old release. It must be independently runnable;
    # no database migration is reversed by this code.
    if fields["migration"] != "unchanged" and fields.get("migration_approval") != f"expand-contract {old_sha} sha256:{digest}":
        raise RecoveryError("migration compatibility for rollback is not proven by D5 approval")
    if current == candidate_identity and candidate_manifest.get("rollback_compatible") is not True and fields["migration"] != "approved_expand_contract":
        raise RecoveryError("candidate is current and rollback compatibility is not explicitly proven")
    ensure_ready(old_slot)
    restore_worker(old_slot)
    reconcile_route(old_route)
    if not service_ready(old_slot) or active.resolve() != old_route.resolve():
        raise RecoveryError("old-slot route/readiness postconditions failed")
    for unit in (f"nasj-api@{new_slot}.service", f"nasj-web@{new_slot}.service"):
        cmd(["systemctl", "stop", unit], False)
        if active_unit(unit):
            raise RecoveryError("candidate slot retirement did not complete; retaining D5 transaction")
    if active_unit(f"nasj-worker@{new_slot}.service"):
        raise RecoveryError("candidate worker remains active after rollback")
    # D5 release pointers and pending record are updated only after rollback has
    # been observed. Preserve the failed candidate as previous for diagnostics.
    reconcile_release_link(old)
    atomic_write(previous_path, (candidate_text + "\n").encode())
    atomic_write(current_path, (old_identity + "\n").encode())
    if not service_ready(old_slot) or active.resolve() != old_route.resolve() or not (legacy_worker or active_unit(f"nasj-worker@{old_slot}.service")):
        raise RecoveryError("D5 rollback postconditions failed; pending transaction retained")
    pending.unlink()
    dfd = os.open(pending.parent, os.O_DIRECTORY)
    try:
        os.fsync(dfd)
    finally:
        os.close(dfd)
    return "ROLLED_BACK_D5_TRANSACTION"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", default="/etc/nasj/bluegreen/adapter.json")
    parser.add_argument("--lock", default="/var/lib/nasj-deploy/deploy.lock")
    args = parser.parse_args()
    if os.geteuid() != 0:
        raise RecoveryError("must run as root")
    config_path = Path(args.config)
    secure_file(config_path, 0, 0o077)
    config = json.loads(config_path.read_text())
    lock_path = Path(args.lock)
    if lock_path.is_symlink():
        raise RecoveryError("D5 deployment lock is a symlink")
    secure_directory(lock_path.parent, int(config.get("owner_uid", 0)))
    fd = os.open(lock_path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        st = os.fstat(fd)
        if st.st_uid != int(config.get("owner_uid", 0)) or stat.S_IMODE(st.st_mode) & 0o077:
            raise RecoveryError("D5 deployment lock ownership or permissions are unsafe")
        print(recovery(config, fd))
    finally:
        os.close(fd)


if __name__ == "__main__":
    try:
        main()
    except (RecoveryError, OSError, ValueError, KeyError, json.JSONDecodeError, subprocess.SubprocessError) as error:
        print(f"D5_RECOVERY_FAILED: {error}", file=sys.stderr)
        raise SystemExit(1)
