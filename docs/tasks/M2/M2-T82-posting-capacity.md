# M2-T82 Check cumulative ledger read and export capacity before posting

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T82-posting-capacity |
| Base | milestone/M2 |
| Depends on | T13, T15, T23, T59, T66 |
| Requirements | EQ-1, EQ-2, EQ-4, REC-8, REC-9 |
| Security-sensitive | yes |

## Goal

Prevent a proposal from stranding an approved ledger beyond the reader, validation or export limits. Give T69 a bounded check it can run identically for web and worker.

## Scope

Internal Node-only packages/equity capacity helper, related tests and docs/equity-capacity.md. May share the internal T59 JSONB encoder without changing its behavior. No authorization, I/O, SQL, engine arithmetic or package export changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use the authorized T66 snapshot and exact proposed ordered objects with source, revision and import context. Require an initial issuer once and one initial import at most. Check the complete resulting collection against T15 input bounds, T23 row and byte accounting with the T25 projection and exact revision and position sizes, and actual T13 re-encoding and validation. Preserve OCF values, order within collections and manifest comments. For native additions following an import account for retained metadata even when only T53 can read it. Use a documented safe bound if needed. Keep checks pure with explicit dates, fixed errors and no clock or database access. Leave reference and transaction replay and evidence validation to T69.
- [ ] Cover empty, native and imported ledgers, incremental batches, substituted source or revisions, decimal strings, control characters, UTF-8, 250-row pages, repeated long IDs in the projection, inclusive and over-limit inputs and order independence where applicable. Cross-check byte totals independently against PostgreSQL row_to_json or an equivalent verified fixture. Verify Lumen re-export and a later native addition.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T13, T15, T23, T59, T66.

- in_progress — Executor assigned internal cumulative limits for T69, including PostgreSQL row bytes, T15 collection guard, manifest preservation and validated re-export. No package API change.

- in_review — PR #151 at 5c8acdc. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49352008420 passed. Independent PostgreSQL byte verification across pages and 16 MiB. 65,536-byte import context round-tripped after append, 65,537 bytes denied.

- done — PR #151 squash-merged. Capacity approved. T69 checks full replay and T31 uses whole-second UTC after native additions. Conservative reserve for retained comments.
