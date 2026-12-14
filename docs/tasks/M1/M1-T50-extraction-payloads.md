# M1-T50 Canonical page and proposal validation for storage and review

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T50-extraction-payloads |
| Base | milestone/M1 |
| Depends on | T04, T38 |
| Requirements | REC-4, REC-5, REC-6 |
| Security-sensitive | yes |

## Goal

Define one internal validation layer for T12 to persist and T14 to open the exact immutable page and proposal arrays in [the extraction contract](../../extraction-jobs.md).

## Scope

New internal worker document payload validation files and tests with directly related docs. Reuse T04 validation. No public exports, edits to scalar grammar, migrations, network calls, encryption, scheduler or UI.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Validate ordered one-based consecutive pages, count and text status under T08 and T04 limits. Require exact, bounded UTF-8 JSON inputs on reading, with no truncation, and use strict object shapes. Validate the original array of proposals against those pages, including complete normalized values, UTF-16 offsets, original text, duplicates, stable ordering and counts. Reject mismatches without changing any decision index. Keep scans proposal-free.
- [ ] Expose bounded serialization and reading helpers for T12 and T14, and support a text-only read for T15. A worker must verify authenticated decryption separately. Keep errors independent of document content. Test round trips with repeated text and astral characters, invalid encodings and shapes, truncated or oversized inputs, malformed spans, noncanonical values, changed ordering, duplicate proposals, empty pages and maximum counts. Document any tighter limits if required by T04.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T04, T38.

- in_progress — Executor assigned strict encrypted payload serialization and opening checks. Reuse the approved T04 response and citation rules without silently changing order or indices.

- in_review — PR #69 at 85e7c5d. Fresh independent review assigned.

- changes_requested — First fix assigned. Permit the shared internal proposals-json.ts parser and T04 regression tests to reject fractional locator tokens before rounding for both stored and model responses. Preserve quoted numbers, duplicate-key rejection and all scalar rules.

- in_review — PR #69 at 57a717b. Round 2 assigned to verify numeric locators in both model and stored proposal paths, including exact values and underflow.

- in_review — APPROVE. Hosted run 49138634837 passed. Round 2 passed 1,686 tests. The reviewer checked 11,700 numeric tokens against an independent integer reference.

- done — PR #69 squash-merged. Use the bounded readers for T12, T14 and T15. Verify authenticated decryption before opening stored values.
