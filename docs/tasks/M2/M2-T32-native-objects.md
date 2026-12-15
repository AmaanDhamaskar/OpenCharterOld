# M2-T32 Propose issuer, stakeholder, class and plan records

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T32-native-objects |
| Base | milestone/M2 |
| Depends on | T28, T29, T77, T109, T113 |
| Requirements | EQ-1, EQ-2, EQ-6, EQ-11, REC-1, REC-2 |
| Security-sensitive | yes |

## Goal

Support native setup without creating a second ownership system.

## Scope

Web Equity setup forms, builders using official OCF types, related tests and docs/equity-setup.md. Share request flow with T29. No independent ledger or direct database writes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Offer accessible input for a fictional issuer, stakeholders, stock classes including authorizations, plan, vesting terms and valuation. Reference directory records where authorized. Build valid official OCF and preserve exact string amounts. Verify all selections against the current company. Stage only through validated review.
- [ ] Test initial empty state, creating dependent records, stale inputs, unsupported terms and roles. Document how to choose an existing profile without destroying private data or copying sensitive information into URLs.
- [ ] Use the T138 read-only lookup to reconcile an exact saved submission for its original actor and company after navigation and a decision or a later posting. Show only verified receipt information. An unavailable lookup is inconclusive. Keep the reference and prevent automatic resubmission. Cover a lost response, subsequent decision, fresh load and receipt recovery in the real browser with no duplicate proposal.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T28, T29.

- todo — Use T77 for validated native submission. Keep authority and evidence out of URLs.

- todo — Use T109 for server-side setup builders and T77 for submission. Recheck current directory and ledger selection before staging.

- todo — Include T113 native v1 terms for restricted stock and T109 v2 templates for options. Keep the two OCF formats distinct.

- in_progress — Assigned /equity/setup forms using T109 and T113 with T77 submission and T29 administrator review. No import, dashboard or shell edits. T33 and T34 will reuse the native flow.

- in_review — PR #217 at 4b13922. Hosted run 49541529708 passed. Independent review assigned. T133 will link setup from the T35 dashboard.

- changes_requested — Round 1 requested exact class disambiguation and length checks, actionable form errors, safe submission recovery and post-preview authority tests.

- changes_requested — First fix assigned on PR #217 at 4b13922. Retain exact preview for explicit retry. T30 owns the shared queue’s submission ID display. Test denials and distinguish inaccessible or unsupported choices.

- in_review — PR #217 at 10a16ca. Hosted run 49548422630 passed. Fresh round 2 review assigned for class identities, accessible errors, lost acknowledgements and live permission checks. PR #216 now supplies submission IDs in the milestone administrator queue.

- changes_requested — PR #217 round 2 requires field validation for subdivision codes and navigation-safe recovery for potentially recorded submissions.

- changes_requested — Fix 2 assigned at 10a16ca. Persist only scoped recovery metadata before submission. Test navigation and reload against the original request and correct an invalid subdivision.

- in_review — PR #217 at 5a82022. Hosted run 49556003479 passed. Independent review round 3 assigned. Verify corrected subdivision input and recovery across delayed acknowledgements, navigation and account changes.

- changes_requested — Review 3. Orchestrator decision after reading the full diff — The saved UUID survives navigation, but T29 lists only current undecided proposals. T126 needs an approving administrator and decision details. Neither can resolve the proposer’s historical submission ID. Keep PR #217 open while T138 supplies the missing read, then integrate it before another review.

- changes_requested — Revised task assigned at daa8c4a on PR #217 after integrating T138. Recover the exact submission after a lost response, decision and navigation.

- in_review — PR #217 at 1dacad1. Hosted run 49572126199 passed. Fresh review round 4 assigned to verify recovery during navigation and after a lost acknowledgement, administrator decision and posting through T138.

- in_review — APPROVE. Hosted run 49572126199 passed. Verified retry and navigation while pending, historical receipt after approval with one proposal and one posting, and a 9, 5, 5 share vesting schedule.

- done — PR #217 squash-merged at eaa1d5c. Verified retry and navigation while pending, historical receipt after approval with one proposal and one posting, and a 9, 5, 5 share vesting schedule.
