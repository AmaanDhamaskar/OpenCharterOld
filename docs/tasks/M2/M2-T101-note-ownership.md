# M2-T101 Apply confirmed note conversions to scenario ownership

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T101-note-ownership |
| Base | milestone/M2 |
| Depends on | T07, T09, T49, T93, T97 |
| Requirements | EQ-12, EQ-13, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Keep note conversions separate from cash issuance so T40 can trace holder and class changes without counting the principal or new shares twice.

## Scope

An internal packages/equity note ownership module, focused tests, new goldens and docs/note-ownership.md. Use T49 and T93 without changing other calculators, T100 or public exports. No I/O, UI, model calls, storage or ledger writes.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Apply a bounded list of confirmed notes to a T93 ownership snapshot using the trusted financing price and explicit currency, conversion date, cap basis where applicable, per-note terms and destination holder and class. Accept only a basis where the financing quote was established independently of these conversions. Do not infer dates or terms. Validate unique note identities and guard mixed dates, mixed currencies, incorrect price sources, pool collisions and unsupported interactions.
- [ ] Preserve T49 exact prices, accrued and unconverted interest, price selection, per-note share and money residuals and resulting whole-share deltas. Reconcile closing holder and class totals with T93. Keep prices traceable for T97 and report incompatible mixed class prices rather than averaging them. Distinguish the trusted financing inputs from externally supplied terms.
- [ ] Check hand-derived multiple-note and recurring-price cases from T07, residuals, shared holders and classes, cap and discount choices, impossible terms, deterministic ordering, work bounds and input immutability. No duplication of cash issuance, pool or principal.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate T49 per-note conversion from the ownership and exit calculations in T40.

- in_progress — Assigned note ownership reconciliation on a confirmed independent financing price. Keep the calculator internal.

- in_review — PR #175 at 2c46a72. Hosted run 49474280555 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49474280555 passed. Verified 19 and 6 note shares in two scenarios, separate cash issuance, and exact recurring prices through the waterfall.

- done — PR #175 squash-merged at 0dc39eb. Verified 19 and 6 note shares in two scenarios, separate cash issuance, and exact recurring prices through the waterfall.
