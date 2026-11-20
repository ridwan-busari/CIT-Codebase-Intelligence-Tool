#!/usr/bin/env bash
# post-generate.sh — runs after the generator emits files.
# Checks: scope, conventions, size.
# Hard fails on any violation.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_ROOT="$(cd "$ROOT/.." && pwd)"
source "$ROOT/checks/scope-lib.sh"

# Gather changed files (empty when not a git repo)
changed=""
if [[ -d "$PROJECT_ROOT/.git" ]]; then
  changed=$(git -C "$PROJECT_ROOT" diff --name-only --cached 2>/dev/null || git -C "$PROJECT_ROOT" diff --name-only || true)
fi

# Role scope check — the OUTCOME layer. Enforces the active role's declared
# may_create/may_modify against every changed file in the diff, regardless of HOW the
# file was written (Bash redirects, sed -i, etc. all show up here). Wire this as a
# git pre-commit / CI gate to make it authoritative. Only runs when a role is declared,
# so it stays CI-friendly; uses the shared scope-lib engine for parity with the hooks.
if [[ -n "$changed" && -f "$ROOT/session/active-role.txt" ]]; then
  ACTIVE_ROLE=$(tr -d '[:space:]' < "$ROOT/session/active-role.txt")
  ROLE_YAML="$ROOT/roles/${ACTIVE_ROLE}.yaml"
  if [[ -f "$ROLE_YAML" ]]; then
    allowed_role_patterns=()
    while IFS= read -r p; do [[ -n "$p" ]] && allowed_role_patterns+=("$p"); done < <(scope_role_patterns "$ROLE_YAML")
    while IFS= read -r f; do
      [[ -z "$f" ]] && continue
      # Contract infrastructure (memory, decisions, handoffs) is allowed regardless of
      # role. Protected files are not re-blocked here: `agent-contract update` legitimately
      # regenerates them, and a human committing that must not be hard-failed. In-session
      # agent tampering with protected files is stopped by the PreToolUse guards instead.
      case "$f" in .agent/*) continue ;; esac
      ok=0
      for pattern in "${allowed_role_patterns[@]}"; do
        case "$f" in $pattern) ok=1; break ;; esac
      done
      if (( !ok )); then
        # Fail-closed: an empty allowed list (read-only role) means ANY source change is a violation.
        if (( ${#allowed_role_patterns[@]} == 0 )); then
          echo "post-generate: HARD FAIL — role '${ACTIVE_ROLE}' is read-only (no writable paths) but changed: $f" >&2
        else
          echo "post-generate: HARD FAIL — role '${ACTIVE_ROLE}' scope violation: $f" >&2
          echo "  Allowed: ${allowed_role_patterns[*]}" >&2
        fi
        exit 1
      fi
    done <<< "$changed"
  fi
fi

# Read persona from manifest.yaml (default: pragmatist).
PERSONA="pragmatist"
if [[ -f "$ROOT/manifest.yaml" ]]; then
  _p=$(grep -oE '^persona:[[:space:]]*[a-z]+' "$ROOT/manifest.yaml" | grep -oE '[a-z]+$' | head -1 || true)
  [[ -n "$_p" ]] && PERSONA="$_p"
fi

# New-package gate — hard-fail when package.json changed without a logged approval.
_np_policy=""
if [[ -f "$ROOT/conventions.yaml" ]]; then
  _np_policy=$(grep -oE 'new_packages:[[:space:]]*[a-z_]+' "$ROOT/conventions.yaml" | grep -oE '[a-z_]+$' | head -1 || true)
fi
if [[ "$_np_policy" == "requires_human_approval" && -n "$changed" ]]; then
  if printf '%s\n' "$changed" | grep -qE '(^|/)package\.json$'; then
    _approved=0
    if [[ -f "$ROOT/memory/decisions.jsonl" ]] && tail -10 "$ROOT/memory/decisions.jsonl" 2>/dev/null | grep -qi "approv"; then
      _approved=1
    fi
    if (( !_approved )); then
      echo "post-generate: HARD FAIL — package.json changed but no approval logged." >&2
      echo "  conventions.yaml requires human approval for new packages." >&2
      echo "  Append an approval entry to .agent/memory/decisions.jsonl before adding dependencies." >&2
      exit 1
    fi
  fi
fi

# Architect persona gate — decisions.jsonl entry required when >3 files changed.
if [[ "$PERSONA" == "architect" && -n "$changed" ]]; then
  _fc=$(printf '%s\n' "$changed" | grep -c . || echo 0)
  if (( _fc > 3 )); then
    if [[ ! -f "$ROOT/memory/decisions.jsonl" ]] || ! tail -1 "$ROOT/memory/decisions.jsonl" 2>/dev/null | grep -q '"task"'; then
      echo "post-generate: HARD FAIL — architect persona: ${_fc} files changed with no decision logged." >&2
      echo "  Append a decisions.jsonl entry explaining the architectural decision before proceeding." >&2
      exit 1
    fi
  fi
fi

# Size check — reads max_lines_per_file from conventions.yaml (default 300).
MAX_LINES=300
if [[ -f "$ROOT/conventions.yaml" ]]; then
  _ml=$(grep -oE 'max_lines_per_file:[[:space:]]*[0-9]+' "$ROOT/conventions.yaml" | grep -oE '[0-9]+' | head -1 || true)
  [[ -n "$_ml" ]] && MAX_LINES="$_ml"
fi
if [[ -d "$PROJECT_ROOT/src" ]]; then
  while IFS= read -r f; do
    lines=$(wc -l < "$f")
    if (( lines > MAX_LINES )); then
      echo "post-generate: HARD FAIL — $f exceeds ${MAX_LINES} lines ($lines)" >&2
      exit 1
    fi
  done < <(find "$PROJECT_ROOT/src" -type f \( -name "*.ts" -o -name "*.js" -o -name "*.php" -o -name "*.py" -o -name "*.go" \))
fi


echo "post-generate: OK"
