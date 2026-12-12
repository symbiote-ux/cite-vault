---
name: milestone-runner
description: >
  Spec-Driven Development Milestone Runner. Executes exactly one milestone from
  docs/system-design.md, runs tests (test-engineer) and code review
  (code-reviewer), and hands off a verified diff for the user to commit.
---

# Spec-Driven Milestone Runner

Follow this loop strictly for **one milestone at a time**:

1. **Read Spec:** Confirm the current milestone's scope and acceptance criteria in `docs/system-design.md` and `requirements.txt`.
2. **Implement:** Write only the files required for this milestone, adhering to `.agents/rules/coding-style.md` and `AGENTS.md`.
3. **Test:** Invoke the `test-engineer` workflow/subagent to write and run Vitest unit/integration tests or smoke checks for this milestone.
4. **Review:** Invoke the `code-reviewer` workflow/subagent on the diff (`git diff` / new files) and fix any blockers.
5. **Hand Off for Commit:** Report verification results and suggest a clear commit message. Stop and wait for the user to commit before starting the next milestone.
