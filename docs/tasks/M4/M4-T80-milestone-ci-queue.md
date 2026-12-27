# M4-T80 Coalesce waiting milestone checks without interrupting active jobs

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T80-milestone-ci-queue |
| Base | milestone/M4 |
| Depends on | T63, T72 |
| Requirements | SIG-2, SIG-7 |
| Security-sensitive | yes |

## Goal

Reduce redundant simultaneous pulls of the PostgreSQL race image during bursts of milestone ledger commits. The independent T72 run exhausted six retries in workspace job 161027156352.

## Scope

Only .github/workflows/verify.yml concurrency configuration, focused .github/ci/ checks and README.md. Preserve all verification gates, events, images, job names, timeouts, permissions and runner classes. No credentials, cache, external service or production changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the documented GitHub Actions concurrency mechanism to group verify push runs only by the same milestone branch. Keep an active run running and allow only the latest waiting push in its group. Keep pull requests, independent reruns, main pushes, other workflows and other milestones separate. Account for case-insensitive keys and untrusted PR inputs. Do not cancel an executing job, skip a required check on any PR or filter out documentation changes.
- [ ] Test the actual configuration with examples for consecutive milestone pushes, independent milestones, main, repeated PR runs and hostile branch names. Verify the live PR suite and document upstream queue semantics, including that ordering is not guaranteed. Require a fresh successful exact-head verification at every milestone review, rerunning when necessary.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Limit duplicated registry requests while preserving every task PR and the milestone exit checks.

- in_progress — Group queued verify pushes for each milestone to reduce repeated registry traffic. Keep all PR and main checks independent and let running jobs finish.

- in_review — PR #461 at 680f117. Hosted run 52082878910 passed. Independent review assigned. Verify that only same-milestone first-attempt pushes share a waiting slot and that every PR and main run stays independent.

- in_review — APPROVE. Hosted run 52082878910 passed. Round 1 approved. Active checks finish and queued milestone pushes share one slot. Require a fresh successful review run at the final head.

- done — PR #461 squash-merged at 763336f. Round 1 approved. Active checks finish and queued milestone pushes share one slot. Require a fresh successful review run at the final head.
