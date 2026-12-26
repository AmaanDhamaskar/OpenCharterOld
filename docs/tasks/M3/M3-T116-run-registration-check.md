# M3-T116 Confirm the original interactive request without creating a run

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T116-run-registration-check |
| Base | milestone/M3 |
| Depends on | T07, T77, T107 |
| Requirements | AG-1, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Let the private route check the exact original registration before dispatch without submitting a registration or changing the run registry.

## Scope

Migration 05155, isolated database tests and docs/agent-run-authority.md. No worker or web code, new storage, change to T07 registration or new execution permissions.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Provide a read-only authenticated RPC using T07 grant checks and the T77 original Auth session. Match company, actor, exact grant and version, workspace, task, request ID and run ID. Require an active interactive registration within the original 15-minute retry window and return a minimal receipt compatible with T07. No registration, invocation or journal writes, no private binding or session disclosure.
- [ ] Prove the registry remains unchanged for successful verification and denial, including a fresh unknown request ID paired with a valid run. Test exact and substituted values, live versus expired registrations and sessions, a second session of the same actor, revoked and restored grants, cross-tenant and unauthorized roles, missing provenance, failed or terminal runs, rollback and direct table denial.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T40 round 1 found that T07 create is unsuitable for worker verification. Preserve the existing time limit and check both IDs without writing.

- in_progress — Implement migration 05155 before T114. Verify original session, request and run together without any registration writes.

- in_review — PR #334 at 3269c4d. Hosted run 51639615929 passed. Independent review assigned. Verify original session, exact grant, run and request within 15 minutes with no registry, invocation or journal writes.

- in_review — APPROVE. Hosted run 51639615929 passed. Round 1 approved. Migration 05155 verifies both IDs under the initiating session and live grant. Registry, invocation and journal write guards passed.

- done — PR #334 squash-merged at 327b555. Round 1 approved. Migration 05155 verifies both IDs under the initiating session and live grant. Registry, invocation and journal write guards passed.
