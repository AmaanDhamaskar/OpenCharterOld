# M2-T140 Enter SAFE and note terms for an issuance draft

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T140-convertible-fields |
| Base | milestone/M2 |
| Depends on | T111 |
| Requirements | EQ-1, EQ-2, EQ-3, EQ-11 |
| Security-sensitive | yes |

## Goal

Give T33 keyboard-accessible inputs for the two financing instruments with nested rights and accrual terms. Keep the proposal and evidence workflow separate.

## Scope

New route-independent components in apps/web/components/equity/convertible-fields, its server parsing helper in apps/web/lib/equity/convertible-fields.ts, focused tests and docs/equity-convertible-fields.md only. Use T111 as written. No routes, package changes, database, authority, submission or shared shell edits.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Provide labeled controls for SAFE and note issuance terms including exact investment and currency, seniority, trigger and class or future round, MFN, cap timing and discount when applicable, and note interest, accrual, day count, payout and compounding. Support representative actual terms without authoring raw JSON. Make optional or unsupported combinations clear. No assumed contractual facts or computed money. Use caller-supplied class choices with distinct identities and no private data in URLs.
- [ ] Supply a compact documented FormData handoff for T33 and server-side validation against the existing T111 terms. T33 supplies the common issuance identity, date, holder, exemption choices, evidence, authorization and submit flow. Test exact amounts, wrong or stale selections, malformed terms, omitted required choices and actual T111 builder output for both instruments. Check rendered labels and controls. T33 owns browser interaction with the integrated route.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T111 defines detailed conversion and accrual terms for two of the seven issuance families. Isolate their fields before integrating T33.

- in_progress — Assigned SAFE and note form controls with T111 builder coverage. T33 will mount the components and verify the real authenticated browser flow.

- in_review — PR #231 at 92c6f58. Hosted run 49571253745 passed. Review 1 assigned for exact SAFE and note inputs, class identities and T111 builder output.

- changes_requested — Review 1 requires preservation of multiline contract clauses in trigger and capitalization controls.

- changes_requested — Fix 1 assigned on PR #231 at 92c6f58. Verify multiline conditions, descriptions and capitalization definitions through T111.

- in_review — PR #231 at 757c4b0. Hosted run 49575526025 passed. Fresh review round 2 assigned to verify multiline controls and T111 output for both instruments.

- changes_requested — Review 2 requests matching the 4,096-character textarea limit after multipart newline expansion. Fix queued first for T33.

- changes_requested — Fix 2 assigned on PR #231 at 757c4b0. Normalize multiline transport newlines for the 4,096-unit boundary and verify the full T111 output after multipart.

- in_review — PR #231 at 4d920d7. Hosted run 49580834839 passed. Round 3 assigned after aligning the 4,096-unit clause boundary with multipart and T111 validation. T33 covers the live browser submission.

- in_review — APPROVE. Hosted run 49580834839 passed. Verified 4,096-unit SAFE and note clauses through multipart and T111 to OCF, preserving line breaks and exact class selection.

- done — PR #231 squash-merged at 2b00562. Verified 4,096-unit SAFE and note clauses through multipart and T111 to OCF, preserving line breaks and exact class selection.
