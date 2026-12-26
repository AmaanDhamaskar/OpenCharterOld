# M3-T86 Render cited answers, drafts and pending proposals

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T86-assistant-results |
| Base | milestone/M3 |
| Depends on | T39, T79 |
| Requirements | AG-1, AG-2, AG-5, AG-9 |
| Security-sensitive | yes |

## Goal

Give T42 independently testable rendering for the final events supported by the public browser stream.

## Scope

Standalone presentation in apps/web/components/agent/results, tests and docs/assistant-results.md. No shell, route, transport, submission flow, approval or execution controls.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Keep every cited source identifiable without a callback. For invisible OCF IDs use an unambiguous readable representation such as a labelled sequence of Unicode code points. Apply it to the basis, ledger citations and holder or class fallback. Keep original lookup values intact. Retain the prior proposal and document fixes.
- [ ] Exercise T79 browser frames for answers and drafts with a nonbreaking-space basis and OCF citation, long identifiers, invisible subject fallback, keyboard use and read-only rendering. Verify the displayed representation and original exact locator independently.
- [ ] Render every T79 final result with shared design components, accessible headings and clear status. Preserve exact amounts, basis, dates, revisions and citations. Show uncertainty and missing or partial evidence, distinguish original quotes from corrections, label drafts and require confirmation before any simulator handoff. Pending actions describe the effect, evidence and need for separate approval. Use plain product language.
- [ ] Accept only typed public results and trusted citation controls. Keep untrusted text inert including titles, markup, IDs, URLs and document quotes. Supply typed locators for T43 to reauthorize and open the exact version, UTF-16 span, ledger line or obligation. Never derive an executable target from copied text or expose a private binding.
- [ ] Test all final kinds, sparse spans and hostile content, exact ledger fractions, missing evidence and partial results with and without excerpts, proposals and explicit confirmation labels. Exercise keyboard access, long values and compact layout. T42 owns stream cancellation and T43 owns integrated navigation.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate the final result views and citation controls from the T42 panel state, streaming and keyboard interactions.

- in_progress — Render all T79 public results and typed citation controls. Include accessible status, inert text, compact layout and exact amounts.

- in_review — PR #335 at 35e4f29. Hosted run 51644293835 passed. Independent review assigned. Verify all eight results, citations, compact layout, inert content, evidence gaps and explicit confirmation.

- changes_requested — Round 1 on PR #335. The read-only pending view does not identify its obligation and pinned evidence version.

- changes_requested — Fix 1 assigned at 35e4f29. Show authorized references as inert text in both views, preserve typed controls and add browser assertions. Improve ledger labels where feasible.

- in_review — PR #335 at 5afc865. Hosted run 51649507032 passed. Independent review assigned. Round 2 verifies both proposal references in read-only and interactive views and ledger object labels.

- changes_requested — Round 2 on PR #335. A document title with no visible characters loses its source identity in read-only citations.

- changes_requested — Fix 2 assigned at 5afc865. Preserve the original inert title and display the pinned public version for invisible titles. Verify original and reviewed citations via T79 browser frames.

- in_review — PR #335 at 308f1c7. Hosted run 51655336347 passed. Independent review assigned. Round 3 verifies preserved titles, pinned document references, compact layout and keyboard access when a title is invisible.

- changes_requested — Round 3 on PR #335. A valid invisible OCF identifier obscures the reporting basis and its source in answers and drafts.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I checked the full PR #335 diff at 308f1c7 and T39’s real T23 nonbreaking-space test. A blank reporting basis makes a share value ambiguous even when the typed locator is correct. Reassign the view and browser tests with explicit identifier coverage.

- in_review — PR #335 at ef0cf54. Hosted run 51659001770 passed. Independent review assigned. Round 4 checks visible identifiers in answers, drafts and citations and preserves exact OCF navigation values.

- changes_requested — Round 4 on PR #335. Duplicate titles and a literal OCF ID matching a fallback can make distinct sources look identical.

- changes_requested — Rewritten task fix 1 assigned at ef0cf54. Give each citation an exact source reference even for identical titles. Distinguish literal OCF identifiers from escaped values, including mixed visible and invisible text. Exercise both modes in browser tests.

- in_review — PR #335 at 99c93d2. Hosted run 51662997578 passed. Independent review assigned. Round 5 checks exact IDs for matching titles, literal and escaped OCF values and typed navigation.

- changes_requested — Round 5 on PR #335. Two distinct share classes can have canonically equivalent Unicode IDs. The reporting basis must distinguish them.

- changes_requested — Rewritten task fix 2 assigned at 99c93d2. Use one exact representation for every non-ASCII identifier, such as ordered code points, keeping normal printable ASCII labels and prior fixes. Avoid normalization. Test both classes in the same T79 evidence and the reporting basis with exact locators.

- in_review — PR #335 at 84e334e. Hosted run 51666365120 passed. Independent review assigned. Round 6 verifies canonical Unicode variants in the same set of citations and exact basis labels.

- in_review — APPROVE. Hosted run 51666365120 passed. Round 6 approved. Answers, drafts and proposals identify their sources in both modes. Keyboard navigation retains exact locators even for visually identical IDs.

- done — PR #335 squash-merged at 813c508. Round 6 approved. Answers, drafts and proposals identify their sources in both modes. Keyboard navigation retains exact locators even for visually identical IDs.
