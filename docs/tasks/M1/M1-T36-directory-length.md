# M1-T36 Align directory input length with SQL and documentation

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T36-directory-length |
| Base | milestone/M1 |
| Depends on | T03, T26 |
| Requirements | REC-1, REC-2 |
| Security-sensitive | no |

## Goal

The raw name and leadership title limit is 1,024 UTF-16 units before normalization. I confirmed that the pinned Zod max currently counts Unicode code points, so 1,023 spaces and one supplementary character are accepted by core at 1,025 units even though the directory RPC rejects them.

## Scope

packages/core/src/company-record.ts and company-record.test.ts only. No public API, stored format, normalization or migration changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Explicitly enforce the raw code-unit limit on every input using the shared editable name schema. Keep stored names capped at 200 code points as before.
- [ ] Test person, organization and role title input at both 1,024 and 1,025 UTF-16 units where canonicalization would produce a valid short string. Cover supplementary characters and retain the existing whitespace and NFC behavior.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Queue this regression fix before T19. SQL already applies the documented UTF-16 limit.

- in_progress — Executor assigned to match T26 Unicode input bounds without changing normalized stored names.

- in_review — PR #40 at faa0113. Fresh reviewer assigned to verify agreement with SQL and the stored name limit.

- in_review — APPROVE. Hosted run 49058283250 passed. Reviewer passed 485 enabled unit tests and checked both Unicode length boundaries.

- done — PR #40 squash-merged. The editable schemas enforce 1,024 UTF-16 units before normalization and 200 code points after.
