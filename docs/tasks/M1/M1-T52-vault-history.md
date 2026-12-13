# M1-T52 Point-in-time document metadata and version history

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T52-vault-history |
| Base | milestone/M1 |
| Depends on | T05, T24, T38, T13, T51 |
| Requirements | REC-3, REC-4, REC-5, REC-6, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Complement T51 with scoped historical vault metadata and source locators for T22.

## Scope

Pure TypeScript under packages/core, tests and vault history documentation. Additive exports only. No database changes, UI, worker edits or decrypting document content.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Reconstruct authorized metadata, version history, tags and evidence references from the documented M1 vault events. Include extraction publication and decision references when present without recovering plaintext values or treating suggestions as decisions. Handle implicit empty tags and revision one in older creation and version events. Use T51 ordering conventions, explicit UTC cutoff and full microseconds.
- [ ] Require an explicit tenant and authorized workspace scope, with privilege excluded by default and restricted to authorized Legal histories. Validate event type, identity and links and reject mismatched, duplicate or inconsistent history. Keep the exact actor and source versions, before and after states and historical tags. Never include keys, ciphertext, bodies or digests.
- [ ] Test multiple versions, catalog revisions, equal times, historical confirmations, excluded privileges, missing events and invalid inputs with fixtures matching actual SQL. Document inputs and how T22 applies current authorization and source checks.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Rewritten scope after round 3

I read all four files at fec3531 and compared the replay to the catalog writers. The T24 trigger keeps the document update time synchronized with catalog edits. In a complete M1 stream its append uses the later of the new receipt and one microsecond after the preceding catalog event. The implementation currently accepts arbitrary later instants, which can change the historical head. Retain the existing source checks and rewrite this validation before independent review.

- [ ] For current-format appends require the exact T24 instant, including on the first append after the migration and after a metadata edit. Preserve T05 receipt equality, true wall-clock independence for extraction and decision events, and stable inter-document tie ordering.
- [ ] Test both branches of the maximum, shifted timestamps, cutoffs, microsecond precision and rollover into the next second or day. Document the timing rule. Do not recompute timestamps for display or round to milliseconds.

## Log

- todo — Wait for T05, T24, T38, T13, T51.

- in_progress — Executor assigned document event reconstruction after T51. Keep exact historical versions, tags and decision references. Exclude unauthorized scopes and privileges.

- in_review — PR #60 at adf3ae8. Fresh independent review assigned.

- changes_requested — First fix assigned for decision timestamps after clock corrections and consistent snapshot formats before and after T24. Hosted run 49099323964 passed.

- in_review — PR #60 at 3c7260e. Round 2 assigned for clock corrections and T24 transitions. Incomplete selections must stay unavailable in T58 and T22.

- changes_requested — Second fix assigned. Enforce cutoff dependencies for full streams and SQL catalog timestamp invariants. Hosted run 49104324180 passed.

- in_review — PR #60 at 800ed26. Round 3 assigned after cutoff and catalog time corrections. The executor passed 924 tests.

- changes_requested — I read the complete diff and T05 and T24 timing rules after the fix limit. Rewrite the T24 append check to match the exact catalog clock. Queued for the next executor slot. Hosted run 49109490248 passed.

- changes_requested — Executor assigned to match T24’s exact append time. Retain cutoff and clock correction protections.

- in_review — PR #60 at 4f240ea. Round 4 assigned for the complete replay, including exact append time and microsecond rollover. The executor passed 928 tests.

- in_review — APPROVE. Hosted run 49114292632 passed. 928 tests passed. Independent review confirmed exact T05 and T24 clock rules, rollover and incomplete history rejection.

- done — PR #60 squash-merged. T58 can replay authorized catalog and evidence metadata. T22 must recheck exact source links before display.
