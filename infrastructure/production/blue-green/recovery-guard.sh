#!/usr/bin/env bash
set -euo pipefail
if [[ -e /var/lib/nasj-deploy/pending ]]; then
  echo 'BLUE_GREEN_RECOVERY_UNQUALIFIED: retain D5 pending transaction; operator recovery required' >&2
  exit 1
fi
exit 0
