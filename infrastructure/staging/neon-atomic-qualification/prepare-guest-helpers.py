"""Prepare guest-only copies of the verified backup and restore helpers."""
import argparse
import hashlib
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("backup_reference", type=Path)
parser.add_argument("refresh_reference", type=Path)
parser.add_argument("output_directory", type=Path)
args = parser.parse_args()
root = args.output_directory
root.mkdir(mode=0o700, parents=True, exist_ok=True)
guard = '''[[ $(hostname) == nasj-staging && -f /etc/nasj/qualification-mode ]]
printf '%s  %s\\n' af66f370935248c02ff2a2b2c46f78d9579d08f7800165d20271f8a3689094c0 /etc/nasj/backup-neon.conf | sha256sum -c --status
'''
prefix = "/var/lib/nasj-bluegreen/neon-batched-experiment"
backup = args.backup_reference
refresh = args.refresh_reference
if hashlib.sha256(backup.read_bytes()).hexdigest() != "9e10823e47fafea477df049b1f3e4ceffc150894689b33faf4aaaf043faca0b2":
    raise SystemExit("disposable backup helper digest differs")
if hashlib.sha256(refresh.read_bytes()).hexdigest() != "39d83dc45566fdb6178405097ec4c1fcc5b3397d1b0f487cc8886f2eff552126":
    raise SystemExit("disposable Neon refresh helper digest differs")
text = backup.read_text().replace("umask 077\n", "umask 077\n" + guard, 1)
text = text.replace('/usr/local/libexec/nasj-refresh-neon "$id" "$evidence" "$release" "$digest" 2>&8',
                    f'{prefix}/refresh "$id" "$evidence" "$release" "$digest" 2>>{prefix}/"$id.timing"')
(root / "neon-batched-guest-backup.sh").write_text(text)

text = refresh.read_text().replace("umask 077\n", "umask 077\n" + guard, 1)
baseline = 'timeout 900 "$pg/pg_restore" --no-password --single-transaction --exit-on-error --no-owner --no-acl --dbname="$db"'
if text.count(baseline) != 1:
    raise SystemExit("original restore command differs")
text = text.replace(baseline, f'''[[ $pg == /usr/lib/postgresql/18/bin ]]
scratch=$(mktemp -d /run/nasj-neon-batched.XXXXXXXX)
trap 'rm -f -- "$scratch/"{{archive.dump,insert.dump}}; rmdir "$scratch"' EXIT
TIMEFORMAT='archive_input_seconds=%3R'
time cat >"$scratch/archive.dump"
stat -c 'plaintext_archive_bytes=%s' "$scratch/archive.dump" >&2
TIMEFORMAT='local_conversion_seconds=%3R'
time source_fingerprint=$(timeout -k 5 60 {prefix}/build-insert-archive "$scratch/archive.dump" "$scratch/insert.dump" {prefix}/content-fingerprint.sql)
[[ $source_fingerprint =~ ^NASJ_CONTENT:[0-9]+:[0-9a-f]{{32}}$ ]]
TIMEFORMAT='restore_wall_seconds=%3R'
time timeout -k 5 460 python3 {prefix}/atomic-restore.py "$scratch/archive.dump" "$scratch/insert.dump" "$db" >&2
TIMEFORMAT='full_content_seconds=%3R'
time restored_fingerprint=$(timeout 50 "$pg/psql" -XqAtw -v ON_ERROR_STOP=1 -d "$db" -f {prefix}/content-fingerprint.sql)
[[ $source_fingerprint == "$restored_fingerprint" ]]
printf 'verified_full_content=%s\\n' "$source_fingerprint" >&2''')
text = text.replace('timeout 60 "$pg/createdb"', '''TIMEFORMAT='createdb_seconds=%3R'
time timeout 60 "$pg/createdb"''', 1)
text = text.replace('actual=$(timeout 180', "TIMEFORMAT='evidence_seconds=%3R'\ntime actual=$(timeout 180", 1)
text = text.replace('receipt=$(timeout 60', "TIMEFORMAT='receipt_seconds=%3R'\ntime receipt=$(timeout 60", 1)
(root / "neon-batched-guest-refresh.sh").write_text(text)
