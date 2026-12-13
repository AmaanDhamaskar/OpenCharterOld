# M1-T29 Recognize complete date and amount citations

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | in_review |
| Branch | task/M1-T29-scalar-citations |
| Base | task/M1-T04-term-proposals |
| Depends on | T04 candidate f06b6a8 |
| Requirements | REC-5, REC-6 |
| Security-sensitive | yes |

## Goal

Rewrite the scalar recognition part of T04 as its own reviewable component. The third review of [T04](../reviews/tasks/M1-T04.md) found that the current expressions still split amounts and confuse bullets and date ranges. The proposal task stays open until this work passes separate review and then combined verification.

## Scope

On the T04 branch candidate, change only apps/worker/src/documents/proposals*.ts, a private scalar module and related unit tests, and docs/document-term-proposals.md. Preserve the existing external interfaces, security checks and regressions. No dependency or bootstrap changes.

## Acceptance criteria

- [ ] Apply a shared, bounded interpretation of the neighboring tokens for monetary and date citations in all three entry points. Do not accept a truncated numeric expression across a line or whitespace, or either endpoint of inclusive or abbreviated ranges. Keep valid standalone values next to numbered prose bullets and preserve exact original page offsets.
- [ ] Address every blocking item in T04 round 3. Add negative and positive cases for wrapped digits and punctuation, inclusive range connectors in both directions, bullets, and invisible separators. Preserve exact decimal strings. Keep matching bounded for maximum page size and document the supported grammar and limits. The program proposes values for explicit human confirmation.
- [ ] Frozen install, lint, typecheck and unit suite pass. Follow SECURITY.md section 5. No real data, live models, or logging of source content.

## Log

- todo — Separate review of the scalar grammar after the T04 fix limit. Target the T04 branch before combined verification.

- in_progress — Executor assigned against PR #24 at a40df84. Independent review precedes integration into M1-T04.

- in_review — PR #30 at c04ddcf. Fresh reviewer assigned against the T04 branch. Combined verification on PR #24 follows independent approval.

- changes_requested — First fix executor assigned to cover inclusive punctuation, abbreviated year endpoints and numbered prose. Keep the original citations and bounded matching.

- in_review — PR #30 at 366a30f. Fresh reviewer assigned to verify the documented grammar and full range and bullet regressions.

- changes_requested — Round 2. Second fix executor assigned to use consistent counterpart rules across all documented forms and preserve punctuated prose. Keep bounded matching and offsets.

- in_review — PR #30 at a2a6034. Fresh reviewer assigned after the second fix to verify exact citations, counterpart handling and the documented limits.

- changes_requested — I reviewed the full diff after the second fix. The scale suffix and range connector use different punctuation rules from their counterparts. A lost multiplier can misstate a payment. Split punctuation consistency into T33, then recheck the integrated branch before approval.

- in_review — PR #30 at 8f2713b. Fresh independent review of the full integration after M1-T33.
