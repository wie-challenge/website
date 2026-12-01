#!/usr/bin/env bash
set -euo pipefail
umask 077
test "$(hostname)" = nasj-staging
test -f /etc/nasj/qualification-mode
stage=$1
shared=$2
id=$3
digest=$4
[[ $id =~ ^[0-9a-f]{40}$ && $digest =~ ^[0-9a-f]{64}$ ]]
printf '%s  %s\n' "$digest" "$stage/release.tar.gz" | sha256sum -c
python3 "$shared/extract-release.py" "$stage/release.tar.gz" "/srv/nasj-releases/$id" "$id"
printf '%s\n' "$digest" > "/srv/nasj-releases/$id/.artifact-sha256"
chmod 444 "/srv/nasj-releases/$id/.artifact-sha256"
install -m 600 "$stage/qualification-receipt.json" "/etc/nasj/qualification-receipts/$id"
rabbitmq-diagnostics -q alarms
df -B1 /
