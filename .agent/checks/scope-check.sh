#!/usr/bin/env bash
# scope-check.sh — PreToolUse hook for Claude Code (Write|Edit|MultiEdit).
# ACTION layer: reads the tool-call JSON from stdin and blocks the write when the
# target is contract-controlled or outside the active role's declared scope.
# Exits non-zero to BLOCK the tool call. Registered in .claude/settings.json by
# `agent-contract init`. Pairs with bash-write-guard.sh (Bash writes) and
# post-generate.sh (the authoritative diff/outcome check).
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_ROOT="$(cd "$ROOT/.." && pwd)"
SESSION_DIR="$ROOT/session"
source "$ROOT/checks/scope-lib.sh"

# Read tool input JSON from stdin (Claude Code sends this for PreToolUse hooks)
TOOL_INPUT=$(cat 2>/dev/null || true)
[[ -z "$TOOL_INPUT" ]] && exit 0

# Extract file_path from tool input JSON (handles Write, Edit, MultiEdit)
FILE_PATH=$(printf '%s' "$TOOL_INPUT" | grep -oE '"file_path"[[:space:]]*:[[:space:]]*"[^"]*"' | head -1 | grep -oE '"[^"]*"$' | tr -d '"' 2>/dev/null || true)
[[ -z "$FILE_PATH" ]] && exit 0

# Make path relative to project root
REL_PATH="${FILE_PATH#$PROJECT_ROOT/}"
# If path still absolute (didn't start with project root), skip
[[ "$REL_PATH" = /* ]] && exit 0

# Gap 0 — contract-controlled files are NEVER agent-writable, even though they live
# under .agent/. Without this the agent could rewrite active-role.txt to switch roles
# mid-task, widen a role YAML, or edit the guards themselves.
if scope_is_protected "$REL_PATH"; then
  printf 'scope-check: BLOCKED — %s is contract-controlled and cannot be edited from inside a session.\n' "$REL_PATH" >&2
  printf '  Change it out-of-band: a human edit or `agent-contract update`, not the agent.\n' >&2
  exit 1
fi

# Other contract infrastructure (memory, decisions, handoffs, session notes) stays writable.
case "$REL_PATH" in .agent/*) exit 0 ;; esac

# Fail-closed: no active role declared → block all source writes.
# Running .agent/checks/pre-generate.sh declares the role; do that first.
if [[ ! -f "$SESSION_DIR/active-role.txt" ]]; then
  printf 'scope-check: BLOCKED — no active role declared.\n' >&2
  printf '  Run .agent/checks/pre-generate.sh <spec> <role>, or have the dispatcher set the role,\n' >&2
  printf '  before editing source files. Valid roles: generator integrator tester reviewer debugger documenter security\n' >&2
  exit 1
fi

ROLE=$(tr -d '[:space:]' < "$SESSION_DIR/active-role.txt")
ROLE_FILE="$ROOT/roles/${ROLE}.yaml"

# Fail-closed: declared role has no definition file → block (was: silently allow).
if [[ ! -f "$ROLE_FILE" ]]; then
  printf 'scope-check: BLOCKED — active role "%s" has no .agent/roles/%s.yaml.\n' "$ROLE" "$ROLE" >&2
  printf '  Set a valid role: generator integrator tester reviewer debugger documenter security\n' >&2
  exit 1
fi

# Parse may_create + may_modify globs via the shared engine (bash 3.2-safe; no mapfile).
allowed=()
while IFS= read -r p; do [[ -n "$p" ]] && allowed+=("$p"); done < <(scope_role_patterns "$ROLE_FILE")

# Gap 3 — empty scope is FAIL-CLOSED. A role that declares no writable globs is
# read-only (e.g. reviewer, security) and may not write source. Previously an empty
# scope passed everything, which inverted the intent.
if (( ${#allowed[@]} == 0 )); then
  printf 'scope-check: BLOCKED — role "%s" declares no writable paths (read-only role): %s\n' "$ROLE" "$REL_PATH" >&2
  exit 1
fi

# Check file against allowed patterns
for pattern in "${allowed[@]}"; do
  case "$REL_PATH" in $pattern) exit 0 ;; esac
done

printf 'scope-check: BLOCKED — role %s cannot write: %s\n' "$ROLE" "$REL_PATH" >&2
printf '  Allowed: %s\n' "${allowed[*]}" >&2
printf '  Switch to the correct role out-of-band, or widen .agent/roles/%s.yaml (a human change).\n' "$ROLE" >&2
exit 1
