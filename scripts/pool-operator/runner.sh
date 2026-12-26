#!/bin/bash

readonly ALERT_AFTER=3
readonly ALERT_EVERY=${ALERT_EVERY:-30}
readonly BACKEND_TEAM_ROLE_ID=885535120361140275

alert() {
  local payload
  [ -n "${HOSTED_POOL_ALERT_WEBHOOK_URL:-}" ] || return 0
  payload=$(jq -nc --arg text "$1" --arg role "${2:-}" 'if $role == "" then {content: $text, allowed_mentions: {parse: []}}
    else {content: "<@&\($role)> \($text)", allowed_mentions: {parse: [], roles: [$role]}} end') || return 0
  printf 'url = "%s"\n' "$HOSTED_POOL_ALERT_WEBHOOK_URL" |
    curl --silent --show-error --fail --max-time 10 --output /dev/null \
      --header 'Content-Type: application/json' --data "$payload" --config - ||
    echo "The alert was not sent."
}

update_checkout() {
  if git fetch --quiet --depth 1 origin main; then
    git checkout --quiet --force --detach FETCH_HEAD || return 1
  else
    echo "GitHub did not answer. The run uses the commit that is here."
  fi
  local lock
  lock=$(git rev-parse HEAD:bun.lock) || return 1
  [ "$(cat "$state/installed-lock" 2>/dev/null)" = "$lock" ] && return 0
  rm -f "$state/installed-lock"
  bun install --frozen-lockfile --ignore-scripts || return 1
  echo "$lock" >"$state/installed-lock"
}

report_failure() {
  local failures
  failures=$(($(cat "$state/failures" 2>/dev/null || echo 0) + 1))
  echo "$failures" >"$state/failures"
  echo "$1 ($failures in a row)."
  if [ "$failures" -ge "$ALERT_AFTER" ] && [ $(((failures - ALERT_AFTER) % ALERT_EVERY)) -eq 0 ]; then
    alert "🔴 **$job** · $1 · $failures runs in a row · see its journal" "$BACKEND_TEAM_ROLE_ID"
  fi
}

report_success() {
  local failures
  failures=$(cat "$state/failures" 2>/dev/null || echo 0)
  rm -f "$state/failures"
  if [ "$failures" -ge "$ALERT_AFTER" ]; then
    alert "🟢 **$job** · runs again after $failures failed runs"
  fi
}

prepare_run() {
  state=${STATE_DIRECTORY:?}
  cd "$state/checkout" || exit 1
  if ! update_checkout; then
    report_failure "The update of the checkout failed"
    exit 1
  fi
}
