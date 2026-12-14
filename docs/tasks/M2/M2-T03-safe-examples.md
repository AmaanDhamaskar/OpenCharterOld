# M2-T03 Independently derive published SAFE conversion golden cases

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T03-safe-examples |
| Base | milestone/M2 |
| Depends on | none |
| Requirements | EQ-12, EQ-13, EQ-17 |
| Security-sensitive | yes |

## Goal

Create hand-verified fixtures for published worked examples, independent of implementation code. Select one post-money conversion as the simulator exit case.

## Scope

Only packages/equity/test/golden/safe-published*.json, adjacent fixture checks, and docs/equity-safe-examples.md. No package API, engine functions, runtime, schema or dependency changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Locate and verify primary published worked examples of post-money SAFE conversion, preferably the official YC user guide. Cite source URL, edition and page or named section for each. Record brief original derivations and independent checks. Use only synthetic labels and mathematical facts. Do not copy agreements, legal text or real investor information. Do not present legal advice.
- [ ] Include at least two distinct complete cases with exact input strings, documented capitalization and conversion-price assumptions, financing inputs, expected prices, whole shares, before and after ownership per participant and class, and explicit handling of residuals. Distinguish published numbers from independently derived values and rounding. Mark a reproducible UI case.
- [ ] Include a small executable integrity check on these data fixtures. No implementation-derived snapshots. Use sequential arithmetic only in this package. No live models or network in tests.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Ready for assignment.

- in_progress — Executor assigned independent primary-source derivations with fictional labels. Do not depend on engine implementation.

- in_review — PR #99 at c9b054a. Fresh independent review assigned.

- changes_requested — PR #99 round 1 requests the correct Series Seed pages and checks for pro rata recipient and conversion basis. Numerical results verified independently.

- changes_requested — Fix 1 assigned on PR #99. Correct Series Seed citation and enforce recipient and basis in fixture checks.

- in_review — PR #99 at 2861c76. Fix 1 corrects the Series Seed citation and checks the recipient and conversion basis. Independent second review assigned.

- in_review — APPROVE. Hosted run 49260611898 passed. Both worked examples reproduced, citations verified and both negative mutations rejected.

- done — PR #99 squash-merged. Series A simulator exit fixture and Series Seed comparison verified. Published rounded values documented separately.
