#!/usr/bin/env bash
# bash-write-guard.sh — PreToolUse hook for Claude Code (Bash).
# Best-effort ACTION layer: blocks Bash commands that appear to write to or delete a
# contract-controlled file (active-role.txt, roles/*, checks/*, .claude/settings*).
# This is the one gap scope-check.sh can't see. It is intentionally conservative —
# when in doubt it ALLOWS, because post-generate.sh's diff check is the authoritative
# backstop for any file change regardless of how it was made.
set -uo pipefail

# Pull the command string out of the Bash tool-call JSON. Loose extraction is fine:
# we only need to know whether a write construct sits ADJACENT to a contract path.
TOOL_INPUT=$(cat 2>/dev/null || true)
[[ -z "$TOOL_INPUT" ]] && exit 0
CMD=$(printf '%s' "$TOOL_INPUT" | sed -E 's/.*"command"[[:space:]]*:[[:space:]]*"//; s/"[[:space:]]*}*[[:space:]]*$//')
[[ -z "$CMD" ]] && exit 0

# Contract-controlled paths (must mirror scope_is_protected in scope-lib.sh).
PROT='(\.agent/session/active-role\.txt|\.agent/roles/|\.agent/checks/|\.claude/settings(\.local)?\.json)'

# Block only when a write construct targets a protected path. The protected path must be
# ADJACENT to the write op, so harmless reads with unrelated redirects (e.g.
# 'cat .agent/roles/x 2>/dev/null') don't trip the guard:
#   RE1 — redirection straight into a protected path:  > .agent/roles/x   >>'.agent/checks/y'
#   RE2 — a mutating command (tee/sed -i/rm/cp/mv/dd/truncate/install/ln) with a protected
#         arg before the next ; | & separator. Command words are token-anchored so we don't
#         match substrings like "add" (dd), "vuln" (ln) or "remove" (rm).
RE1=">>?[[:space:]]*[\"']?$PROT"
RE2="(^|[;&|[:space:]])(tee|sed[[:space:]]+-i|rm|cp|mv|dd|truncate|install|ln)([[:space:]]+[^;|&]*)?[\"']?$PROT"

if printf '%s' "$CMD" | grep -qE "$RE1" || printf '%s' "$CMD" | grep -qE "$RE2"; then
  printf 'bash-write-guard: BLOCKED — this command appears to modify a contract-controlled file.\n' >&2
  printf '  Off-limits to the agent: .agent/roles/**, .agent/checks/**, .agent/session/active-role.txt, .claude/settings*.\n' >&2
  printf '  Change those out-of-band (human / agent-contract update), not from inside a session.\n' >&2
  exit 1
fi

exit 0
