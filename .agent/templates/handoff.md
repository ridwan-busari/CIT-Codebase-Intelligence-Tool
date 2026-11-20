# Handoff — {{YYYY-MM-DD-HHMM}}

<!-- ═══ AUTO-POPULATE: run each command and paste the output ═══ -->
## Role
<!-- cat .agent/session/active-role.txt -->

## Files Changed
<!-- git diff --name-only HEAD || git diff --name-only --cached -->

## Last 5 Decisions
<!-- tail -5 .agent/memory/decisions.jsonl -->

<!-- ═══ MODEL-FILL: write only these three sections ═══ -->
## Summary
<!-- One paragraph. What was accomplished and why. No vague language. -->

## Blockers
<!-- List any unresolved issues. Write "none" if clean. -->

## Next Steps
<!-- Bullet list. Each item: specific file or action, and why it comes next. -->

---
## Resume Prompt
```
Resuming from handoff {{YYYY-MM-DD-HHMM}}. Role: {{ROLE}}.
Boot: .agent/memory/codebase-map.md → .agent/memory/decisions.jsonl → this file.
Next: {{paste Next Steps bullets here}}
```
