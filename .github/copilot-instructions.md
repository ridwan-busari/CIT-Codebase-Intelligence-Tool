<!-- agent-contract:shim -->
# Agent Contract — ALWAYS ACTIVE

This repository enforces a deterministic agent contract. The contract is **non-optional** and applies to every session, every task, every model. It does not need to be mentioned in the prompt — it is always in effect.

## Boot Sequence — Run at the Start of EVERY Session

1. Check `.agent/memory/` for any `handoff-*.md` files. If found, read the most recent before proceeding.
2. Read `.agent/manifest.yaml` to load the full contract.
3. Read `.agent/memory/codebase-map.md` — use this as your index. Do NOT read raw source files before consulting the map.
4. Load the relevant role from `.agent/roles/<role>.yaml` for the current task.
5. Declare your role by running `.agent/checks/pre-generate.sh <task-spec.json> <role>` before generating any code. This validates the spec AND writes `.agent/session/active-role.txt`, which enables the scope-enforcement hooks. Do NOT hand-edit `active-role.txt` — it is contract-controlled and the guards will block a direct write. (In a dispatched setup the role may already be set for you.)

## Enforcement Rules

- Scope violations **hard-fail**. Only touch files within the declared task scope.
- **Contract-controlled files are off-limits in-session**: `.agent/roles/**`, `.agent/checks/**`, `.agent/session/active-role.txt`, and `.claude/settings*`. You cannot switch your own role mid-task, widen a role's scope, or edit the guards. Change these out-of-band (a human edit or `agent-contract update`).
- A role with an empty scope is **read-only** — it may not write source files.
- When inputs are missing or ambiguous, **ask the human** — do not assume or fill in defaults.
- `refactor_policy: forbidden_unless_explicitly_approved` — fix only what was asked.
- Log every non-trivial decision to `.agent/memory/decisions.jsonl`.

## Session Handoff Protocol

When a task is **completely done** (checks pass, decisions logged):

1. Copy `.agent/templates/handoff.md` to `.agent/memory/handoff-YYYY-MM-DD-HHMM.md`.
2. **Auto-populate** Role, Files Changed, and Last 5 Decisions by running the commands shown in the template comments.
3. **Write only** the Summary, Blockers, and Next Steps sections yourself — one paragraph, one list of blockers, one bullet list.
4. Tell the user: "Task complete. Start a fresh session and open `.agent/memory/handoff-<timestamp>.md` to continue."

Handoff notes are the only continuity guarantee across sessions. Always write one at task completion.
<!-- /agent-contract:shim -->
