#!/usr/bin/env bash
set -euo pipefail
umask 077
failed=false
fault() { printf 'NASJ_MONITOR_FAILURE check=%s\n' "$1" >&2; failed=true; }

# shellcheck source=/dev/null
source /etc/nasj/deploy.conf
strategy=${ACTIVATION_STRATEGY:-native}
if [[ $strategy == blue-green ]]; then
  route_target=$(readlink -f /etc/nasj/blue-green/routes.active.conf 2>/dev/null || true)
  case "$route_target" in
    */routes.blue.conf) slot=blue; web_port=3100; api_port=3101 ;;
    */routes.green.conf) slot=green; web_port=3102; api_port=3103 ;;
    *) fault blue-green-route; slot=unknown; web_port=3100; api_port=3101 ;;
  esac
  units=("nasj-api@$slot" "nasj-web@$slot" "nasj-worker@$slot" postgresql nginx)
else
  web_port=3000
  api_port=3001
  units=(nasj-api nasj-web nasj-worker postgresql nginx)
fi

for unit in "${units[@]}"; do
  systemctl is-active --quiet "$unit" || fault "$unit"
done
pg_isready -h 127.0.0.1 -q || fault postgres-tcp
curl -fsS --max-time 10 "http://127.0.0.1:${web_port}/" >/dev/null || fault web
curl -fsS --max-time 10 "http://127.0.0.1:${api_port}/api/health/ready" |
  python3 -c 'import json,sys; sys.exit(json.load(sys.stdin).get("status") != "ready")' || fault api
timeout 15 runuser -u "$RUNTIME_USER" -- "$NODE_BIN" --env-file="$RUNTIME_ENV" \
  "$CURRENT_LINK/apps/api/dist/jobs/main.js" --status >/dev/null 2>&1 || fault worker-status
curl -fsS --max-time 10 "$PUBLIC_HEALTH_URL" |
  python3 -c 'import json,sys; sys.exit(json.load(sys.stdin).get("status") != "ready")' || fault https
host=${PUBLIC_HEALTH_URL#https://}; host=${host%%/*}
timeout 15 openssl s_client -servername "$host" -connect "$host:443" </dev/null 2>/dev/null |
  openssl x509 -noout -checkend 1209600 >/dev/null || fault tls-expiry
(( $(df -PB1 /srv | awk 'END {print $4}') >= 5368709120 )) || fault disk
awk '/^MemAvailable:/ {exit ($2 < 262144)}' /proc/meminfo || fault memory
awk -v cpu="$(nproc)" '{exit ($2 > cpu * 2)}' /proc/loadavg || fault load
[[ ! -e /var/lib/nasj-deploy/pending ]] || fault interrupted-deployment
latest=/var/lib/nasj-backup/latest
[[ -s $latest && $(($(date +%s) - $(stat -c %Y "$latest"))) -le 93600 ]] || fault backup-freshness
latest_offsite=/var/lib/nasj-backup/latest-offsite
[[ -s $latest_offsite && $(($(date +%s) - $(stat -c %Y "$latest_offsite"))) -le 93600 ]] || fault neon-freshness
if mountpoint -q /srv/nasj-backups; then
  (( $(df -PB1 /srv/nasj-backups | awk 'END {print $4}') >= 1073741824 )) || fault backup-disk
else
  fault backup-mount
fi
[[ $failed == false ]]
