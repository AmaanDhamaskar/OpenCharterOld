# M1-T17 Review document suggestions alongside their sources

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T17-review-ui |
| Base | milestone/M1 |
| Depends on | T14, T16, T59, T62, T63, T66, T55, T71, T73 |
| Requirements | REC-4, REC-5, REC-6, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Display an authenticated document page and review extracted terms with precise source highlights.

## Scope

apps/web vault review UI, server actions and matching tests. Use the existing shared viewer. One narrow exception after round 4 allows the existing SinglePageDocumentViewer to preserve user focus on demand. Retain all default behavior and add focused viewer tests. No other changes to UI package APIs or SQL.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Show processing status and the original immutable version. Activate a citation by keyboard to focus and highlight the exact quoted passage, including on repeated phrases. Explicitly accept, correct or dismiss, show provenance after reload and keep stale or unauthorized decisions from succeeding.
- [ ] Respect accessibility, direct route access, privilege, content redaction, bounded polling, empty and error states. Browser-test one complete signed fictional agreement and trace every confirmed value to its page and span.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Rewritten scope after round 3

The earlier fixes now cover stale metadata, final confirmation and conflict feedback. The remaining failures all occur when a read or decision settles. Replace the assumption that the controls and write access from the initial render remain usable after every response. Keep the existing exact version route, verified citations and immutable decision writes. No new endpoints, worker changes or public APIs beyond the backward-compatible viewer option in Scope.

- [ ] After a definitive access denial, remove the decision controls even when a subsequent authorized read succeeds. Keep accessible provenance. Require fresh write authority to offer decisions again. Test an Equity writer downgraded to Finance and verify no new decision is recorded.
- [ ] Recover keyboard focus when a read removes or disables the active control. Include an actual blank page in a mixed document and a pending read during which focus changes. Respect a focus move to another usable element.
- [ ] Make the end of automatic polling unambiguous. Wait for the sixth read to settle before testing manual refresh, check the bounded count and repeat the affected browser check.

I will require a fresh reviewer for the full branch. The backend correctly rejects the unauthorized write. The remaining UI inconsistency would still mislead a read-only user.

## Log

- todo — Wait for T14, T16.

- todo — Use the signed fictional T59 example and check exact occurrence selection across pages.

- todo — Use the T63 server client and T62 wire types for review. Keep the workspace, user, company and exact document version bound at render and submit.

- todo — Run the end-to-end review on T66’s disposable company and worker. Do not pass deployment credentials to any test.

- todo — Allow a validated one-based page selector for exact version navigation from T18. Use only IDs and a bounded page number in links. Never put search, document or correction text in URLs.

- todo — Build the review alongside the T71 metadata and original attachment controls. Preserve exact selected version navigation.

- todo — Use T73 for the exact authorized page and focused UTF-16 span. T17 owns T63 access checks and all authenticated navigation and human decisions.

- in_progress — Executor assigned interactive review. Use T73 exact page focus and T63 bound actions in T71’s exact-version view. Verify human decisions and provenance on T66’s disposable worker. Support T18 one-based page links and T22 selected citations without embedding content in URLs.

- in_review — PR #90 at 17563ee. Fresh independent review assigned.

- changes_requested — Round 1 found misleading success on stale decisions, missing final confirmation, an accessible label mismatch and lost keyboard focus after rejection.

- changes_requested — First fix assigned for explicit confirmation of final decisions, truthful conflict feedback, visible-label matching and keyboard recovery. Include same-reviewer concurrent tabs and lost acknowledgement regressions.

- changes_requested — Resumed first fix after workspace restart. Keep the uncommitted changes, verify all four findings and repeat all browser stages.

- changes_requested — Resumed first fix after the second workspace restart. Preserve ongoing changes, rerun checks and commit locally.

- in_review — PR #90 at 0318121. Fresh second review assigned for explicit confirmation, truthful conflict notices and keyboard recovery. All three browser stages passed after the interrupted run’s ports were released.

- changes_requested — Round 2 verified the four previous fixes. New findings concern focus during refresh or failed page reads and a stale Current badge after version changes.

- changes_requested — Second fix assigned for keyboard focus on refresh and failed reads, and synchronized historical status in both the version heading and review controls.

- in_review — PR #90 at f88e545. Fresh third review assigned for synchronized version indicators and keyboard focus on refresh, page and citation reads.

- changes_requested — After the second fix I read the full diff through 268a74e. Hosted run 49218156588 passed but a local polling test needed a retry. Rework review state transitions on PR #90 before integration. Executor assigned.

- in_review — PR #90 at cb59b23. Fresh fourth review assigned after rewriting review state transitions. The executor passed 72 browser tests and two polling repeats.

- changes_requested — Round 4 verified current write checks and two polling repeats. Delayed successful citation reads can still override an intentional focus move, and the final refresh prompt needs live announcement.

- changes_requested — First fix after the rewrite assigned for deliberate focus moves on delayed citation reads and accessible polling status. Preserve verified highlights and immediate keyboard focus when the user stays on the source button.

- changes_requested — I checked T73’s FocusedCitation. Every new selection moves focus and scrolls, even without a focusRequest value. The first fix after the rewrite can add one optional, backward-compatible viewer setting to preserve an intentional focus change without briefly moving the user to the highlight. Include corresponding shared UI tests and documentation.

- in_review — PR #90 at 7bf0214. Fresh fifth review assigned for citation focus and polling status, including repeated production browser checks.

- changes_requested — Round 5 verified the delayed citation and polling fixes. After confirmation the decision read still moved focus away from the page search.

- changes_requested — Second fix after the rewrite assigned. Preserve deliberate focus moves during the decision and its follow-up read, including error paths. Retain status announcements and recovery for unavailable controls.

- in_review — PR #90 at 75c8877. Fresh sixth review assigned to verify the full review UI, accessible announcements, focus recovery through the write and read, and access controls.

- in_review — APPROVE. Hosted run 49231266463 passed. Independent checks passed with 2,232 unit and 76 browser tests plus six repeats. I read the full diff through the decision focus fix.

- done — PR #90 squash-merged. Exact-version review, explicit decisions and citation navigation verified. The remaining focus note is a documentation clarification.
