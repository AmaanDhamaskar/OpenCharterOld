# M1-T58 Authorized event reads for workspace history

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T58-history-reads |
| Base | milestone/M1 |
| Depends on | T51, T52, T57 |
| Requirements | REC-6, REC-10, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Give T22 a complete and authorized view of one workspace at an explicit instant. Use T51, T52 and T57 to reconstruct only the selected workspace.

## Scope

New server-only modules and tests under apps/web/lib/history and documentation. Use existing public APIs and authenticated PostgREST reads. No UI, migrations or direct access to document contents.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Verify identity and company, workspace and role on each call. Select only the event projection for the exact tenant, authorized scope, relevant event kinds and inclusive UTC cutoff, with explicit UTC preference, no caching and deterministic ordering. Keep privilege excluded by default and permit explicit inclusion only for an authorized Legal history. Retrieve a consistent bounded result with an exact total in one snapshot. Report truncation or an unknown total as unavailable, never as an empty or partial reconstruction.
- [ ] Combine authorized timelines at microsecond resolution and preserve exact source, event and actor identifiers. Return safe failure states for mismatches, denial and malformed history. Test row caps, changed permissions, malicious responses, cross-scope data, empty results, all supported event families and stable ordering. Document bounds and T22’s separate current checks for exact links.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T51, T52, T57.

- in_progress — Executor assigned scoped timeline reads with exact count, explicit UTC and current authorization. Apply T51, T52 and T57. An incomplete selection is unavailable.

- in_review — PR #67 at b2f69d6. Fresh independent review assigned.

- changes_requested — First fix queued for a membership change across the event read. An exact count can still be filtered by temporary loss of permission. Hosted run 49124308483 passed.

- changes_requested — First fix assigned to compare membership identity and revision across a complete history snapshot. Reject temporary grant changes and preserve current denial handling.

- in_review — PR #67 at 14db7de. Round 2 assigned to verify grant replacement, partial projections and current denial handling.

- in_review — APPROVE. Hosted run 49133936863 passed. Round 2 passed 1,194 unit tests. The history reader now rejects changed membership identities and revisions across the event read.

- done — PR #67 squash-merged. T22 must reauthorize each source link and handle an unavailable or incomplete history explicitly.
