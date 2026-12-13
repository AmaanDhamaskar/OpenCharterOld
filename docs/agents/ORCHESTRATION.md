# Multi-agent build protocol

OpenCharter is built by one orchestrator session that delegates every task to subagents. This file
is the full protocol; `AGENTS.md` carries the summary every agent sees.

## 1. Roles and models

| Role | Claude Code | Codex | Definition |
| --- | --- | --- | --- |
| Orchestrator | `fable`, effort `high` | `gpt-6.2-astra`, effort `high` | The main session. Configured in `.claude/settings.json` and `.codex/config.toml`. |
| Executor | `opus`, effort `high` | `gpt-6.2-sol`, effort `high` | `.claude/agents/executor.md`, `.codex/agents/executor.toml` |
| Reviewer | `opus`, effort `xhigh` | `gpt-6.2-sol`, effort `xhigh` | `.claude/agents/reviewer.md`, `.codex/agents/reviewer.toml` |

If a named model or effort level is unavailable in the session, use the closest available one and
record the substitution in `docs/tasks/STATUS.md`. Do not silently downgrade the reviewer below the
executor.

## 2. What each role does

### Orchestrator

- Owns the plan: reads `ROADMAP.md`, breaks the current milestone into task files, orders them by
  dependency, and keeps `docs/tasks/STATUS.md` current.
- Dispatches one executor per task and one fresh reviewer per completed task.
- Integrates: merges approved task branches, resolves conflicts, keeps `main` green.
- Reviews key changes at each milestone (section 6) and writes `docs/reviews/M<n>.md`.
- Does not implement feature tasks. It may make small integration fixes (merge conflicts, a broken
  import after two merges) and edits to `docs/`.
- Protects its own context: asks subagents for short structured reports, not transcripts.

### Executor

- Implements exactly one task file, nothing more.
- Works on its own branch (`task/M<n>-T<nn>-<slug>`), in its own worktree when the tool supports it.
- Writes tests first or alongside the code. Runs lint, typecheck and the relevant test suites.
- Updates documentation the task changes.
- Reports back in the format of section 5. Does not merge. Does not spawn agents.

### Reviewer

- Reviews exactly one task: the diff of the task branch against its base, the task file, and the
  requirement IDs it cites.
- Starts with a fresh context. It has not seen the executor's reasoning, only the result.
- Runs the checks itself; does not trust the executor's report.
- Never edits code. Returns a verdict in the format of section 5.

## 3. Task files

Create the milestone folder `docs/tasks/M<n>/` when planning its first task. Copy
`docs/tasks/TEMPLATE.md` to `docs/tasks/M<n>/M<n>-T<nn>-<slug>.md` for each task, including fixes
and subtasks. Use the same milestone number in the folder, filename and Milestone field.
Keep `STATUS.md` and `TEMPLATE.md` at the root of `docs/tasks/`.

Link each task from `docs/tasks/STATUS.md` with a relative path such as
`M1/M1-T01-vault-schema.md`. In a task file, use `../STATUS.md` for the ledger and
`../../PRODUCT.md` for the product requirements. Check these links before dispatch.
Task IDs, branch names and the review paths in section 4 stay the same.

A good task:

- fits in one pull request of reviewable size (aim for under about 600 changed lines excluding
  generated files and fixtures);
- cites requirement IDs from `PRODUCT.md`;
- lists acceptance criteria that can be checked by a test or a command;
- names the files or packages it may touch, and any it must not;
- says whether it is security-sensitive (see `SECURITY.md` section 4).

Split anything larger. Database migrations within a milestone are assigned to one task at a time to
avoid conflicting migration files.

## 4. Task lifecycle

```
todo -> in_progress -> in_review -> done
                         |   ^
                         v   |
                   changes_requested
```

1. **Dispatch.** The orchestrator sets the task to `in_progress` in `STATUS.md` and spawns an
   executor with: the task file path, the base branch, and the reminder to follow `AGENTS.md`.
2. **Execute.** The executor implements, tests, commits, and returns its report.
3. **Review.** The orchestrator sets `in_review` and spawns a new reviewer with: the task file path,
   the branch name and the base branch.
4. **Decide.**
   - `APPROVE`: the orchestrator verifies that checks are green, merges, sets `done`.
   - `REQUEST_CHANGES`: the orchestrator sets `changes_requested` and spawns an executor (a new one,
     given the task file and the review) to address the findings, then a new reviewer.
5. **Limit.** After two fix rounds without approval, the orchestrator reads the diff itself and
   either merges with a recorded rationale, rewrites the task, or parks it with a question for the
   owner. It records the decision in the task file.

Reviews are stored in `docs/reviews/tasks/M<n>-T<nn>.md` (one file, appended per round).

## 5. Report formats

Executor report (returned to the orchestrator, also pasted into the pull request):

```
TASK: M<n>-T<nn> <title>
BRANCH: task/...
STATUS: complete | blocked
SUMMARY: <three sentences at most>
REQUIREMENTS: <IDs addressed>
CHECKS: lint <pass|fail>, typecheck <pass|fail>, test <pass|fail>, test:db <pass|fail|n/a>, test:e2e <pass|fail|n/a>
FILES: <count> changed; notable: <paths>
ASSUMPTIONS: <any reading of the task that was not explicit>
FOLLOW-UPS: <work discovered but out of scope>
```

Reviewer report:

```
TASK: M<n>-T<nn> <title>
VERDICT: APPROVE | REQUEST_CHANGES
CHECKS RUN: <commands and results>
BLOCKING: <numbered findings: file:line, what is wrong, why it matters, what would fix it>
NON-BLOCKING: <numbered suggestions>
SECURITY: <checklist result if the task is security-sensitive, else n/a>
REQUIREMENTS: <each cited ID: met | partly | not met>
```

A finding is blocking when it is a correctness bug, a failed acceptance criterion, a violation of
`AGENTS.md` section 2, a security checklist failure, a missing test for new behaviour, or a failing
check. Style preferences are never blocking.

## 6. Milestone review (orchestrator)

When every task of a milestone is `done`:

1. Run the full check suite from a clean checkout, including `pnpm test:evals` from M3 onward.
2. Run the milestone's exit test from `ROADMAP.md` and record the evidence.
3. Read, personally, every diff marked security-sensitive in the milestone, plus the migrations and
   any change to `packages/equity` arithmetic or `packages/agent` tool permissions.
4. Check for drift from `ARCHITECTURE.md` and `DESIGN.md`. Either fix the code through new tasks or
   update the document with a decision record.
5. Write `docs/reviews/M<n>.md` from `docs/reviews/TEMPLATE.md`: what was built, exit-test evidence,
   security notes, known gaps, follow-up tasks, cost and time if known.
6. If the milestone is marked owner review, open a pull request to `main` and follow the autonomy
   setting in `STATUS.md`.

## 7. Parallelism

- Run independent tasks in parallel, up to four executors at once.
- Never run two tasks in parallel that touch the same migration sequence, the same package's public
  API, or the same UI shell files.
- Reviewers can run in parallel with unrelated executors.

## 8. Branching

- `main` is always green and deployable.
- One long-lived branch per milestone (`milestone/M<n>`); task branches start from it and merge back
  into it. The milestone branch merges to `main` after the milestone review.
- Squash-merge task branches with the task id in the commit subject.

## 9. Autonomy and stopping

`docs/tasks/STATUS.md` has an `autonomy` setting:

- `gated` (default): at each owner-review milestone, stop after opening the pull request and writing
  the review, and wait.
- `continuous`: continue to the next milestone on a new milestone branch stacked on the previous one,
  leaving the pull requests open for the owner.

Always stop and ask when: a non-negotiable in `AGENTS.md` section 2 would have to be broken; test
credentials are missing for a step that needs them; a destructive operation on a remote system would
be required; or spending on model evaluation would exceed the limit noted in `STATUS.md`.

## 10. Resuming a session

A new orchestrator session starts by reading `AGENTS.md`, then `docs/tasks/STATUS.md`, then the task
files that are not `done`, then the latest milestone review. `STATUS.md` must always be accurate
enough for that to work: update it at every state change, not at the end.
