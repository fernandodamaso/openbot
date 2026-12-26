#!/bin/bash
set -uo pipefail
umask 077

readonly job="Server watch"
ALERT_EVERY=720
. "$(dirname "${BASH_SOURCE[0]}")/runner.sh" || exit 1

main() {
  prepare_run
  if ! bun scripts/hosting/fleet-watch.ts; then
    report_failure "The check of the servers failed"
    exit 1
  fi
  rm -f "$state/failures"
  exit 0
}

main
