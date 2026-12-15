# M2-T86 Track historical stock authorization exceptions

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T86-authorization-history |
| Base | milestone/M2 |
| Depends on | T16, T62 |
| Requirements | EQ-4, EQ-8, EQ-9, EQ-17 |
| Security-sensitive | yes |

## Goal

Let T21 report issuer and class limit breaches at civil cutoffs, including earlier breaches cured by later changes.

## Scope

Internal packages/equity authorization history and tests, docs/authorization-history.md. May extend the internal T16 stock-replay.ts result with a bounded quantity history using the same replay. Preserve its existing fields. No public exports, policy, UI or changes to T62.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use dated authorization from T62 and exact shares from T16. Reconcile the end of each relevant day through the requested cutoff. Account for split, conversion, retirement, reissuance, transfer and authorization-only changes. Avoid spurious excursions from same-day intermediate positions. Identify the first offending date and supporting IDs, quantities, excess and later resolution. Keep unknown, not applicable, unlimited and exact zero distinct.
- [ ] Exercise issuer versus class limits, multi-class changes, before and after amendments, overages cured or still active, large counts, same-day events and a bounded worst case. Reconcile the final counts against stock replay. Avoid full ledger replay per date or class.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T16, T62.

- in_progress — Executor assigned issuer and class overage history. Reuse T16 replay with current contracts preserved, evaluate each relevant date's closing balance, and avoid a full scan per day.

- in_review — PR #158 at 42f4274. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49362471180 passed. Independent reconciliation of historical and current balances, same-day changes and exact half-share excess beyond safe integers passed.

- done — PR #158 squash-merged. Closing authorization histories approved. T21 uses current and resolved exceptions separately.
