# M2-T121 Build and replay native security and plan changes

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T121-lifecycle-builders |
| Base | milestone/M2 |
| Depends on | T15, T16, T17, T69, T74, T75, T77, T89, T111 |
| Requirements | EQ-2, EQ-4, EQ-5, EQ-6, EQ-7, EQ-8 |
| Security-sensitive | yes |

## Goal

Let T34 construct supported native changes from explicit transaction choices, verify the entire result against the approved ledger, and preserve each exact OCF object for review.

## Scope

New server-only apps/web/lib/equity/lifecycle-builders modules, focused tests and docs/equity-lifecycle-builders.md. Allow narrowly scoped fixed-amount trigger reconciliation in packages/equity/src/convertible-replay.ts and its tests. Keep public package APIs unchanged. No UI, network, new privileges, approval, storage or equity arithmetic outside packages/equity.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Validate strict bounded event inputs tied to the exact company and revision. Build T77 native bytes for exercise, transfer, cancellation, repurchase, conversion, vesting start and acceleration, and plan reserve adjustments. Capture all required resulting issuances and balance references with explicit contractual choices. Preserve exact decimals and IDs. Resolve source and successor identities and resulting positions through T69 and the existing engines. Never trust user totals or infer legal terms. Distinguish missing instrument and consent findings from validation errors.
- [ ] Prove a complete valid example for each event family with the pinned schemas and real preparation replay. Verify exact movement and balance effects, rejection of excess shares, mismatched successor, unsupported partial operations, stale and foreign revisions, contradictory event order, invalid dates and malformed inputs. Document the T34 evidence, confirmation and T77 handoff. No unapproved writes.
- [ ] Reject a proposed vesting start or acceleration when the same security has an already approved retirement on that date, regardless of lexical IDs, including multi-source retirements. Test the approved transfer and cancellation of ten unvested shares with a proposed four-share acceleration, both orderings and a valid independent control. Preserve the existing event-by-event checks for retirements inside a draft.
- [ ] For a recorded fixed-share conversion trigger require the sum of all resulting stock quantities to agree exactly with the selected fixed amount. Test five shares against a six-share result, a matching single or split issuance and decimal precision. Reject unsupported ambiguous cases. Preserve exact principal and all earlier lifecycle regressions. No arithmetic in web code.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate the T34 transaction construction and exact replay tests from the accessible forms and browser workflow.

- in_progress — Assigned the server-only lifecycle builders. Use existing T69, T77 and T111 contracts. Keep all arithmetic in the equity engine and defer form wiring to T34.

- in_review — PR #198 at b1e154b. Hosted run 49504343327 passed. Fresh independent review assigned.

- changes_requested — PR #198 round 1 requires same-day award order, trigger windows and intermediate vesting checks.

- changes_requested — Assigned all three replay fixes and counterexample tests on b1e154b.

- in_review — PR #198 at cc31f8d. Hosted run 49508957330 passed. Independent review 2 assigned. Check proposed order, trigger date boundaries and intermediate vesting.

- changes_requested — Round 2 verified all three initial fixes. Queued a second fix for hidden competing schedules on accelerated successors and early exercise stock retired within one draft.

- changes_requested — Fix 2 assigned at cc31f8d. Check vesting after proposed actions and stock-producing exercises even when final positions disappear.

- in_review — PR #198 at 5c0e2c5. Hosted run 49513139390 passed. Independent review 3 assigned. Check prior fixes and whether an existing same-day retirement can hide an unsupported backdated vesting action.

- changes_requested — Review 3. Orchestrator decision after reading the full diff — The checkpoint includes every approved event at the cutoff, so a retired lot can disappear before its vesting result is checked. Reject ambiguous proposals when an approved retirement consumes that lot on the same date. Preserve valid earlier dates and independent lots.

- changes_requested — Revised task assigned on 5c0e2c5. Reject ambiguous same-day retirements already in the approved snapshot.

- in_review — PR #198 at 2bb0af1. Hosted run 49516871925 passed. Independent review 4 assigned. Check approved same-day retirements and all earlier fixes.

- changes_requested — Review 4. Orchestrator decision after reading the full diff — The full conversion path verifies principal and resolves issuance IDs but does not check the share total for a fixed-amount trigger. Perform this check in the internal convertible replay so T69 preparation, approval and execution share the same result.

- changes_requested — Revised task assigned on 2bb0af1. Reconcile fixed conversion quantities inside the engine. T31 retains public API ownership.

- in_review — PR #198 at bc057b1. Hosted run 49520530220 passed. Independent round 5 assigned. Exact aggregate fixed conversion quantity and ambiguous settlements covered in engine and proposal tests.

- in_review — APPROVE. Hosted run 49520530220 passed. Round 5 verified dated lifecycle replay, intermediate vesting and exact fixed-amount settlement. T129 tracks successor rights before T34.

- done — PR #198 squash-merged at 8a19467. Round 5 verified dated lifecycle replay, intermediate vesting and exact fixed-amount settlement. T129 tracks successor rights before T34.
