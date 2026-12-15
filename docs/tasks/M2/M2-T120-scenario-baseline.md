# M2-T120 Derive the simulator opening balances from an approved cap table

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T120-scenario-baseline |
| Base | milestone/M2 |
| Depends on | T14, T20, T93, T100 |
| Requirements | EQ-9, EQ-12, EQ-13, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Prepare one verified whole-share scenario opening from the complete dated OCF cap table. Keep available reserve, grant balances, unpriced contracts and outstanding shares distinct.

## Scope

Internal packages/equity scenario baseline module, focused tests and docs/scenario-baseline.md only. Use T20 and T93 without modifying existing calculators, public package APIs, other modules or fixtures. No I/O, authority, persistence or UI.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Take complete approved OCF records and explicit as-of and pool choices. Recompute T20. Reconcile the fully diluted holder and class axes exactly using a single reporting unit. Derive T93 opening balances, the available pool, confirmed plan grant basis for T100 and separate eligible outstanding stock for waterfall decisions. Keep unpriced contracts identifiable without counting assumed shares. Never substitute a subtotal, double count settled awards or conflate diluted and outstanding balances. Reject ambiguous, unsupported, incomplete and fractional whole-share inputs explicitly. Handle zero pool, ID collisions and explicit new pool classes safely.
- [ ] Use the real Lumen fixture and verified arithmetic to prove the 10,000,000 opening, 9,250,000 outstanding, 300,000 options and 450,000 available. Test historical cutoffs, incomplete and incompatible units, duplicate or ambiguous pools, repeated runs, exact large amounts, stable ordering and immutable inputs. Exercise the T93 handoff. Document how T40 binds the confirmed opening and what it rejects.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T40 combines several independent calculators. Isolate reconciliation of the approved OCF baseline from hypothetical financing and input validation.

- in_progress — Assigned the internal T20 to T93 baseline and Lumen reconciliation. Keep all package exports unchanged.

- in_review — PR #195 at 4405b4b. Hosted run 49500817578 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49500817578 passed. Mergeability rechecked with no file overlap. Lumen reconciles 10,000,000 diluted shares on both axes, with USD 200,000 and USD 800,000 SAFEs separate.

- done — PR #195 squash-merged at 83e9192. Mergeability rechecked with no file overlap. Lumen reconciles 10,000,000 diluted shares on both axes, with USD 200,000 and USD 800,000 SAFEs separate.
