#!/usr/bin/env bash
# security-audit.sh — run by the security role after code generation.
# Scans for exposed credentials, insecure patterns, and vulnerable dependencies.
# Hard fails on any critical or high-severity finding.
# Compatible with bash 3.x (macOS default).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_ROOT="$(cd "$ROOT/.." && pwd)"

FAIL=0

# Gather changed/staged files (fall back to all tracked files outside .agent/)
changed=""
if [[ -d "$PROJECT_ROOT/.git" ]]; then
  changed=$(git -C "$PROJECT_ROOT" diff --name-only --cached 2>/dev/null || git -C "$PROJECT_ROOT" diff --name-only || true)
fi
if [[ -z "${changed:-}" ]]; then
  changed=$(git -C "$PROJECT_ROOT" ls-files 2>/dev/null | grep -v '^.agent/' || true)
fi

# ── 1. Exposed credentials ────────────────────────────────────────────────────
CRED_PATTERNS=(
  'password\s*=\s*["'"'"'][^"'"'"']{4,}'
  'api_?key\s*=\s*["'"'"'][^"'"'"']{8,}'
  'secret\s*=\s*["'"'"'][^"'"'"']{8,}'
  'token\s*=\s*["'"'"'][^"'"'"']{8,}'
  'private_?key\s*=\s*["'"'"'][^"'"'"']{8,}'
  'AUTH_TOKEN\s*=\s*[^$\n][^\n]{4,}'
  'AWS_SECRET_ACCESS_KEY\s*=\s*[^$\n][^\n]{4,}'
  'BEGIN (RSA|EC|OPENSSH|PGP) PRIVATE KEY'
)

while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  [[ ! -f "$PROJECT_ROOT/$f" ]] && continue
  # Skip example/documentation files — they contain placeholder variable names only
  case "$f" in
    *.md|*.example|*.txt|.env.example|.env.*.example) continue ;;
    .agents/*|.claude/*|.cursor/*|.agent/*) continue ;;
  esac
  for pat in "${CRED_PATTERNS[@]}"; do
    if grep -qiE "$pat" "$PROJECT_ROOT/$f" 2>/dev/null; then
      echo "security-audit: HARD FAIL — possible credential in $f (pattern: $pat)" >&2
      FAIL=1
    fi
  done
done <<< "${changed:-}"

# ── 2. .env files committed to git (excluding .env.example templates) ─────────
if [[ -d "$PROJECT_ROOT/.git" ]]; then
  tracked_env=$(git -C "$PROJECT_ROOT" ls-files | grep -E '^\.env$|^\.env\.[^e][^x]' || true)
  if [[ -n "$tracked_env" ]]; then
    echo "security-audit: HARD FAIL — .env file(s) tracked by git:" >&2
    echo "$tracked_env" | sed 's/^/  /' >&2
    FAIL=1
  fi
fi

# ── 3. Insecure code patterns (bash 3.x-compatible: parallel arrays) ──────────
INSECURE_KEYS=(
  "eval("
  "innerHTML "
  "dangerouslySetInnerHTML"
  "shell=True"
  "os.system("
  "MD5("
  "Math.random()"
)
INSECURE_MSGS=(
  "dangerous eval — arbitrary code execution risk"
  "innerHTML assignment — XSS risk; use textContent or a sanitiser"
  "React dangerouslySetInnerHTML — XSS risk"
  "subprocess shell=True — command injection risk"
  "os.system — command injection risk; use subprocess with a list"
  "MD5 for hashing — not collision-resistant; use SHA-256 or better"
  "Math.random — not cryptographically secure; use crypto.getRandomValues"
)

while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  [[ ! -f "$PROJECT_ROOT/$f" ]] && continue
  case "$f" in
    *.js|*.ts|*.jsx|*.tsx|*.py|*.php|*.rb|*.go|*.java|*.cs) ;;
    *) continue ;;
  esac
  i=0
  while [[ $i -lt ${#INSECURE_KEYS[@]} ]]; do
    if grep -qF "${INSECURE_KEYS[$i]}" "$PROJECT_ROOT/$f" 2>/dev/null; then
      echo "security-audit: WARNING — $f: ${INSECURE_MSGS[$i]}" >&2
    fi
    i=$((i + 1))
  done
done <<< "${changed:-}"

# ── 4. Dependency vulnerability scan ─────────────────────────────────────────
if [[ -f "$PROJECT_ROOT/package.json" ]] && command -v npm &>/dev/null; then
  echo "security-audit: running npm audit..."
  npm_audit_json=$(npm audit --json 2>/dev/null || true)
  critical=$(echo "$npm_audit_json" | grep -oE '"critical":[[:space:]]*[0-9]+' | grep -oE '[0-9]+' | head -1 || echo 0)
  high=$(echo "$npm_audit_json" | grep -oE '"high":[[:space:]]*[0-9]+' | grep -oE '[0-9]+' | head -1 || echo 0)
  critical=${critical:-0}
  high=${high:-0}
  if (( critical + high > 0 )); then
    echo "security-audit: HARD FAIL — ${critical} critical and ${high} high npm vulnerabilities; run \`npm audit\` for details" >&2
    FAIL=1
  fi
fi

if [[ -f "$PROJECT_ROOT/requirements.txt" ]] && command -v safety &>/dev/null; then
  echo "security-audit: running safety check..."
  safety check -r "$PROJECT_ROOT/requirements.txt" || {
    echo "security-audit: HARD FAIL — vulnerable Python dependencies detected" >&2
    FAIL=1
  }
fi

if (( FAIL )); then
  echo "security-audit: HARD FAIL — resolve all critical findings above before merging." >&2
  exit 1
fi

echo "security-audit: OK"
