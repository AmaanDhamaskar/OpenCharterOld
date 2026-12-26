# M3-T68 Queue and verify the exact decided action for worker continuation

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T68-decision-jobs |
| Base | milestone/M3 |
| Depends on | T14, T15, T30 |
| Requirements | AG-5, AG-6, AG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Persist the link between a committed human decision and a recoverable, restricted continuation without relying on a browser response.

## Scope

Migration 04650, database tests and docs/agent-decision-jobs.md. Use T30 and the existing immutable decisions and T15 effect path. No graph, poller or general user read path.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Ensure the database queues or durably discovers each exact committed decision for its original run. Handle missed responses, rejection, expiry, edits and separately reviewed replacements. Never apply the original approval to another action. Keep the job content free of credentials, instructions and document data.
- [ ] Give the worker a narrow way to resolve the exact approved or terminal decision under an active tenant, job, run and lease binding. Recheck authority and fencing at execution under locks and delegate only to T15 for effects. Preserve the exact receipt on retries and prevent another effect after an ambiguous response. Document the production calls and states for T26, T29 and T55.
- [ ] Test rollback, stale lease, wrong company, changed grant, denial of unapproved actions, linked replacement and duplicate delivery. Keep the independent T15 direct denial tests. Test RLS by role and operation for any new storage.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The user session may end before the worker resumes. A committed decision must be recoverable independently of the browser. Keep the effect behind the exact T15 approval.

- in_progress — Own migration 04650. Bind queued decisions and execution to the exact current lease and review, preserve T15 receipts and direct denials. Update affected isolated fixtures for the new producer.

- in_review — PR #288 at cfaa143. Hosted run 49717573289 passed. Independent review assigned. Round 1 checks decision linkage, revoked direct access to T15, lease expiry even during execution and durable retry under a fresh lease.

- changes_requested — Round 1 on PR #288. Backfill needs a real upgrade test for existing decisions and receipts.

- changes_requested — Fix 1 assigned at cfaa143. Add a rollback-only upgrade test to the disposable T16 action cases using scripts/db/agent_action_race_cases.sh and a separate test SQL helper. Run after committed execution and before approver revocation. Use actual migration files 04600 and 04650. Preserve T16 coverage. No edits to workflow, shared runner or docs/agent-races.md.

- in_review — PR #288 at bad7539. Hosted run 49720820727 passed. Independent review assigned. Round 2 checks upgrade coverage for five existing decisions, no duplicate effect, and preserved rollback and direct access tests.

- in_review — APPROVE. Hosted run 49720820727 passed. Round 2 approved. Migration 04650 requires the current job lease and exact decision. Five pre-upgrade decisions retained one job each and T15 receipt replay had no duplicate effect.

- done — PR #288 squash-merged at ca30d54. Round 2 approved. Migration 04650 requires the current job lease and exact decision. Five pre-upgrade decisions retained one job each and T15 receipt replay had no duplicate effect.
