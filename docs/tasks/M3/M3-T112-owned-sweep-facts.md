# M3-T112 Read complete sweep pages through the private invocation guard

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T112-owned-sweep-facts |
| Base | milestone/M3 |
| Depends on | T57, T78, T99, T102 |
| Requirements | AG-3, AG-4, AG-9, ROLE-4 |
| Security-sensitive | yes |

## Goal

Provide a T57 reader for both sweeps with a verified enrollment, complete pinned pages and narrowly scoped review receipts.

## Scope

Private worker sweep pagination and T78 invocation transport for the two T57 operations only, tests and docs/sweep-reader.md. No decryption, graph dispatch, changes to database grants or generic RPC access.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind calls to the exact active T78 sweep ownership as in T102. Inject lease and fence privately. Parse strict T57 responses, reconcile company, run, attempt, enrollment and microsecond grant and derive T02 scheduled authority. Check advancing pages, scope, targets, all bounds and a final revision recheck. Bind the first T99 budget projection to the authoritative enrollment returned by T57 on this invocation. Expose only the verified snapshot and pinned T57 review reads with current authority, timeouts and cancellation. Keep the existing commit-only gateway requirement for audits.
- [ ] Use isolated worker tests for both scopes, permitted empty target sets, exact grant substitution, changed enrollment or page, truncation, malformed results, oversized responses, cross-tenant or cross-owner requests, cancellation, rollback and expiry. Preserve exact ledger data and do not pass transport fields to graph or model.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Serialize the T57 transport after T99 changes the T78 guard. T37 consumes its confirmed enrollment and fact projection.

- todo — Verify live binding, exact T57 revision and commit-only gateway behavior on review receipts. Preserve the redacted eligibility data for T113.

- todo — Keep the T99 projection private to verified worker adapters. Verify the exact job and invocation before pinning any enrollment fields and reject substitutions on first use.

- in_progress — Extend the T99 first-page verification to complete pinned T57 facts and bounded review receipts under T78. Verify commit-only audit behavior.

- in_review — PR #337 at 8d7d2fd. Hosted run 51651346309 passed. Independent review assigned. Check pinned T57 pages, authenticated review receipts, exact grants, T99 enrollment and commit-only gateway probes.

- changes_requested — Round 1 on PR #337. Large T57 pages, impossible targeted selections and exact ledger integer spelling need fixes.

- changes_requested — Fix 1 assigned at 8d7d2fd. Reduce pages on verified size errors, validate possible targets and match exact OCF integer decoding without weakening T56. Test each boundary.

- in_review — PR #337 at cdde329. Hosted run 51655052539 passed. Independent review assigned. Round 2 verifies pinned page retries, target eligibility and exact integer semantics for OCF and billing.

- in_review — APPROVE. Hosted run 51655052539 passed. Round 2 approved. Verified pinned smaller pages, eligible targets, exact OCF integer handling and independently committed audits under rollback preferences.

- done — PR #337 squash-merged at 687acc9. Round 2 approved. Verified pinned smaller pages, eligible targets, exact OCF integer handling and independently committed audits under rollback preferences.
