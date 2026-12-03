#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
source_root=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$source_root/../../.." && pwd)
if [[ ${1:-} == --check-package ]]; then
  for f in adapter.json nginx-blue-green.conf recovery-guard.sh nasj-api@.service nasj-web@.service nasj-worker@.service nasj-bluegreen-recover.service; do
    [[ -f $source_root/$f && ! -L $source_root/$f ]] || { echo "PACKAGE_INCOMPLETE: $f" >&2; exit 1; }
  done
  [[ -f $repo_root/scripts/deploy/nasj-bluegreen-activate.py && -f $repo_root/scripts/deploy/deploy.sh ]] || { echo 'PACKAGE_INCOMPLETE: D5 adapter sources missing' >&2; exit 1; }
  python3 - "$source_root/adapter.json" <<'PY'
import json,sys
c=json.load(open(sys.argv[1]))
assert c.get('p4_complete') is False
assert c.get('ports') == {'blue':{'api':3101,'web':3100},'green':{'api':3103,'web':3102}}
assert c.get('drain_timeout') == 30 and c.get('worker_stop_timeout') == 30
PY
  echo PACKAGE_VALID
  exit 0
fi
[[ $# == 0 || ( $# == 1 && $1 == --rollback ) ]] || { echo 'usage: install.sh [--check-package|--rollback]' >&2; exit 2; }
[[ $EUID == 0 ]] || { echo 'must run as root' >&2; exit 1; }
root=${NASJ_INSTALL_ROOT:-}
path() { printf '%s%s' "$root" "$1"; }
# Test root redirection is for isolated filesystem tests only.
[[ -z $root || ${NASJ_INSTALL_TEST_MODE:-} == true ]] || { echo 'refusing redirected install outside test mode' >&2; exit 1; }
package_files=(adapter.json nginx-blue-green.conf recovery-guard.sh nasj-api@.service nasj-web@.service nasj-worker@.service nasj-bluegreen-recover.service)
for f in "${package_files[@]}"; do [[ -f $source_root/$f && ! -L $source_root/$f ]] || { echo "PACKAGE_INCOMPLETE: $f" >&2; exit 1; }; done
[[ -f $repo_root/scripts/deploy/nasj-bluegreen-activate.py && -f $repo_root/scripts/deploy/deploy.sh ]] || { echo 'PACKAGE_INCOMPLETE: D5 adapter sources missing' >&2; exit 1; }
python3 - "$source_root/adapter.json" <<'PY'
import json,sys
c=json.load(open(sys.argv[1]))
assert c.get('p4_complete') is False
assert c.get('ports') == {'blue':{'api':3101,'web':3100},'green':{'api':3103,'web':3102}}
assert c.get('drain_timeout') == 30 and c.get('worker_stop_timeout') == 30
PY
for cmd in install systemctl nginx df find flock python3 ss rg awk stat systemd-analyze; do command -v "$cmd" >/dev/null || { echo "missing dependency: $cmd" >&2; exit 1; }; done
etc=$(path /etc/nasj); state=$(path /var/lib/nasj-deploy); releases=$(path /srv/nasj-releases); systemd=$(path /etc/systemd/system)
[[ -d $etc && -d $state && -d $releases && -x $(path /usr/local/sbin/nasj-deploy) ]] || { echo 'D5 installation not found' >&2; exit 1; }
[[ $(stat -c '%u:%a' "$etc") == 0:711 && $(stat -c '%u:%a' "$state") == 0:700 && $(stat -c '%u:%a' "$releases") == 0:755 ]] || { echo 'unsafe D5 directory permissions' >&2; exit 1; }
exec 9>"$state/deploy.lock"; flock -n 9 || { echo 'D5 deployment lock busy' >&2; exit 1; }
[[ ! -e $state/pending && ! -e $state/migration.pending ]] || { echo 'D5 recovery/migration pending' >&2; exit 1; }
if [[ ${1:-} == --rollback ]]; then
  journal=$state/bluegreen-install/install-transaction.json
  [[ -f $journal ]] || { echo 'INSTALL_ROLLBACK_UNAVAILABLE' >&2; exit 1; }
  python3 "$repo_root/infrastructure/production/blue-green/package-transaction.py" rollback --root "${root:-/}"
  if [[ -z $root ]]; then nginx -t; systemctl daemon-reload; fi
  exit 0
fi
[[ -L $(path /srv/nasj) && -d $(readlink -f "$(path /srv/nasj)") && -f $state/current && -f $state/previous ]] || { echo 'D5 release/rollback state incomplete' >&2; exit 1; }
[[ -e $(path /etc/nasj/enable-attested) ]] || { echo 'D5 attested deployment is not enabled; installation still requires D5 compatibility' >&2; exit 1; }
for port in 3100 3101 3102 3103; do ! ss -H -lnt "sport = :$port" | rg -q . || { echo "slot port $port is occupied" >&2; exit 1; }; done
read -r free _ < <(df -Pk "$releases" | awk 'NR==2{print $4, $2}'); (( free > 5242880 )) || { echo 'insufficient release storage' >&2; exit 1; }
inodes=$(df -Pi "$releases" | awk 'NR==2{print $4}'); (( inodes > 10000 )) || { echo 'insufficient release inodes' >&2; exit 1; }
# Snapshot only package-managed paths; never touch D5 data, releases or credentials.
snap=$(path /var/lib/nasj-deploy/bluegreen-install); install -d -o root -g root -m 0700 "$snap"
if [[ ! -e $snap/previous-files.json ]]; then printf '{"files":[]}' > "$snap/previous-files.json"; chmod 600 "$snap/previous-files.json"; fi
backup=$(mktemp -d "$snap/snapshot.XXXXXX")
managed=(/usr/local/libexec/nasj-bluegreen-activate /etc/nasj/bluegreen/adapter.json /etc/nasj/activation-strategy /etc/nasj/nginx-bluegreen.conf /etc/systemd/system/nasj-api@.service /etc/systemd/system/nasj-web@.service /etc/systemd/system/nasj-worker@.service /etc/systemd/system/nasj-bluegreen-recover.service)
rollback() { local rc=$?; if (( rc != 0 )); then for f in "${managed[@]}"; do rel=${f#/}; if [[ -e $backup/$rel ]]; then install -D -o root -g root -m "$(stat -c %a "$backup/$rel")" "$backup/$rel" "$(path "$f")"; else rm -f "$(path "$f")"; fi; done; systemctl daemon-reload >/dev/null 2>&1 || true; fi; rm -rf "$backup"; }
trap rollback EXIT
for f in "${managed[@]}"; do [[ ! -e $(path "$f") ]] || install -D -o root -g root -m 0600 "$(path "$f")" "$backup/${f#/}"; done
install -D -o root -g root -m 0755 "$repo_root/scripts/deploy/nasj-bluegreen-activate.py" "$(path /usr/local/libexec/nasj-bluegreen-activate)"
install -d -o root -g root -m 0700 "$(path /etc/nasj/bluegreen)" "$(path /etc/nasj/blue-green)" "$(path /etc/nasj/blue-green/routes)" "$(path /run/nasj-bluegreen)"
install -D -o root -g root -m 0600 "$source_root/adapter.json" "$(path /etc/nasj/bluegreen/adapter.json)"
install -D -o root -g root -m 0755 "$source_root/recovery-guard.sh" "$(path /usr/local/libexec/nasj-bluegreen-recovery-guard)"
[[ -e $(path /etc/nasj/activation-strategy) ]] || printf 'native\n' > "$(path /etc/nasj/activation-strategy)"
chmod 0600 "$(path /etc/nasj/activation-strategy)"
for f in nasj-api@.service nasj-web@.service nasj-worker@.service nasj-bluegreen-recover.service; do install -D -o root -g root -m 0644 "$source_root/$f" "$(path /etc/systemd/system/$f)"; done
install -D -o root -g root -m 0644 "$source_root/nginx-blue-green.conf" "$(path /etc/nasj/bluegreen/nginx-blue-green.conf.example)"
if [[ -z $root ]]; then nginx -t; fi
systemd-analyze verify "$(path /etc/systemd/system/nasj-api@.service)" "$(path /etc/systemd/system/nasj-web@.service)" "$(path /etc/systemd/system/nasj-worker@.service)" "$(path /etc/systemd/system/nasj-bluegreen-recover.service)"
if [[ -z $root ]]; then systemctl daemon-reload; fi
printf 'package installed; activation strategy remains native; recovery guard disabled\n'
trap - EXIT
rm -rf "$backup"
