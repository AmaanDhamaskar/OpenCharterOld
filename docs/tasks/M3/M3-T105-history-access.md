# M3-T105 Verify interactive history access and record sensitive reads

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T105-history-access |
| Base | milestone/M3 |
| Depends on | T59, T77, T100, T101, T57, T107, T114 |
| Requirements | AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Allow an initiating user to locate their own runs and a trusted worker to confirm the exact immutable binding for a history read.

## Scope

Migration 05200, rollback tests, a dedicated disposable integration probe alongside the scripts/auth-browser-* tests with minimal registration in scripts/test-browser-auth.mjs and docs/agent-history-access.md. Reuse T07 and T08 authority and existing audit infrastructure where possible. No change to invocation, execution, append, resume or tool privileges.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Under the exact current user and original membership grant, expose a bounded paginated list of minimal interactive run references for the authorized workspace. Limit selection to the initiator. Recheck authority on detail access, including terminal runs. Let only the trusted worker verify the original request and provenance needed to authenticate T93 history. Keep session IDs, private binding details, journal data and inaccessible references off the user-facing wire. Verify the corresponding audit record in a separate request before releasing sensitive history.
- [ ] Test every role, a different admin, cross-company isolation, stale and restored grants, expired sessions, wrong task or run, paging, lost replies and rollback. Ensure no grants on private tables, RLS and tested policies for any new storage and no new terminal-run dispatch path. Document how T106 checks approval and source eligibility, including edits.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T07 lookup requires a known run and omits request identity. T77 invocation access ends on settlement. Provide separate read-only discovery and verified provenance for T50 after T57.

- todo — Also depends on M3-T107. Run migration 05150 before 05200.

- todo — Also depends on M3-T114. Run migration 05160 before 05200.

- in_progress — Migration 05200 only. Verify the original grant and initiator, minimal list and exact private history binding. Require a separately verified audit before release.

- in_review — PR #353 at 6e61a00. Hosted run 51702222569 passed. Independent review assigned. Round 1 checks initiator-only pagination, immutable binding, live grant, same-transaction exclusion and private audit receipts.

- changes_requested — Round 1 on PR #353. Verify committed audit recovery through the actual RPC and isolation when the same grant regains access at a later version.

- changes_requested — Fix 1 assigned at 6e61a00. Add independent-transaction coverage on the disposable database, same-ID grant restoration checks and precise T100 and T114 guidance.

- in_review — PR #353 at ae85b91. Hosted run 51705957510 passed. Independent review assigned. Round 2 checks separate audit transactions and restored grant denial.

- in_review — APPROVE. Hosted run 51705957510 passed. Round 2 approved. History access requires the original grant, a live session and a separately confirmed audit for release.

- done — PR #353 squash-merged at b164e1d. Round 2 approved. History access requires the original grant, a live session and a separately confirmed audit for release.
