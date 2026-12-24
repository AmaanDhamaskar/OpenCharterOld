# M3-T39 Define a bounded private assistant protocol

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T39-agent-wire |
| Base | milestone/M3 |
| Depends on | T02, T05, T23, T24, T25 |
| Requirements | AG-1, AG-2, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Give the web server and private worker one strict contract for interactive commands and streamed progress.

## Scope

packages/core/src/agent-wire modules, narrow exports and docs/agent-wire.md. No HTTP handler, model or secrets.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] For each reviewed span, validate the exact source quote for its field using M1 valueFromQuote and normalizeScalar semantics. Require confirmation to equal the derived proposal value. Retain action-specific validation for corrected values independent of that original. Use one pure validator for these rules in Core. No imports of worker code into production Core. The authenticated document reader still owns source verification and full-page checks where neighboring text is absent from the stream.
- [ ] Demonstrate agreement with the actual extraction, review and T24 paths for all field families, valid named and ISO dates, money normalization, Unicode free text and supported embedded NUL. Reject mismatched confirmations and invalid reviewed quotes for both decisions in projection, encoding and decoding of both answers and drafts. Update positive test data to reflect actual production contracts and preserve prior regression intent. Document which checks need the full document.
- [ ] Preserve every stored title accepted by the T24 vault search schema without trimming. Keep NUL exclusion, well-formed Unicode, nonempty text and the 255-code-point limit. Exercise the M1-T35 U+00A0 case through real T24 output, projection, encoding and decoding in both answers and record drafts. Retain rejection tests for invalid titles and verify original and reviewed evidence stay aligned.
- [ ] Compare the other citation text fields with their actual producer validators for whitespace and Unicode compatibility. Retain each field’s domain checks and prior regressions, including visible corrections, review uniqueness and exact bounds. Do not change producers, storage or grants.
- [ ] Project trusted T24 citations for answers and record drafts into one strict wire format using document ID, version ID, title, page, exact UTF-16 start and end, quote and applicable review fields. Keep occurrence internal to T24 and reject any occurrence field on the wire. Never infer counts from partial pages. Remove the unnecessary counting implementation and tests specific to that implementation. Document projection and live reauthorization on navigation.
- [ ] Exercise real T24 output, including the aa gap with both valid counts 2 and 4, the ab gap, overlapping and adjacent UTF-16 spans and sparse pages. Prove valid projections stream correctly, and reject injected counts including impossible 3 or 4 in both answers and drafts. Preserve identity, quote consistency, all prior size, order and permission checks and the ledger regressions. No T24 or access changes.
- [ ] Match T23 ledger identity and ordering. Require unique OCF IDs, row IDs and revision and position pairs, ascending by numeric revision then position. Allow gaps due to cutoff filters. Test rejection and valid gaps for answer and draft frames, including streaming, while preserving all prior regressions.
- [ ] Use strict, versioned schemas for trusted run binding, typed questions or deliberate selection, progress, citations, incomplete answers, drafts, pending actions, final state and safe failures. Keep tenant, identity, grant and resource selections out of the model message. Do not allow raw HTML, tool execution requests, arbitrary links or leaked provider errors.
- [ ] Guarantee ordering, byte and count bounds, exact terminal state and failure on missing, repeated or forged frames. Test Unicode streaming, cancellation, malformed JSON and mixed run or workspace, hostile suggestions and attempted authority escalation.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Validate both sides before implementing streaming.

- in_progress — Match the verified read and draft contracts with strict versioned requests and ordered, bounded frames. Preserve one task per run and distinguish deliberate selection from model suggestions.

- in_review — PR #276 at 881ab5a. Hosted run 49701467429 passed. Independent review assigned. Check strict correlation, task and citation compatibility, cancellation and terminal framing against the actual tool outputs.

- changes_requested — Round 1 on PR #276. The protocol rejects valid equity fractions and larger review lists and admits mixed vault versions or excessive sources.

- changes_requested — Fix 1 assigned at 881ab5a. Match T23 and T24 for exact fraction strings, reviewed terms, unique citations and document versions. Keep wire limits and test both final answers and drafts.

- in_review — PR #276 at f1d6615. Hosted run 49705425447 passed. Independent review assigned. Round 2 verifies exact fractional answers, reviewed term counts and vault source identity across answers and drafts.

- changes_requested — Round 2 on PR #276. Fix 2 queued. Cover valid native share aggregates longer than one issuance and require shared text consistency across overlapping citations.

- changes_requested — Fix 2 assigned at f1d6615. Support large native share aggregates without changing Equity arithmetic and require all overlapping excerpts from a page to agree. Verify through T23 and T24 and both stream output modes.

- in_review — PR #276 at 4fa603f. Hosted run 49709161450 passed. Independent review assigned. Round 3 covers large native aggregates and overlapping text consistency in addition to prior fixes.

- changes_requested — Round 3 on PR #276. Contradictory occurrence locators and duplicate or unordered ledger identities. Rewrite required after two fixes.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I read the full diff. The prior fixes work but the decoder still accepts inconsistent locators. A focused rewrite on PR #276 at 4fa603f is required before T42 can consume these citations.

- in_review — PR #276 at db120be. Hosted run 49713543073 passed. Independent review assigned. Round 4 reviews rewritten occurrence and ledger validation for streaming answers and drafts.

- changes_requested — Round 4 on PR #276. The maximum count in unseen gaps includes mutually incompatible starts. Fix queued for the next executor slot.

- changes_requested — Rewritten task fix 1 assigned at db120be. Resolve the incompatible-start upper bound from round 4. Verify valid overlap counts and sparse gaps, plus the ab counterexample for streamed answers and drafts. Preserve bounded time and space and test short inputs against an independent enumeration.

- in_review — PR #276 at 957dfb7. Hosted run 49716980227 passed. Independent review assigned. Round 5 verifies compatible starts, short-page enumeration and the limits of interval checks in unseen gaps.

- changes_requested — Round 5 on PR #276. I confirmed an impossible intermediate count for two aa spans separated by one unknown code unit. Revisit the redundant locator after reading all five rounds.

- changes_requested — Task rewritten after round 5 under protocol §4.5. After reading the diff and reproducing the gap issue, I am removing the redundant occurrence field from the private stream on PR #276 at 957dfb7. T24 remains authoritative for full-page counts. Exact version, page, offsets and quote identify the citation unambiguously. No product requirement calls for counts in the wire format. This supersedes the earlier count checks.

- in_review — PR #276 at 2945922. Hosted run 49720497143 passed. Independent review assigned. Round 6 checks the strict wire projection for exact UTF-16 spans, with occurrence limited to T24. Both previous gap cases passed.

- changes_requested — Round 6 on PR #276. T24 limits reviewed quotes to 512 UTF-16 units. The wire currently accepts longer reviews.

- changes_requested — Rewritten task fix 1 assigned at 2945922. Align reviewed quotes with the T24 term proposal contract. Prove acceptance at 512 and rejection at 513 in both streams and projection. Compare other bounds with the actual producers and preserve all prior tests.

- in_review — PR #276 at b2262da. Hosted run 49724012464 passed. Independent review assigned. Round 7 verifies producer limits, UTF-16 offsets and quote projections.

- in_review — PR #276 at b2262da. Fresh reviewer assigned to resume round 7 after session interruption. CI passed, no verdict recovered.

- changes_requested — Round 7 on PR #276. The stream accepts conflicting decisions for one reviewed term and invisible corrections.

- changes_requested — Rewritten task fix 2 assigned at b2262da. Enforce T24 review identity and action-specific visible corrections with shared validators. Test projection and both sides of the stream for answers and drafts. Preserve all previous evidence and boundary tests.

- in_review — PR #276 at f0c2935. Hosted run 51510467099 passed. Independent review assigned. Round 8 checks reviewed term identity and corrections in answers and drafts.

- changes_requested — Round 8 on PR #276. The wire rejects a stored U+00A0 title confirmed valid in M1-T35.

- changes_requested — Task rewritten after round 8 under protocol §4.5. I reviewed PR #276 at f0c2935, the vault schema and M1-T35’s database probe. JavaScript trim erases a nonbreaking space and cannot represent the database collation. Use the producer schema for stored titles and preserve the stricter correction rules. Rewrite queued for the next free executor.

- changes_requested — Rewritten task assigned at f0c2935. Preserve stored titles and verify the T24 producer boundaries on PR #276.

- in_review — PR #276 at 035098c. Hosted run 51514838448 passed. Independent review queued for the next slot. Round 9 verifies verbatim stored titles with the real T24 producer.

- in_review — PR #276 at 035098c. Independent review assigned for round 9, covering verbatim stored titles in answers and drafts.

- changes_requested — Round 9 on PR #276. T24 titles now pass. The ledger wire still rejects a nonempty nonbreaking-space OCF identifier accepted by Equity and T23. Rewritten task fix 1 queued.

- changes_requested — Rewritten task fix 1 assigned at 035098c. Match Equity and T23 identifiers without trim, including selection, reporting basis and citation. Audit every other ledger text field against the authoritative producer for encoding, whitespace and limits. Include real T23 round trips in answers and drafts and preserve all prior regressions.

- in_review — PR #276 at 6581550. Hosted run 51520165954 passed. Independent review queued for the next slot. Round 10 checks exact OCF identifiers, labels and citations through T23 and T25.

- in_review — PR #276 at 6581550. Independent round 10 review assigned for ledger identifiers, label projection and citations.

- changes_requested — Round 10 on PR #276. Ledger identifiers passed. Rewritten task fix 2 queued for the reviewed-value mismatch with the document worker’s free-text and date or money contracts.

- changes_requested — Rewritten task fix 2 assigned at 6581550. Align reviewed values with the producer’s real action and field rules. Compare free text, corrections, confirmed proposals, original quotes and review quotes against actual document producer contracts. Preserve exact text where supported, NUL exclusion for titles and identifiers, visible corrections and canonical date and money corrections. Verify both answer and draft projections and streams. Avoid any production import of worker modules into Core.

- in_review — PR #276 at 469c8f4. Hosted run 51525075683 passed. Independent review assigned. Round 11 checks the real M1 extraction and human correction contracts through T24 and T25.

- changes_requested — Round 11 on PR #276. The codec accepts a confirmed value that could not be derived from its reviewed source quote.

- changes_requested — Task rewritten after round 11 under protocol §4.5. I reviewed PR #276 at 469c8f4 and traced M1’s extraction, scalar normalization, decision and replay checks. The term schema alone cannot establish that a confirmation agrees with the original. Consolidate the quote and review rules below. This supersedes any prior positive fixture with invalid synthetic terms. Queued for the next executor.

- changes_requested — Rewritten task assigned at 469c8f4 to verify reviewed quotes and derive exact confirmed values under M1 rules. Keep previous coverage and distinguish checks requiring a complete page.

- in_review — PR #276 at 820e9df. Hosted run 51530280319 passed. Independent review assigned. Round 12 covers recorded confirmations and corrections against the original M1 extraction and T24 answers and drafts.

- changes_requested — Round 12 on PR #276. A confirmation mismatch masks the 513-unit reviewed quote boundary.

- changes_requested — Rewritten task fix 1 assigned at 820e9df. Use an independently valid correction and a matching 512-unit positive control in both outputs. Check adjacent negative fixtures for the same masking without changing production behavior.

- in_review — PR #276 at 0e83f24. Hosted run 51533547337 passed. Independent review assigned. Round 13 checks the paired valid and invalid reviewed quote boundary cases with identical correction values.

- in_review — APPROVE. Hosted run 51533547337 passed. Round 13 approved. Bounded private stream verifies exact requests, grants, receipt and citation shapes. Verified M1 and T24 reviewed terms, 512/513 quote limits, exact OCF totals and independent corrections.

- done — PR #276 squash-merged at d60718e. Round 13 approved. Bounded private stream verifies exact requests, grants, receipt and citation shapes. Verified M1 and T24 reviewed terms, 512/513 quote limits, exact OCF totals and independent corrections.
