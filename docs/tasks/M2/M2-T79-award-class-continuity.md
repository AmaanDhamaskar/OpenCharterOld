# M2-T79 Resolve effective classes on award successors

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T79-award-class-continuity |
| Base | milestone/M2 |
| Depends on | T15, T17 |
| Requirements | EQ-1, EQ-3, EQ-4, EQ-9, EQ-17 |
| Security-sensitive | yes |

## Goal

Handle both equivalent class representations when an award transfer or cancellation results in a new award under a sole-class plan.

## Scope

Only the T15 internal security and plan relationship checks, their tests and T17 integration tests, docs/ocf-references.md and docs/instrument-replay.md. No change to stock, warrants, principal, package exports or public validation settings.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Require consistent effective classes on compensation transfers and balances, including inherited plans across multiple links. Accept a successor omitting a previously explicit class only when the same class follows unambiguously from its plan. Retain the reverse equivalence from T17. Reject changes of class, plan and ambiguous substitutions. Keep source fields and ordering intact. Preserve the existing rules for other security types.
- [ ] Test both award aliases and legacy and current plan representations, chained successors, omitted and explicit plan and class, sole and multiple classes, wrong and missing plans, unrelated securities, permutations and same-day cutoffs. Reconcile exact transferred and residual shares via T17.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T15, T17.

- in_progress — Executor assigned T15 effective successor class checks and T17 integration tests. Keep code in internal security-relationships.ts or closely related plan helpers. Leave reference-index.ts to T18.

- in_review — PR #149 at f3ba7a2. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49343079574 passed. Independent 810-case comparison covered class and plan inheritance and exact movements beyond the safe integer range.

- done — PR #149 squash-merged. Both directions of sole-class substitution now preserve effective class and original terms.
