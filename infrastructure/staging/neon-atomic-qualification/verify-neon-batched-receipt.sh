#!/usr/bin/env bash
set -euo pipefail
umask 077
test "$(hostname)" = nasj-staging
test -f /etc/nasj/qualification-mode
conf=/etc/nasj/backup-neon.conf
echo "af66f370935248c02ff2a2b2c46f78d9579d08f7800165d20271f8a3689094c0  $conf" | sha256sum -c
source "$conf"
[[ $PGHOST == *.neon.tech && $PGHOST != *-pooler.* && $PGDATABASE == neondb && $NEON_SSL_NEGOTIATION == direct ]]
export PGHOST PGUSER PGDATABASE PGSSLNEGOTIATION=direct PGSSLMODE=verify-full PGCHANNELBINDING=require
export PGPASSFILE=/etc/nasj/backup-neon.pgpass PGCONNECT_TIMEOUT=15 PGSSLROOTCERT=/etc/ssl/certs/ca-certificates.crt
mapfile -t receipt < <(python3 - "$1" <<'PY'
import hashlib, json, pathlib, re, sys
state = pathlib.Path("/var/lib/nasj-backup")
local = json.loads((state / "latest").read_text())
remote = json.loads((state / "latest-offsite").read_text())
assert remote["release"] == sys.argv[1] and re.fullmatch("[a-f0-9]{40}", sys.argv[1])
assert all(local[key] == remote[key] for key in ("id", "release", "sha256", "evidence", "bytes"))
assert re.fullmatch(r"\d{8}T\d{6}Z-[a-f0-9-]{36}", remote["id"])
assert local["key"] == f"pre-migration/{remote['id']}.dump.age"
assert remote["neon_database"] == "nasj_" + remote["id"].replace("-", "").lower()
assert re.fullmatch("[a-f0-9]{64}", remote["sha256"])
assert re.fullmatch("NASJ_EVIDENCE:[0-9]+:[0-9]+:[0-9a-f]{32}:[0-9a-f]{32}", remote["evidence"])
archive = pathlib.Path("/srv/nasj-backups/archives") / local["key"]
assert archive.stat().st_size == local["bytes"]
with archive.open("rb") as stream:
    assert hashlib.file_digest(stream, "sha256").hexdigest() == remote["sha256"]
print(*(remote[key] for key in ("neon_database", "id", "release", "sha256", "evidence", "elapsed_seconds")), sep="\n")
PY
)
[[ ${#receipt[@]} == 6 ]]
p=/usr/lib/postgresql/18/bin/psql
time observed=$(timeout 45 "$p" -XqAtw -v ON_ERROR_STOP=1 -d "${receipt[0]}" -c 'SELECT id, release, archive_sha256, evidence FROM nasj_recovery_metadata.receipt' -f /usr/local/share/nasj/backup-evidence.sql)
expected=$(printf '%s|%s|%s|%s\n%s' "${receipt[@]:1:4}" "${receipt[4]}")
[[ $observed == "$expected" ]]
printf 'VERIFIED fresh_backup=%s release=%s sha256=%s evidence=%s lifecycle_seconds=%s\n' "${receipt[@]:1}"
