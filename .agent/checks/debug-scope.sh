#!/usr/bin/env bash
# debug-scope.sh — enforces "fix, don't refactor" rule.
# Compares proposed changes against the file list in the debug report.
# Hard fails if changes touch files outside the diagnosed scope.
set -euo pipefail

REPORT="${1:-}"
if [[ -z "$REPORT" || ! -f "$REPORT" ]]; then
  echo "debug-scope: missing debug report" >&2
  exit 2
fi

# Extract files listed under "## Affected Files" in the report.
declared=$(awk '
  /^## Affected Files/ { in_section=1; next }
  /^## / && in_section { in_section=0 }
  in_section && /^- / { print substr($0, 3) }
' "$REPORT" | sed 's/:.*//')

if [[ -z "$declared" ]]; then
  echo "debug-scope: HARD FAIL — no affected files declared in report" >&2
  exit 1
fi

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
changed=$(git -C "$PROJECT_ROOT" diff --name-only 2>/dev/null || true)

violations=()
while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  if ! grep -qxF "$f" <<< "$declared"; then
    violations+=("$f")
  fi
done <<< "$changed"

if (( ${#violations[@]} > 0 )); then
  echo "debug-scope: HARD FAIL — changes outside diagnosed scope:" >&2
  printf '  %s\n' "${violations[@]}" >&2
  echo "Either expand the diagnosis (and re-justify) or remove these changes." >&2
  exit 1
fi

echo "debug-scope: OK"
