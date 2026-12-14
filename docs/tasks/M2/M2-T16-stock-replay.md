# M2-T16 Replay stock issues and changes in ownership

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T16-stock-replay |
| Base | milestone/M2 |
| Depends on | T02, T15, T62 |
| Requirements | EQ-3, EQ-4, EQ-9, EQ-11, EQ-17 |
| Security-sensitive | yes |

## Goal

Build the as-of ownership replay for common, preferred and restricted stock.

## Scope

packages/equity internal stock replay and test/golden files plus docs/stock-replay.md. No package public API, grants or UI changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Handle dated issuance, transfers, cancellations, repurchases and stock conversion. Respect OCF remaining balances, resulting security chains and class adjustments. Do not double-count resulting issuances or allow overspend, reuse of retired positions or unexplained share creation. Keep source IDs and restrictions, and give fixed errors for unsupported cases.
- [ ] Hand-derive cases across same-day events and cutoff boundaries, partial changes, class conversion, cancellation and amounts beyond the safe integer limit. Check deterministic conservation by holder and class and input immutability.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T02, T15.

- todo — Use dated class terms from T62. T16 owns stock quantities and checks split and conversion outputs against those terms.

- in_progress — Executor assigned as-of stock replay. Account for all resulting shares, historical class changes and partial balances using T15 and T62.

- in_review — PR #134 at a6973f8. Fresh independent review assigned.

- changes_requested — Round 1 verified all five golden totals. Same-day acceptance can fail solely because of ID ordering.

- changes_requested — Fix 1 assigned. Make same-day acceptance independent of ID order, keep later-day denials and prevent any reuse of consumed shares.

- in_review — PR #134 at 9d72d49. Same-day acceptance is now independent of ID ordering. Independent second review assigned.

- in_review — APPROVE. Hosted run 49317368209 passed. Five golden cutoffs, 64 synthetic histories, rounding and work limits verified independently.

- done — PR #134 squash-merged. Stock replay approved in round 2. Both same-day acceptance orders pass. T17 reconciles linked instruments.
