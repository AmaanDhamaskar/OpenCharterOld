# M1-T33 Consistent punctuation in monetary scales and range connectors

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T33-scalar-punctuation |
| Base | task/M1-T29-scalar-citations |
| Depends on | T29 candidate f5c8b56 |
| Requirements | REC-5, REC-6 |
| Security-sensitive | yes |

## Goal

Resolve the two outstanding [T29 findings](../../reviews/tasks/M1-T29.md) without extending the allowed values or guessing at arbitrary prose. Remove the asymmetry in the treatment of adjacent punctuation in the documented scalar grammar.

## Scope

Only apps/worker/src/documents/proposals-scalars.ts, per-page and quote length checks in proposals.ts, proposal tests and docs/document-term-proposals.md on the T29 branch. No changes to public APIs, model or authorization boundaries. Preserve all earlier regressions.

## Acceptance criteria

- [ ] Treat the same optional dash and whitespace between a number and a known monetary scale as part of the amount everywhere, including across a line break, Unicode dashes and invisible formatting. No citation for the unscaled part. Preserve separate prose bullets.
- [ ] Use consistent optional comma and whitespace handling between endpoints and the supported word connectors, including between … and and inclusive variants. Check both directions for dates and money without classifying independent prose as a range. Retain bounded inspection, exact half-open UTF-16 offsets and decimal strings.
- [ ] Exercise both findings in all three entry points. Supply a table or generated test matrix covering the punctuation boundaries, both endpoint positions, wrapped forms, and positive controls. State precisely what the grammar can and cannot disambiguate. Suggestions always need human review. No new endpoint formats or language support required.
- [ ] Verify the documented UTF-16 page and quote limits in all entry points before boundary scanning or passing pages to a model. The orchestrator reproduced acceptance of 65,538 UTF-16 units on a single page with 32,769 supplementary characters. The pinned Zod max on a string counts code points. Test both sides of the limit including supplementary characters and assert the adapter never receives oversize input.
- [ ] Frozen install, lint, typecheck and unit tests pass. Apply SECURITY.md section 5. No live models, credentials or real data.

## Rewritten scope after round 3

I reviewed the complete diff from f5c8b56 through 9a8832b. The page bounds, connector symmetry and tests can stay. The new scale expression uses a general range currency matcher inside a word. That makes the result depend on a later dollar sign and confuses ordinary words with currency. The dash handling also accepts a line break for a scale but only a space for a prose compound. Retain PR #38 and replace the suffix classification with a single bounded token rule. This is a rewrite under the two-fix limit. Review the entire branch afresh before integration.

- [ ] A scale ends at a word boundary or an immediately attached supported currency marker. Do not split a prose word based on a symbol separated from that word by whitespace. Retain the supported compact currency forms. Define and test the exact marker grammar. Ordinary range endpoints can still use the documented currency gaps.
- [ ] For a dash starting a new bullet, apply the same classification after a space or a folded line break. Preserve compact prose compounds unless followed by a documented currency token. Keep genuine wrapped scales ineligible as standalone amounts.
- [ ] Cover both round 3 findings through all entry points with positive and negative controls and exact spans. Retain all earlier regressions. The scope is the above syntactic distinctions. Do not attempt sentence interpretation or extend the recognized languages.

## Log

- todo — Separate punctuation checks after T29 reached its direct fix limit. Target PR #30 before combined verification.

- todo — Also enforce the original code-unit limits that bound punctuation inspection. The T08 converter check exposed a difference in Zod length semantics and I independently confirmed it on this branch.

- in_progress — Executor assigned against PR #30 at a2a6034. Independent review precedes integration into M1-T29.

- in_progress — Resumed executor at 211f36c on the T29 candidate. Recheck punctuation and UTF-16 length limits.

- in_review — PR #38 at bef5e1f. Independent reviewer assigned for the punctuation matrix, prior citation issues and Unicode limits. Combined review required on T29 and T04.

- changes_requested — Round 1. First fix executor assigned to preserve distinct prose bullets beginning with Including. Limit inclusive qualifiers to word connectors.

- in_review — PR #38 at 4c35b2c. Fresh reviewer assigned to check the distinct bullet regression and inclusive range connectors.

- changes_requested — Round 2. Queue a second fix for compact prose compounds in distinct bullet lines, while retaining rejection of actual scale suffixes. Hosted run 49058778928 passed.

- changes_requested — Second fix executor assigned to distinguish prose compounds after a bullet from genuine scale suffixes. Preserve exact amount and date regressions.

- in_review — PR #38 at 3316dc6. Fresh third review assigned for compact prose bullets, ambiguity handling and exact citation limits.

- changes_requested — Round 3. I read the full diff and rewrote the remaining work around a single bounded scale-token rule. Fresh executor assigned to the rewrite on PR #38. Preserve all prior regressions and require independent approval.

- in_review — PR #38 at 54a0923. Fresh fourth review of the complete rewritten branch assigned. The executor passed 458 unit tests.

- in_review — APPROVE. Hosted run 49066761955 passed. The independent reviewer passed 458 unit tests and 412 synthetic cases across all three paths. Oversized pages were denied before any adapter call.

- done — PR #38 squash-merged into PR #30. Combined verification remains on M1-T29.
