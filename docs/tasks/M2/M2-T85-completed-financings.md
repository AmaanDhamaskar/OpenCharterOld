# M2-T85 Describe recorded financings from dated issuance evidence

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T85-completed-financings |
| Base | milestone/M2 |
| Depends on | T15, T16, T17, T63 |
| Requirements | EQ-1, EQ-3, EQ-4, EQ-9, EQ-11, EQ-17 |
| Security-sensitive | yes |

## Goal

Give T20 and T35 an exact historical view of completed financing events independent of which securities remain outstanding.

## Scope

Internal packages/equity financing history module, tests, golden cases and docs/completed-financings.md. Consume the checked T15 snapshot from T17. No public exports, scenarios, UI or closing workflow.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Join each effective FINANCING to its issuance object IDs, investors, instruments, dates, security IDs, quantities, explicit monetary amounts or unit prices and currencies. Retain source and parent transaction identity. Identify conversions and other linked results. Keep recorded amounts and any computed values distinct. Do not infer cash proceeds, total different currencies together or count a disposition as new funds.
- [ ] Check fictional Lumen bridge note, preferred conversion after repurchase, two SAFE investors and inclusive dates. Verify stock consideration, absent amounts, multiple currencies, repeated associations, huge quantities, ordering and bounded traversal with hand-checked results.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T15, T16, T17, T63.

- in_progress — Executor assigned completed financing rows from the T17 snapshot. Include conversions and investor identities, with recorded amounts separated from derived values. No estimated cash proceeds.

- in_review — PR #153 at 413b7d0. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49356623179 passed. Independent replay of the bridge conversion, two SAFEs, EUR 1,125,899,906,842,624.1250 stock value and lineage checks passed.

- done — PR #153 squash-merged. T20 can include dated financing evidence with recorded and computed amounts kept separate.
