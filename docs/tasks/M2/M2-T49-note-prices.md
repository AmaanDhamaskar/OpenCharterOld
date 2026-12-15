# M2-T49 Preserve exact financing prices in note conversions

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T49-note-prices |
| Base | milestone/M2 |
| Depends on | T07, T09 |
| Requirements | EQ-12, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Compose a T07 round price with a T09 note without passing a repeating ratio through a rounded decimal string.

## Scope

Internal note conversion module, note tests, separate integration golden fixtures and docs/note-conversion.md only. Keep the existing exact decimal calling convention available. Do not change public package exports or unrelated formulas.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Support a trusted ExactValue round price in an explicitly identified single currency alongside T09’s string input. Validate type, sign and currency even when another price wins. Keep direct user input restricted to exact checked decimal fields. State that the simulation layer resolves capitalization before composing this operation.
- [ ] Prove exact behavior using T07 prices with recurring decimal expansions. Include a boundary where early price rounding would change the number of shares, discount and cap comparisons, signed residuals, nonpositive and malformed ratios, mismatched currencies and all existing T09 golden cases.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T07, T09.

- in_progress — Executor assigned the exact T07 to T09 price path. Keep the string API and require explicit currency and trusted exact values. No changes to priced rounds or public exports.

- in_review — PR #113 at d8749e9. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49273432950 passed. Three independently verified round-to-note cases. Component bounds, currency and decimal grammar checks passed.

- done — PR #113 squash-merged. T07 prices remain exact through T09 conversions. Direct amounts still require decimal strings.
