# M2-T34 Enter security lifecycle, plan and vesting changes

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T34-native-changes |
| Base | milestone/M2 |
| Depends on | T33, T121, T129, T132, T138, T141 |
| Requirements | EQ-2, EQ-4, EQ-5, EQ-6, EQ-7, EQ-8 |
| Security-sensitive | yes |

## Goal

Propose changes to active securities and plans with exact source and resulting OCF references.

## Scope

Equity lifecycle input and proposal builders, transaction tests and docs/equity-transactions.md only.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Support exercise, transfer, cancellation, repurchase, conversion, vesting start and acceleration and plan reserve adjustments. Derive exact resulting securities through packages/equity. Avoid duplicated ownership, unsupported partial transactions or assumed contractual terms. Show linked evidence and route through the same review process.
- [ ] Include valid examples for each event family, stale and oversubscribed proposals, same-date operations, authorization failures and browser checks of approval and rejection. No direct ledger changes.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T33.

- todo — Use T121 for native lifecycle construction and replay. T34 owns forms, authority, evidence, submission and the browser approval and rejection tests.

- todo — Use T121 for lifecycle events and T129 for fixed conversion continuity. Surface unsupported partial transfers and retain exact T77 evidence and review.

- todo — Reuse T132 for exact evidence before T77 submission. Keep T121 and T129 event and conversion checks.

- todo — Use T138 and the T33 recovery flow for T121 lifecycle proposals with exact evidence.

- todo — Use T141 for stock results and balances, T121 for event validation, T132 for evidence and T138 for recovery. Exercise the mounted controls and approval flow.

- in_progress — Assigned /equity/changes using T121, T129 and T141. Follow T33 for T132 evidence availability and T138 recovery, including a separate draft after an inconclusive submission. Verify live T77 and T29 approval and denial.

- in_review — PR #240 at 4178fc5. Hosted run 49611050072 passed. Round 1 assigned to verify all eight event families, exact stock and evidence versions, and administrator approval and rejection.

- changes_requested — Review 1 found an ambiguous evidence override when separate advanced issuance IDs differ by an embedded line break.

- changes_requested — Fix 1 assigned on PR #240 at 4178fc5. Use lossless identity selection, bind the selected issuance to the verified successor list and test both nearly identical IDs through the browser.

- in_review — PR #240 at 0a4d119. Hosted run 49616655525 passed. Round 2 assigned. Verify lossless issuer object selection and precise version links when IDs differ by embedded line breaks.

- in_review — APPROVE. Hosted run 49616655525 passed. Round 2 approved. Verified all eight lifecycle families, distinct issuance IDs and evidence versions, exact retained stock, stale denial and administrator posting.

- done — PR #240 squash-merged at b3aee89. Round 2 approved. Verified all eight lifecycle families, distinct issuance IDs and evidence versions, exact retained stock, stale denial and administrator posting.
