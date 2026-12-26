#!/bin/bash
set -uo pipefail
umask 077

readonly job="Pool operator"
. "$(dirname "${BASH_SOURCE[0]}")/runner.sh" || exit 1

main() {
  prepare_run
  local status=0
  bun scripts/hosting/leaseweb-pool.ts moves --apply || status=$?
  if [ "$status" -gt 128 ]; then
    alert "🔴 **Move crashed** · signal $((status - 128)) stopped the plan moves · a server can be offline · see the journal of the pool operator" "$BACKEND_TEAM_ROLE_ID"
  fi
  if [ "$status" -ne 0 ]; then
    report_failure "The plan moves failed"
    exit 1
  fi
  report_success
  exit 0
}

main
