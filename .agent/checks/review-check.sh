#!/usr/bin/env bash
# review-check.sh — run by the reviewer role after tester completes.
# Checks: convention compliance, naming, line limits, debug statements,
#         common code smells, and test file coverage.
# Hard fails on any blocking violation.
# Compatible with bash 3.x (macOS default).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_ROOT="$(cd "$ROOT/.." && pwd)"
CONVENTIONS="$ROOT/conventions.yaml"

FAIL=0
WARNINGS=0

# ── Read conventions.yaml ─────────────────────────────────────────────────────
max_lines=300
naming_files=""
testing_required=""

if [[ -f "$CONVENTIONS" ]]; then
  raw_max=$(grep -E '^\s*max_lines_per_file\s*:' "$CONVENTIONS" | grep -oE '[0-9]+' | head -1 || true)
  [[ -n "${raw_max:-}" ]] && max_lines="$raw_max"

  naming_files=$(grep -E '^\s*files\s*:' "$CONVENTIONS" | head -1 | sed 's/.*:\s*//' | tr -d '"'"'" | xargs || true)

  testing_required=$(grep -A5 'required_for' "$CONVENTIONS" | grep -E '^\s*-\s+' | sed 's/.*-\s*//' | xargs || true)
fi

# ── Gather changed source files ───────────────────────────────────────────────
changed=""
if [[ -d "$PROJECT_ROOT/.git" ]]; then
  changed=$(git -C "$PROJECT_ROOT" diff --name-only --cached 2>/dev/null || git -C "$PROJECT_ROOT" diff --name-only || true)
fi

src_files=""
while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  [[ ! -f "$PROJECT_ROOT/$f" ]] && continue
  case "$f" in
    .agent/*|docs/*|*.md|*.txt|*.json|*.yaml|*.yml|*.lock|*.sum) continue ;;
  esac
  src_files="${src_files}${f}"$'\n'
done <<< "${changed:-}"

# ── 1. File naming convention ─────────────────────────────────────────────────
if [[ "$naming_files" == "kebab-case" ]]; then
  while IFS= read -r f; do
    [[ -z "$f" ]] && continue
    basename="${f##*/}"
    name_no_ext="${basename%.*}"
    case "$name_no_ext" in index|main|[A-Z]*) continue ;; esac
    if echo "$name_no_ext" | grep -qE '[A-Z_]'; then
      echo "review-check: BLOCKING — file name not kebab-case: $f" >&2
      FAIL=1
    fi
  done <<< "${src_files:-}"
fi

# ── 2. Line count against max_lines_per_file ─────────────────────────────────
while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  lines=$(wc -l < "$PROJECT_ROOT/$f" 2>/dev/null || echo 0)
  if (( lines > max_lines )); then
    echo "review-check: BLOCKING — $f exceeds max_lines_per_file ($lines > $max_lines)" >&2
    FAIL=1
  fi
done <<< "${src_files:-}"

# ── 3. Debug statements left in code ─────────────────────────────────────────
DEBUG_PATTERNS=(
  'console\.log('
  'console\.debug('
  'var_dump('
  'print_r('
  '\bdd('
  '\bdump('
  'debugger;'
  'binding\.pry'
  'byebug'
  'fmt\.Println('
  'System\.out\.println('
)

while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  case "$f" in *.js|*.ts|*.jsx|*.tsx|*.php|*.rb|*.py|*.go|*.java|*.cs) ;; *) continue ;; esac
  for pat in "${DEBUG_PATTERNS[@]}"; do
    if grep -qE "$pat" "$PROJECT_ROOT/$f" 2>/dev/null; then
      echo "review-check: BLOCKING — debug statement found in $f (pattern: $pat)" >&2
      FAIL=1
    fi
  done
done <<< "${src_files:-}"

# ── 4. Empty catch blocks ─────────────────────────────────────────────────────
while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  case "$f" in *.js|*.ts|*.jsx|*.tsx|*.java|*.cs) ;; *) continue ;; esac
  if grep -qE 'catch[[:space:]]*(\([^)]*\))?[[:space:]]*\{[[:space:]]*\}' "$PROJECT_ROOT/$f" 2>/dev/null; then
    echo "review-check: BLOCKING — empty catch block in $f (swallows errors silently)" >&2
    FAIL=1
  fi
done <<< "${src_files:-}"

# ── 5. Loose equality in JS/TS ────────────────────────────────────────────────
while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  case "$f" in *.js|*.ts|*.jsx|*.tsx) ;; *) continue ;; esac
  if grep -qE '[^=!]==[^=]|[^!]!=[^=]' "$PROJECT_ROOT/$f" 2>/dev/null; then
    echo "review-check: WARNING — loose equality (== or !=) found in $f; prefer === / !==" >&2
    WARNINGS=$((WARNINGS + 1))
  fi
done <<< "${src_files:-}"

# ── 6. Hardcoded localhost / 127.0.0.1 in non-config/non-test source ─────────
while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  case "$f" in *.test.*|*.spec.*|*_test.*|*_spec.*|*.config.*) continue ;; esac
  case "$f" in *.js|*.ts|*.jsx|*.tsx|*.php|*.py|*.go|*.java|*.rb|*.cs) ;; *) continue ;; esac
  if grep -qE 'localhost|127\.0\.0\.1' "$PROJECT_ROOT/$f" 2>/dev/null; then
    echo "review-check: WARNING — hardcoded localhost/127.0.0.1 in $f; use env var or config" >&2
    WARNINGS=$((WARNINGS + 1))
  fi
done <<< "${src_files:-}"

# ── 7. TODO / FIXME in generated code ────────────────────────────────────────
while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  if grep -qiE '\b(TODO|FIXME|HACK|XXX)\b' "$PROJECT_ROOT/$f" 2>/dev/null; then
    echo "review-check: WARNING — unresolved TODO/FIXME in $f; resolve or track as a follow-up" >&2
    WARNINGS=$((WARNINGS + 1))
  fi
done <<< "${src_files:-}"

# ── 8. Test coverage alignment ────────────────────────────────────────────────
if [[ -n "${testing_required:-}" ]]; then
  while IFS= read -r f; do
    [[ -z "$f" ]] && continue
    needs_test=0
    case "$f" in
      *service*|*Service*) echo "$testing_required" | grep -q 'service_layer' && needs_test=1 ;;
      *controller*|*Controller*) echo "$testing_required" | grep -q 'controller_layer' && needs_test=1 ;;
    esac
    if (( needs_test )); then
      base="${f##*/}"
      name_no_ext="${base%.*}"
      test_match=$(find "$PROJECT_ROOT" \( -path '*/.git' -prune \) -o \
        \( -name "*${name_no_ext}*" -path '*/test*/*' -print \) \
        -o \( -name "*${name_no_ext}*" -path '*/spec*/*' -print \) 2>/dev/null | head -1 || true)
      if [[ -z "$test_match" ]]; then
        echo "review-check: BLOCKING — no test file found for $f (conventions require testing for $testing_required)" >&2
        FAIL=1
      fi
    fi
  done <<< "${src_files:-}"
fi

# ── Summary ───────────────────────────────────────────────────────────────────
if (( FAIL > 0 )); then
  echo "review-check: HARD FAIL — blocking violations found; generator must fix before documenter runs" >&2
  exit 1
fi

if (( WARNINGS > 0 )); then
  echo "review-check: OK (with $WARNINGS warning(s) — review before merging)"
else
  echo "review-check: OK"
fi
