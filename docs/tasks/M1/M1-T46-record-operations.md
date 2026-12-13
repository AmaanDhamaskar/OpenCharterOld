# M1-T46 Company profile and appointment operations

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T46-record-operations |
| Base | milestone/M1 |
| Depends on | T03, T10, T32, T36, T37, T41 |
| Requirements | REC-1, REC-2, REC-6, ROLE-3 |
| Security-sensitive | yes |

## Goal

Separate the server data operations for T19 from the interactive forms. Follow [the record contracts](../../company-record.md).

## Scope

New internal server-only profile and appointment helpers and tests under apps/web/lib/record. Use existing auth, directory and vault APIs. No UI, changes to public exports, worker, SQL or migrations.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Read the company profile and bounded pages of current and historical appointments, with exact-ID resolution for editing and directory references. Validate projections, tenant and Record authority on every call. Support an absent profile, later pages and precise unavailable states. Resolve only authorized nonprivileged Record sources with T41.
- [ ] Create and edit the full profile and appointments through the caller’s authenticated T10 and T37 RPCs. Preserve civil dates, immutable version references and the exact displayed revision with microseconds. Use core schemas and keep untrusted fields separate from the target. Never refresh stale input onto a new revision.
- [ ] Test permitted and denied access, paging, incorrect identity or tenant, stale form saves, invalid references, malicious upstream results and safe errors. No names, tokens or raw diagnostics in URLs or logs. Document the T19 interface.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T03, T10, T32, T36, T37, T41.

- in_progress — Executor assigned server-only Record profile and appointment operations. Preserve displayed revisions, exact sources and UTC microseconds.

- in_review — PR #63 at 4ae27b7. Fresh independent review assigned.

- changes_requested — First fix assigned for edit receipt chronology, evidence-bearing revision changes and trusted server action closures. Hosted run 49108973400 passed.

- in_review — PR #63 at 6433d2b. Second review assigned for revision validation and binding to authorized render targets. The executor passed 949 unit tests.

- in_review — APPROVE. Hosted run 49112647555 passed. 949 unit tests passed. The reviewer verified exact revision checks and scoped references.

- done — PR #63 squash-merged. T19 will use server-captured company and edit targets. A save with appointment evidence must advance the revision.
