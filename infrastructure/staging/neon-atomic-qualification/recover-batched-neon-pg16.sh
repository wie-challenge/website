#!/usr/bin/env bash
# Independently rebuild a local PostgreSQL 16 database from the isolated off-host copy.
set -Eeuo pipefail
umask 077
[[ $EUID == 0 && $(hostname -s) == nasj-staging && $# == 1 ]]
test -f /etc/nasj/qualification-mode
[[ $1 =~ ^[0-9a-f]{40}$ ]]
conf=/etc/nasj/backup-neon.conf
echo "af66f370935248c02ff2a2b2c46f78d9579d08f7800165d20271f8a3689094c0  $conf" | sha256sum -c
source "$conf"
[[ $PGHOST == *.neon.tech && $PGHOST != *-pooler.* && $PGDATABASE == neondb && $NEON_SSL_NEGOTIATION == direct ]]
export PGHOST PGUSER PGDATABASE PGSSLNEGOTIATION=direct PGSSLMODE=verify-full PGCHANNELBINDING=require
export PGPASSFILE=/etc/nasj/backup-neon.pgpass PGCONNECT_TIMEOUT=15 PGSSLROOTCERT=/etc/ssl/certs/ca-certificates.crt
mapfile -t verified < <(python3 - "$1" <<'PY'
import json, re, sys
from pathlib import Path
r = json.loads(Path("/var/lib/nasj-backup/latest-offsite").read_text())
assert sys.argv[1] == r["release"]
assert r["neon_database"] == "nasj_" + r["id"].replace("-", "").lower()
assert re.fullmatch("[a-z0-9]{40,58}", r["neon_database"][5:])
assert re.fullmatch("NASJ_EVIDENCE:[0-9]+:[0-9]+:[a-f0-9]{32}:[a-f0-9]{32}", r["evidence"])
print(r["neon_database"], r["evidence"], sep="\n")
PY
)
[[ ${#verified[@]} == 2 ]]
p=/usr/lib/postgresql/18/bin
start=$SECONDS
actual=$(
  timeout 540 "$p/pg_dump" --no-password --no-owner --no-acl --dbname "${verified[0]}" |
    awk '!removed && $0 == "SET transaction_timeout = 0;" { removed=1; next } { print }' |
    timeout 565 runuser -u nasj-backup -- env -i PATH=/usr/bin:/bin TMPDIR=/srv/nasj-backups/restore-tmp     pg_virtualenv -v 16 bash -ec '
      set -o pipefail
      /usr/lib/postgresql/16/bin/psql -Xq --set ON_ERROR_STOP=1 --single-transaction -d postgres
      /usr/lib/postgresql/16/bin/psql -XqAt --set ON_ERROR_STOP=1 -d postgres -f /usr/local/share/nasj/backup-evidence.sql
    ' | grep '^NASJ_EVIDENCE:'
)
[[ $actual == "${verified[1]}" ]]
printf 'NEON_RECOVERY_PG16_VERIFIED elapsed_seconds=%s evidence=%s\n' "$((SECONDS - start))" "$actual"
