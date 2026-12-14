# M1-T60 Seal and verify source-bound human review values

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T60-decision-payloads |
| Base | milestone/M1 |
| Depends on | T04, T13, T43, T53 |
| Requirements | REC-5, REC-6, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Keep the immutable decision payload checks independent of T14’s handler and transport logic. Follow [the decision contract](../../term-decisions.md) and [decision 0011](../../decisions/0011-term-decisions.md).

## Scope

New internal worker document decision helpers and tests, plus docs/term-decisions.md. Reuse T43 encryption and the approved T04 proposal type. No public exports, T50 files, service calls, database, handler, startup, UI or signing package edits.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use a trusted company key, T43 context and the ordered original proposal array already validated by T50 in T14. Select the proposal only by the context index. Accept an explicit confirm, correct or dismiss action with a correction only for correct. Store the complete original proposal plus reviewedValue. Preserve the exact original for confirm, null for dismiss and a bounded, nonblank human value for correct. Keep dates valid and monetary corrections exact as strings. Document field formats for T17 and enforce 512 UTF-16 units and 16 KiB serialized bytes. Keep untrusted corrections separate from citation identity.
- [ ] On read authenticate against the exact context, require unambiguous strict UTF-8 JSON and compare the complete original proposal with the one at that index. Reject mismatches, wrong action semantics, invalid indices, malformed corrections, oversized data and altered envelopes without exposing raw data. Clear owned sensitive buffers and document caller responsibility for key cleanup. Test all actions, historical evidence, context substitution, Unicode and limits. Document the T14 integration boundary. T14 owns verified authority, auditing, RPC calls, decision ID creation, and source validation before using these helpers.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T04, T13, T43, T53.

- in_progress — Executor assigned authenticated decision payloads for T14. Keep T50 independent and preserve the actor and source binding.

- in_review — PR #70 at 59f8bb3. Fresh independent review assigned.

- changes_requested — First fix assigned for the signed-zero offset round trip. Treat a verified offset of minus zero as the same position as zero, without loosening other context or proposal comparisons.

- in_review — PR #70 at 464a3e2. Round 2 assigned for decision round trips with signed zero and exact numeric locators in authenticated evidence.

- in_review — APPROVE. Hosted run 49141652238 passed. Round 2 confirmed the signed-zero round trip with T50 and exact locator rejection. Queue the merge behind T47 or T67 for protected callback handling.

- done — PR #70 squash-merged. T14 must authenticate the source, enforce authority and clear its company key after use.
