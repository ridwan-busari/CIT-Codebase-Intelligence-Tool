#!/usr/bin/env bash
# scope-lib.sh — shared scope logic. SOURCED by scope-check.sh, bash-write-guard.sh
# and post-generate.sh; not meant to run standalone (defines functions only, no exits,
# no 'set' so it can't alter the caller's shell options).
#
# This file is itself contract-controlled: the guards below refuse agent writes to it.

# scope_is_protected REL_PATH
#   Return 0 (true) when REL_PATH is a contract-controlled file the agent must never
#   write — doing so would let it rewrite its own role, widen its scope, or disable a
#   guard. These are changed out-of-band (human / `agent-contract update`), never from
#   inside an agent session. Paths are project-root-relative.
scope_is_protected() {
  case "$1" in
    .agent/session/active-role.txt) return 0 ;;
    .agent/roles/*)                 return 0 ;;
    .agent/checks/*)                return 0 ;;
    .claude/settings.json)          return 0 ;;
    .claude/settings.local.json)    return 0 ;;
  esac
  return 1
}

# scope_role_patterns ROLE_FILE
#   Print the role's allowed globs (may_create + may_modify), one per line.
#   An explicit empty list ([]) yields no lines — callers treat "no patterns" as
#   fail-closed (a read-only role), NOT as "anything goes".
scope_role_patterns() {
  local role_file="$1" line in_block=0 p
  [[ -f "$role_file" ]] || return 0
  while IFS= read -r line; do
    if [[ "$line" =~ ^[[:space:]]*(may_create|may_modify)[[:space:]]*: ]]; then
      [[ "$line" =~ \[\] ]] && { in_block=0; continue; }
      in_block=1; continue
    fi
    if [[ $in_block -eq 1 ]]; then
      if [[ "$line" =~ ^[[:space:]]*-[[:space:]]+(.+) ]]; then
        p="${BASH_REMATCH[1]//\"/}"
        printf '%s\n' "$p"
      else
        in_block=0
      fi
    fi
  done < "$role_file"
}
