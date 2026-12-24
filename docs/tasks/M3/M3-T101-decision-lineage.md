# M3-T101 Verify replacement ancestry and remaining decision work under a lease

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T101-decision-lineage |
| Base | milestone/M3 |
| Depends on | T55, T68, T77, T100 |
| Requirements | AG-5, AG-6, AG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Keep an edited action separate from the original pause and prevent premature run completion when job claims arrive out of order.

## Scope

Migration 04910, isolated rollback tests and docs/decision-lineage.md. Narrow worker-only read for the current decision job. Preserve T68 execution, T77 terminal denials, T55 history permissions and all human decision operations.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind the current claimed action and decision to the exact original proposal through the immutable edit links under live T55 invocation and T68 authority. Return the original run actor, grant version, request and only the necessary authorized action identities and coordinates for T92 to distinguish the original from an independently reviewed replacement and verify its effect receipt. Check tenant, grants, job and evidence. Never accept an arbitrary parent or authorize execution through this read.
- [ ] Indicate when another pending decision or unresolved continuation on this run still needs history. A worker must be able to release an intermediate invocation and settle that job without ending the run. Cover both claim orders, repeated edits, undecided and expired replacements, rejection, execution, cross-company, every unauthorized role, substituted identity, lost lease or fence, terminal runs and revoked access. Keep session and credential data private.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T68 resolves a single decision. T77 denies new invocations on succeeded runs. T92 needs exact ancestry and remaining work before selecting terminal status.

- todo — T30 claims do not include the original actor or grant. Supply the current verified binding to T92 without a bearer.

- in_progress — Migration 04910. Derive the original action and verified actor and grant from the current decision job. Preserve T68 and T77. Handle successive edits, out-of-order work and pending replacements in T92.

- in_review — PR #322 at 3cf24ef. Hosted run 51603664748 passed. Independent review assigned. Verify root and replacement authority with exact leased decisions and both claim orders.

- in_review — APPROVE. Hosted run 51603664748 passed. Round 1 approved. Verified proposal ancestry and remaining work under the exact lease. T107 and T108 cover atomic completion and documentation.

- done — PR #322 squash-merged at 67a31e7. Round 1 approved. Verified proposal ancestry and remaining work under the exact lease. T107 and T108 cover atomic completion and documentation.
