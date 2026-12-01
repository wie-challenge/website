"""Remove one disposable extracted copy after checking references and archive identity."""
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import sys

identity, digest = sys.argv[1:]
assert re.fullmatch("[a-f0-9]{40}", identity) and re.fullmatch("[a-f0-9]{64}", digest)
assert os.geteuid() == 0 and Path("/etc/nasj/qualification-mode").is_file()
config = json.loads(Path("/etc/nasj-bluegreen/config.json").read_text())
state = Path(config["state_dir"])
d5 = Path(config["d5_state_dir"])
release = Path(config["release_root"]) / identity
with open(config["lock_file"], "a+") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    assert not (state / "pending.json").exists() and not Path(config["d5_pending_marker"]).exists()
    references = [file.read_text() for file in (state / "state.json", d5 / "current", d5 / "previous")]
    references.append(str(Path(config["current_link"]).resolve()))
    assert all(identity not in name for name in references)
    assert release.is_dir() and not release.is_symlink() and release.stat().st_uid == 0
    assert (release / ".artifact-sha256").read_text().strip() == digest
    for process in Path("/proc").iterdir():
        if not process.name.isdigit():
            continue
        try:
            entries = [process / name for name in ("cwd", "exe", "root")]
            entries.extend((process / "fd").iterdir())
        except FileNotFoundError:
            continue
        for entry in entries:
            try:
                assert identity not in os.readlink(entry)
            except (FileNotFoundError, ProcessLookupError, PermissionError):
                continue
    shutil.rmtree(release)
    print("Retired archived disposable extracted copy", identity)
