# M1-T09 Worker encryption, storage and audited version retrieval

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | in_review |
| Branch | task/M1-T09-vault-service |
| Base | milestone/M1 |
| Depends on | T05, T06, T07, T08, T24, T31, T34, T35 |
| Requirements | REC-3, REC-4, ROLE-3, ROLE-4, ROLE-5, ADM-2 |
| Security-sensitive | yes |

## Goal

Wire the worker document handler to the shared crypto and verified SQL APIs.

## Scope

apps/worker vault handlers, registration, relevant package dependencies and generated lockfile. No database migrations or web UI.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Validate upload content against T08 restrictions. Derive tenant and actor from T07. Initialize or unwrap exactly one company key through T05, encrypt and persist the original with a digest and authenticated identity, support a new document or version. Prevent forged metadata, key substitution and stale concurrent writes.
- [ ] Use T24 for scoped metadata and tag edits. Use T06 for authorized audited retrieval, verify digest and authentication before exposing data. Never send plaintext or keys to unrelated callers or logs. Test with synthetic bytes, changed authorization, data corruption, version ordering and idempotent retries. Keep slow conversion work out of the request.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Cancellation integration after round 2

The reviewed T08 and T25 components lack a caller cancellation parameter. Extend their internal interfaces only as needed to thread an optional AbortSignal through inspection and conversion into the existing sandbox cleanup path. Preserve the fixed error model and all runtime restrictions. Use the upload request signal in T09 and document the optional argument for the T12 processor. Cover cancellation before startup, during active execution, cleanup and zero persistence on an interrupted inspection. Verify the real sandbox and converter integration suites as well as the worker suite.

## Log

- todo — Wait for T05, T06, T07, T08, T24.

- todo — Use T31 for authenticated worker RPC requests. Add the T24 operation to its allowlist at integration and supply strict operation schemas.

- todo — The T34 download and T35 metadata handlers have separate security reviews. Reuse both and their schemas. T09 owns upload, safe startup with optional configuration and registration of all three handlers. T35 adds the T24 allowlist entry. Exercise all three on the integrated worker.

- in_progress — Executor assigned upload and worker registration. Reuse T31, T34 and T35 without changing their interfaces, and T08 inspection without conversion. Include edit_vault_document_metadata in the docs/vault-rpc.md procedure list.

- in_review — PR #57 at 74cb582. Fresh independent review assigned.

- changes_requested — First fix assigned. Authorize append before classifying a predecessor conflict and preserve the locked write recheck. Review verified all three handlers against disposable PostgREST and T42. Hosted run 49090024601 passed.

- in_review — PR #57 at ba7042b. Second review assigned for the complete handlers including identical 404 responses to read-only Equity actors across predecessor cases. The executor passed 786 tests.

- changes_requested — Round 2 confirmed uniform Equity denials. Second fix queued to propagate cancellation through inspection and child cleanup. Hosted run 49095131610 passed.

- changes_requested — Second fix assigned. Extend the sandbox cancellation path to cover active inspection and verify it with the real converter and isolation tests.

- in_review — PR #57 at 7044cd1. Third review assigned after cancellation was extended to active conversion. The executor passed 93 real sandbox and conversion checks.
