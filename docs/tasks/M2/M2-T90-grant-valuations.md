# M2-T90 Check option grants against dated class valuations

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T90-grant-valuations |
| Base | milestone/M2 |
| Depends on | T15, T17, T62, T79 |
| Requirements | EQ-1, EQ-3, EQ-7, EQ-8 |
| Security-sensitive | yes |

## Goal

Identify original option grants without an applicable 409A valuation in the preceding twelve months for T21.

## Scope

Internal packages/equity grant valuation checks, tests, goldens and docs/grant-valuations.md only. Use T17 and the validated T15 snapshot. No barrel, package exports, changes to other modules, legal advice or rule pack work.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Match original grants including both OCF aliases to the right class at the grant date. Check valuation type, effective date, board approval evidence and class visibility. Preserve unknown or ambiguous information explicitly. Separate missing, stale, unconfirmed and current evidence. No inferred class or authorization. Return source IDs, date and deterministic reason suitable for T21. Never treat successor balances as new grants. Bound aggregate work.
- [ ] Verify exact calendar anniversaries, leap dates, stale or future valuations and approvals, multiple candidates, wrong and invisible classes, unknown class, non-options, expired and cancelled grants, replacements and deterministic ordering. Document the date policy and the difference from M6 material event review.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T15, T17, T62, T79.

- in_progress — Executor assigned internal valuation checks for both option grant aliases. Preserve unknown classes and check approval and effective dates separately.

- in_progress — PR #164 at e27eefc. Hosted verification running on grant-date, approval and class visibility checks.

- in_review — PR #164 at e27eefc. Hosted run 49458758374 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49458758374 passed. Verified 298,039 calendar dates and 50,000 valuation selections independently. T21 consumes the original grant findings.

- done — PR #164 squash-merged at 279474b. Verified 298,039 calendar dates and 50,000 valuation selections independently. T21 consumes the original grant findings.
