#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $EUID == 0 && $(hostname) == nasj-staging && -f /etc/nasj/qualification-mode && $# == 3 ]]
input=$1
output=$2
fingerprint=$3
[[ -f $fingerprint ]]
[[ -f $input && ! -e $output ]]
pg=/usr/lib/postgresql/16/bin
toc=$("$pg/pg_restore" --list "$input")
if grep -Eq ' (BLOB|LARGE OBJECT|FOREIGN TABLE) ' <<< "$toc"; then
    echo 'Archive shape is outside the disposable INSERT conversion scope' >&2
    exit 1
fi
scratch=$(mktemp -d /run/nasj-neon-conversion.XXXXXXXX)
trap 'rm -f -- "$scratch/"{archive.dump,insert.dump,fingerprint.sql}; rmdir "$scratch"' EXIT
install -o nasj-backup -g nasj-backup -m 0400 "$input" "$scratch/archive.dump"
install -o nasj-backup -g nasj-backup -m 0400 "$fingerprint" "$scratch/fingerprint.sql"
chown nasj-backup:nasj-backup "$scratch"
observed=$(runuser -u nasj-backup -- env -i PATH=/usr/bin:/bin TMPDIR=/srv/nasj-backups/restore-tmp \
  pg_virtualenv -v 16 bash -euc '
    pg=/usr/lib/postgresql/16/bin
    "$pg/pg_restore" --no-owner --no-acl --exit-on-error --single-transaction -d postgres "$1/archive.dump"
    "$pg/pg_dump" --no-owner --no-acl --data-only --column-inserts --rows-per-insert=100 -Fc -d postgres -f "$1/insert.dump"
    "$pg/psql" -XqAt -v ON_ERROR_STOP=1 -d postgres -f "$1/fingerprint.sql"
  ' conversion "$scratch")
signature=$(grep '^NASJ_CONTENT:' <<< "$observed")
[[ $signature =~ ^NASJ_CONTENT:[0-9]+:[0-9a-f]{32}$ ]]
printf '%s\n' "$signature"
install -m 0600 "$scratch/insert.dump" "$output"
