# M3-T114 Verify the initiating user’s exact pending proposal

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T114-proposal-confirmation |
| Base | milestone/M3 |
| Depends on | T13, T14, T76, T77, T91, T100, T107, T116 |
| Requirements | AG-5, AG-6, AG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Give the broker an independent, read-only confirmation before it releases a pending action to an authorized proposer.

## Scope

Migration 05160, isolated database tests and docs/agent-actions.md. No table grants, new review rights, service access from the web, action changes or execution.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the verified user and exact live original company, actor, session, grant, Compliance closure run, request ID and action ID. Return only a matching, committed, unexpired, undecided root proposal for the original request on a running run. Recheck the obligation revision and eligibility of the exact evidence pair. Supply enough fields to compare all T39 proposal data and preserve timestamp precision. Do not expose other actions, reviewer details, session IDs or private bindings.
- [ ] Test authorized admins, members and finance proposers and denial for other roles, another admin, another session, different tenants, changed or restored grants, substituted request, run or action, a rolled-back proposal, expired, decided and edited proposals, invalid evidence and stale obligations. Verify no writes or grants beyond this authenticated read and keep admin inbox checks unchanged.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T13 permits non-admin proposers. T76 and T100 require an admin. T79 requires the broker to confirm the pending receipt without creating a review or submitting a second proposal.

- todo — Also depends on M3-T116. Run migration 05155 before 05160. T114 confirms an existing proposal separately.

- in_progress — Implement migration 05160 for the original proposer to verify a committed pending proposal. Preserve admin decision and worker execution boundaries.

- in_review — PR #336 at a77631e. Hosted run 51647424067 passed. Independent review assigned. Check proposer-only confirmation, active run, root request, pending status, exact versions and timestamp precision.

- changes_requested — Round 1 on PR #336. Check session and proposal expiry after any read delay. Role fixtures currently also mismatch the actor.

- changes_requested — Fix 1 assigned at a77631e. Recheck authority and expiry before releasing the receipt. Exercise both deadlines during a delayed read and disallowed roles with otherwise exact bindings.

- in_review — PR #336 at 42a1326. Hosted run 51651130696 passed. Independent review assigned. Round 2 verifies post-read grant, session and expiry checks, rollback-only delay probes and exact unauthorized role bindings.

- in_review — APPROVE. Hosted run 51651130696 passed. Round 2 approved. Migration 05160 supports original proposer confirmation with full timestamp precision. Verified expiry during reads and independently matched role denials.

- done — PR #336 squash-merged at 49c9e70. Round 2 approved. Migration 05160 supports original proposer confirmation with full timestamp precision. Verified expiry during reads and independently matched role denials.
