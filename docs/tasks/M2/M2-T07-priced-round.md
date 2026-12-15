# M2-T07 Price a round and allocate new shares exactly

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T07-priced-round |
| Base | milestone/M2 |
| Depends on | T02 |
| Requirements | EQ-12, EQ-13, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Calculate the priced issuance and pro rata allocation components of a simulation with explicit assumptions.

## Scope

packages/equity internal priced-round module and associated tests and golden JSON only. No barrel, manifest or public package API changes. Document the assumptions in docs/priced-round.md.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T02 for pre- or post-money valuation, financing price, exact investor checks, pro rata participation and whole-share allocation. Distinguish inclusion in a fixed round from extra participation. Return class and holder deltas and unspent residuals and make the rounding convention explicit. Validate terms and bound input sizes.
- [ ] Include hand-verified golden examples for both valuation modes, pro rata fraction and remaining allocation, inexact fills, impossible rounds and very large balances. Assert conservation and deterministic order under ties. Do not write storage or call a model.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T02.

- in_progress — Executor assigned the internal round pricing and allocation module. Reconcile lead, pro rata and residual fills with exact fractions including the published cases.

- in_review — PR #104 at 6e548da. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49262221526 passed. All three successful golden cases independently verified. Runtime limits and rejection paths passed.

- done — PR #104 squash-merged. Exact pricing, whole-share allocation, pro rata inclusion and extra participation. T50 connects SAFE conversions.
