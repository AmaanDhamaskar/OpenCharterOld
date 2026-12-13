# M1-T29 Recognize complete date and amount citations

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T29-scalar-citations |
| Base | task/M1-T04-term-proposals |
| Depends on | T04 candidate f06b6a8 |
| Requirements | REC-5, REC-6 |
| Security-sensitive | yes |

## Goal

Rewrite the scalar recognition part of T04 as its own reviewable component. The third review of [T04](../../reviews/tasks/M1-T04.md) found that the current expressions still split amounts and confuse bullets and date ranges. The proposal task stays open until this work passes separate review and then combined verification.

## Scope

On the T04 branch candidate, change only apps/worker/src/documents/proposals*.ts, a private scalar module and related unit tests, and docs/document-term-proposals.md. Preserve the existing external interfaces, security checks and regressions. No dependency or bootstrap changes.

## Acceptance criteria

- [ ] Apply a shared, bounded interpretation of the neighboring tokens for monetary and date citations in all three entry points. Do not accept a truncated numeric expression across a line or whitespace, or either endpoint of inclusive or abbreviated ranges. Keep valid standalone values next to numbered prose bullets and preserve exact original page offsets.
- [ ] Address every blocking item in T04 round 3. Add negative and positive cases for wrapped digits and punctuation, inclusive range connectors in both directions, bullets, and invisible separators. Preserve exact decimal strings. Keep matching bounded for maximum page size and document the supported grammar and limits. The program proposes values for explicit human confirmation.
- [ ] Frozen install, lint, typecheck and unit suite pass. Follow SECURITY.md section 5. No real data, live models, or logging of source content.

## Rewritten scope after round 4

After the earlier direct fixes I split the punctuation work into T33. Combined review at 883a1aa exposed an asymmetry between a complete left endpoint and the numeric prefix used to detect a right endpoint. It also found two regressions in numbered prose. I reviewed the integrated code and the task diff. Retain T33, the existing exact quote formats, and the human confirmation boundary. Rewrite the remaining endpoint and bullet classifier on this branch. This decision supersedes the previous plan to proceed directly to T04. Require independent approval again.

- [ ] Account for the documented currency-name tokens with and without a scale when identifying a range counterpart. Use equivalent suffixes in both directions, including the existing supported whitespace, dashes, commas and word connectors. Include the round 4 examples and their mirror images. Keep exact-quote acceptance unchanged.
- [ ] Preserve numbered prose after a sentence period even when the period has wrapped. Distinguish a line-leading ordinal with prose from wrapped digits, genuine decimals, apparent range endpoints and numeric continuations. Preserve standalone date and amount citations with exact UTF-16 spans.
- [ ] Treat duration prose such as 30-day consistently regardless of case. Document how to distinguish a currency from an uppercase word in a dash bullet, with explicit syntactic rules and controls for CHF and genuine scales. No need for arbitrary language inference.
- [ ] Keep every earlier regression passing. Exercise all three entry points where applicable. Bound the work and document residual ambiguities in the finite grammar.

## Rewritten scope after round 7

The prior rewrite passed its targeted invisible-token and bullet checks. I read all four files in the diff at 2b7eb03. The leading money operator still uses separate literal words, and the date counterpart pattern allows invisible separators inside digits while dropping visible line wraps. A positive suggestion for a negative amount makes this unsafe to merge. Retain the existing source validation, scalar quote syntax and bounded windows. Rewrite the inconsistent sign and numeric counterpart rules as follows before a new independent review.

- [ ] Include the existing four word signs in formatted-token matching. Preserve sign semantics around split tokens, including the two round 7 examples. Test all internal positions with the validators and maintain unsigned and valid signed controls.
- [ ] Recognize wrapped digit runs in numeric and dotted date counterparts, including abbreviated years. Handle ordinary spaces, line breaks and invisible formatting in these numbers before classifying numbered prose. Test both directions, both round 7 cases, and existing duration, sentence and ordinal exceptions.
- [ ] Use bounded, unambiguous matching. Preserve prior regressions and exact offsets. Check long runs of wrapped digits against the time and size bounds. This is limited to the documented token set and formats. Human review remains mandatory.

## Rewritten scope after round 10

I previously read the full task at 2b7eb03 and have now read the intervening diff across all four files and the complete classifier at 87adff7. The date and range changes address their original cases. However, the suffix operator uses the non-dash subset of the sign list even when a trailing sign is the last visible character. Losing an accounting minus reverses the proposed value. Keep PR #30 open and rewrite this final operator decision.

- [ ] Treat isolated trailing sign symbols consistently across ordinary, wrapped and invisible separators. Reject incomplete amounts when a bare trailing minus is separated from the amount. Include controls for punctuation and the end of a page. Preserve previously supported dash-led prose and numbered bullets, including after sentence periods.
- [ ] Use the existing finite sets, bounded normalized context and original citation offsets. Test the three entry points across representative separators and supported symbols. Document the distinction between a trailing sign and prose. Preserve the existing exact quote formats, earlier regressions and human review requirement.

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

- changes_requested — Round 4. I reviewed the combined scalar grammar after T33. Rewrite the remaining endpoint and numbered-bullet rules on PR #30. A fresh executor will address all three integration findings with paired positive and negative controls. Hosted run 49069950022 passed.

- in_review — PR #30 at 2a9d235. Fresh fifth review assigned to the revised endpoint and numbered prose classifier. The executor passed all 493 unit tests.

- changes_requested — Round 5. First fix of the rewrite assigned for invisible separators at currency boundaries, consistent CHF recognition and dotted day endpoints. Hosted run 49074943287 passed. Preserve previous positive controls.

- in_review — PR #30 at 3d788da. Fresh sixth review assigned for the combined boundary rules and prior regressions. All 514 unit tests passed for the executor.

- in_review — PR #30 at 3d788da. My synthetic check found that U+200B inside million or through allows the leading value through as standalone. Normal and U+2060 controls were correctly rejected. Hold for independent review and resolve before integration.

- changes_requested — Round 6. Queue the second fix of the rewrite for U+200B splitting words and years. The reviewer confirmed the two cases I reproduced. Hosted run 49079559561 passed. Keep support for U+200B separating currency names from connectors.

- changes_requested — Second fix of rewrite assigned. Preserve recognition of tokens split by invisible formatting and of real separators. Generate checks at all internal positions.

- in_review — PR #30 at f087185. Fresh seventh review assigned on the full T29 diff. My four local checks confirmed standalone money and ordinary prose are preserved while the split multiplier and connector are rejected. The executor passed all 544 tests.

- changes_requested — I read the full diff after the second fix. Rewrite the two remaining sign and digit checks on PR #30. A dropped negative sign can reverse the economic meaning. Executor assigned. Hosted run 49086067018 passed.

- in_review — PR #30 at c8f98fe. Fresh eighth review assigned for the complete branch with formatted word signs and wrapped date digits. All 560 tests passed after the executor bounded connector work.

- changes_requested — First fix after the round 7 rewrite assigned. Apply the four word signs to range counterparts, accept wrapped opening punctuation in numbered prose, and preserve non-scalar line boundaries. Hosted run 49092715967 passed.

- in_review — PR #30 at 1d05e5f. Fresh ninth review assigned to the entire scalar diff. The executor passed 573 tests including signed ranges, wrapped numbered prose and non-scalar line handling.

- changes_requested — Round 9. Second fix of the round 7 rewrite queued for consistency across supported signs and ordinal punctuation. Hosted run 49096426139 and all 573 tests passed.

- changes_requested — Second fix of the round 7 rewrite assigned for a shared sign set and directly adjacent opening punctuation in numbered prose. Preserve numeric continuations and original spans.

- in_review — PR #30 at 048e430. Round 10 assigned for full review of supported scalar citations, including signed counterparts and punctuation at ordinal boundaries. All 614 tests passed for the executor.

- changes_requested — After two fixes I reviewed the complete changes since 2b7eb03 and the final classifier. Rework trailing monetary operators to preserve sign semantics. Executor assigned. Hosted run 49101983110 passed.

- in_review — PR #30 at c4deee7. Round 11 assigned after the isolated sign rewrite. All 637 tests passed for the executor.

- changes_requested — First fix after the round 10 rewrite assigned. Use the same accounting sign treatment on range counterparts and permit inline whitespace alongside sentence punctuation after a currency code. Hosted run 49107765544 passed.

- in_review — PR #30 at 1ae4bfd. Round 12 assigned after range counterpart and currency punctuation changes. The executor passed 660 tests.

- in_review — APPROVE. Hosted run 49111615482 passed. All 660 tests passed. Independent checks covered exact decimal strings, Unicode dash characters, original UTF-16 offsets and wrapped counterparts on maximum-size pages.

- done — PR #30 squash-merged into PR #24. Combined verification remains on M1-T04.
