# M2-T02 Create the equity package and exact arithmetic primitives

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T02-exact-arithmetic |
| Base | milestone/M2 |
| Depends on | none |
| Requirements | EQ-3, EQ-9, EQ-12, EQ-17 |
| Security-sensitive | yes |

## Goal

Build the reusable pure arithmetic library for shares, money, prices and ownership ratios.

## Scope

Create packages/equity/package.json, tsconfig, src arithmetic modules and their tests, README, workspace lockfile and docs/decisions/0015-equity-arithmetic.md only. No edits to schema files, golden fixtures, the app, migration scripts or formatter rules. Own the new package public API in this task.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use BigInt for integers and reduced ratios for exact decimal operations through division. Accept bounded decimal strings with documented grammar, preserve sign, reject invalid forms and unbounded work. Expose exact construction, comparison, addition, subtraction, multiplication, division and explicit rounding and formatting to a caller-specified scale. No implicit rounding, binary floats, clocks or I/O. Define handling for ties and negatives.
- [ ] Test invalid inputs, zero divisors, carry, precision, stated limits, conservation and values beyond Number.MAX_SAFE_INTEGER. Include deterministic property checks. Document the API, error and rounding behavior, version choices and SPDX manifest consistent with existing packages. Keep OCF and deal logic for dependent tasks.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Ready for assignment.

- in_progress — Executor assigned the new package manifest and exact arithmetic. Work independently of T01 reference files and T03 fixture data.

- in_review — PR #98 at 3f0773f. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49258047013 passed. Lint, types and unit suite passed. Independent Fraction reference verified 252 ratio pairs and 7,560 rounding cases.

- done — PR #98 squash-merged. Bounded exact equity arithmetic and explicit rounding. No runtime dependencies.
