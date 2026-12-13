# M1-T35 Document metadata worker handler

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T35-vault-catalog |
| Base | milestone/M1 |
| Depends on | T07, T24, T31 |
| Requirements | REC-3, REC-4, REC-6, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Connect the authorized metadata edit procedure to a strict worker operation. T09 registers the handler.

## Scope

apps/worker/src/documents/catalog*.ts, service-rpc.ts allowlist and tests, docs/vault-catalog.md and the extensions section in docs/vault-rpc.md. No uploads, download handlers, bootstrap, web or SQL changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use defineVaultHandler, the scoped T31 client and the approved T24 procedure. Require a document, expected head, exact metadata revision, title, folder and tags. Derive the actor and company from T07. No permission, privilege or scope changes. Validate both the operation and the returned catalog projection with strict schemas, including all IDs and normalized fields.
- [ ] Test normalized, duplicate, stale, unchanged, unauthorized, malformed, oversized and cross-tenant cases, error mapping and cancellation with synthetic fixtures. Verify scope arguments and strict results through the existing loopback client. Document the exact payload and safe responses for T16.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T07, T24, T31.

- in_progress — Executor assigned the T24 RPC allowlist extension and metadata edit handler. T34 works independently on downloads.

- in_review — PR #42 at 16cd00e. Fresh independent review of T24 worker contract, allowlist and normalized metadata assigned.

- changes_requested — Round 1. First fix executor assigned to preserve database-valid titles during edits. Keep encoding and size limits and cover the collation difference. Hosted run 49063427568 passed.

- in_review — PR #42 at 4fcfed2. Fresh second review assigned to check database-compatible title preservation and rejection handling.

- in_review — APPROVE. Hosted run 49068949930 passed. The reviewer passed 572 unit tests and verified title preservation and rejection handling.

- done — PR #42 squash-merged. Scoped catalog updates are ready for T09 registration. T16 will use the documented payload.
