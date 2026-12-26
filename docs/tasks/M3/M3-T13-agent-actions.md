# M3-T13 Protect immutable obligation closure proposals

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T13-agent-actions |
| Base | milestone/M3 |
| Depends on | T07 |
| Requirements | AG-5, AG-6, AG-9, REC-7, REC-10 |
| Security-sensitive | yes |

## Goal

Model the first agent effect as a proposal to complete an existing manual Compliance obligation with one exact evidence version.

## Scope

Migration 04300, database tests and docs/agent-actions.md. Add agent_actions and its guarded proposal path. No decision or effect execution.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Only an explicitly bound compliance_close run may propose. Require one verified user-selected evidence version. A list of model suggestions cannot substitute for that selection.
- [ ] Bind company, run, verified proposing actor and exact current grant, revision of an open obligation, nonprivileged Compliance evidence document and version, timestamps, expiry and immutable action ID. Derive effect and resource bindings from authorized selections. No arbitrary JSON commands, caller-supplied decision or future timestamp. Expose narrow idempotent proposal routines. Ensure only interactive eligible runs can propose.
- [ ] Test all roles and operations with RLS, invalid or cross-company evidence, stale grants or revisions, non-Compliance and privileged documents, expiry, duplicate and conflicting requests, fabricated run status and direct mutation. A proposal alone has no effect on the obligation.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Use an existing reversible test fixture for a real approval-gated effect.

- todo — Only an explicitly bound compliance_close run may propose. Require one verified user-selected evidence version. A list of model suggestions cannot substitute for that selection.

- in_progress — Exclusive migration 04300. Bind immutable actions to trusted selection, live compliance_close authority and an exact open obligation and evidence version. No decision or effect.

- in_review — PR #271 at c5847f3. Hosted run 49695352700 passed. Independent review assigned. Check selection provenance, tenant-scoped evidence and obligation bindings, immutable history, RLS and expiry.

- in_review — APPROVE. Hosted run 49695352700 passed. Round 1 approved. The service-only proposal binds a deliberate selection to the exact revision and evidence version with a 24-hour expiry and no execution.

- done — PR #271 squash-merged at 17e1fff. Round 1 approved. The service-only proposal binds a deliberate selection to the exact revision and evidence version with a 24-hour expiry and no execution.
