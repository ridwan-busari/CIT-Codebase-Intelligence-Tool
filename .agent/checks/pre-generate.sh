#!/usr/bin/env bash
# pre-generate.sh — gate before any role runs.
# Reads inputs_required from the active role YAML; falls back to generator defaults.
# Hard fails if required inputs are missing.
# Warns if the codebase map is stale relative to the last git commit.
# Usage: pre-generate.sh <task-spec.json> [role-name]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_ROOT="$(cd "$ROOT/.." && pwd)"

SPEC="${1:-}"
if [[ -z "$SPEC" || ! -f "$SPEC" ]]; then
  echo "pre-generate: missing task spec file" >&2
  exit 2
fi

ROLE_NAME="${2:-generator}"
ROLE_YAML="$ROOT/roles/${ROLE_NAME}.yaml"

# Persist the active role so the scope-check (PreToolUse) and write-handoff (Stop)
# hooks can read it. This collapses boot step 6 into the pre-generate gate: running
# the gate IS declaring the role, so it can't be silently skipped. Only persist a
# real role (one with a matching roles/<name>.yaml).
if [[ -f "$ROLE_YAML" ]]; then
  mkdir -p "$ROOT/session"
  printf '%s\n' "$ROLE_NAME" > "$ROOT/session/active-role.txt"
fi

# Parse inputs_required from the role YAML when available.
required=()
if [[ -f "$ROLE_YAML" ]]; then
  in_inputs=0
  while IFS= read -r rl; do
    if [[ "$rl" =~ ^inputs_required: ]]; then
      in_inputs=1; continue
    fi
    if [[ $in_inputs -eq 1 ]]; then
      if [[ "$rl" =~ ^[[:space:]]*-[[:space:]]+(.+) ]]; then
        required+=("${BASH_REMATCH[1]//\"/}")
      else
        in_inputs=0
      fi
    fi
  done < "$ROLE_YAML"
fi

# Fall back to generator defaults when role has no inputs_required.
if (( ${#required[@]} == 0 )); then
  required=(feature_name input_shape output_shape error_cases)
fi

missing=()
for k in "${required[@]}"; do
  if ! grep -q "\"$k\"" "$SPEC"; then
    missing+=("$k")
  fi
done

if (( ${#missing[@]} > 0 )); then
  echo "pre-generate: HARD FAIL — missing required fields: ${missing[*]}" >&2
  echo "agent must ask the human for these before proceeding." >&2
  exit 1
fi

# Codebase map freshness — warn when map predates the last commit.
# Stale map = agent navigates by outdated index; run `agent-contract update` to fix.
if [[ -f "$ROOT/memory/codebase-map.md" ]] && [[ -d "$PROJECT_ROOT/.git" ]]; then
  last_commit=$(git -C "$PROJECT_ROOT" log -1 --format="%ct" 2>/dev/null || echo 0)
  map_mtime=$(stat -c %Y "$ROOT/memory/codebase-map.md" 2>/dev/null || stat -f %m "$ROOT/memory/codebase-map.md" 2>/dev/null || echo 0)
  if (( last_commit > map_mtime )); then
    echo "pre-generate: WARNING — codebase-map.md predates the last git commit." >&2
    echo "  Run 'agent-contract update' to refresh the index before large tasks." >&2
  fi
fi

echo "pre-generate: OK"
