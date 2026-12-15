# M2-T146 Distinguish exact OCF identifiers during administrator review

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T146-posting-identities |
| Base | milestone/M2 |
| Depends on | T29, T128 |
| Requirements | EQ-1, EQ-4, EQ-5, EQ-8, ROLE-3 |
| Security-sensitive | yes |

## Goal

Give the approving administrator an unambiguous way to match each exact transaction ID to its instrument and consent before deciding a posting.

## Scope

Only the Equity administrator posting review display, its focused browser and unit tests and docs/equity-posting-review.md. Reuse existing display helpers when suitable. Do not change approval, ledger, digest or authorization behavior. No lifecycle form edits.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Ensure distinct supported identifiers remain distinguishable in visible transaction order, object summaries, evidence associations, position changes and findings. Use reversible escaping that distinguishes literal escape text, interior whitespace, control characters and visually confusing Unicode. Keep the exact OCF records available. Preserve existing simple identifiers where practical.
- [ ] Use fictional browser coverage of administrator review for two or more valid objects with identifiers that would collapse to the same visible text. Check the correct version association for each, keyboard access and a human decision. Verify literal escape sequences and Unicode in focused tests. Preserve the existing approval and denial tests.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — During T34 review I confirmed that review-details.tsx displays raw IDs in ordinary HTML. Line breaks and repeated spaces can collapse, hiding which evidence matches a transaction.

- in_progress — Assigned administrator review display and tests only. T34 separately owns the lifecycle evidence selector. Preserve existing confirmation, validation and authority checks.

- in_review — PR #241 at 50fa0c7. Hosted run 49616591884 passed. Fresh review assigned to verify exact administrator-facing identifiers, including distinct whitespace, literal escapes and Unicode. T128 and T146 use the same formatter.

- in_review — APPROVE. Hosted run 49616591884 passed. Round 1 approved. The administrator review shows reversible IDs for evidence associations, object summaries, changes and findings. The reviewer verified all UTF-16 code units and keyboard rejection.

- done — PR #241 squash-merged at e5ca1b2. Round 1 approved. The administrator review shows reversible IDs for evidence associations, object summaries, changes and findings. The reviewer verified all UTF-16 code units and keyboard rejection.
