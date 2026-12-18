#!/usr/bin/env bash
# Claude Code Stop hook: keep working while `pnpm typecheck` fails.
# Exit 0 lets Claude finish. Exit 2 blocks the stop and hands stderr back to Claude.
set -u
export TURBO_TELEMETRY_DISABLED=1

root="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}"
cd "$root" || exit 0

# A fresh clone without dependencies has nothing to check yet.
[ -d node_modules ] || exit 0

if output=$(pnpm --silent typecheck 2>&1); then
  exit 0
fi

errors=$(printf '%s\n' "$output" | grep -E 'error TS[0-9]+' | head -n 40)
[ -n "$errors" ] || errors=$(printf '%s\n' "$output" | tail -n 40)

{
  echo "pnpm typecheck fails. Fix these errors before you finish:"
  printf '%s\n' "$errors"
} >&2
exit 2
