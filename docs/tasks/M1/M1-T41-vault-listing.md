# M1-T41 User-scoped vault and version queries

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T41-vault-listing |
| Base | milestone/M1 |
| Depends on | T01, T06, T24, T28 |
| Requirements | REC-3, REC-4, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Provide the server-side metadata reader for T16 using the user’s verified session. Keep privileged documents visible only to the authorized roles in the appropriate workspace. Read the catalog, tags and matching revision consistently.

## Scope

apps/web/lib/vault internal listing and version query modules, unit tests and new query documentation. No changes to the workspace shell, shared exports, worker, migrations or mutations. Follow docs/vault-storage.md.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Support bounded, deterministically paginated lists, folder filters, selected document and version history with exact identities, metadata revisions and current head for stale edit checks. Use explicit columns, trusted company filters and the caller’s live RLS session. Never retrieve file bytes, keys or encrypted payloads. No caching or cross-user reuse.
- [ ] Validate parameters and returned rows. Test scope isolation, missing or inaccessible documents, bad and mismatched responses, ordering, page boundaries and safe failures. Provide a documented internal interface for T16 and T19. Include a synthetic local integration check of actual PostgREST query shapes when possible.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Split read-only server queries from T16. Independent of T32 UI and T09 worker registration.

- in_progress — Executor assigned bounded server metadata reads for T16. Use the T28 verified session without introducing service credentials or shared cache.

- in_review — PR #48 at d200672. Independent review assigned for tenant and privilege checks, pagination and revision consistency. Disposable PostgREST v16.6 verified the query shapes and denials.

- changes_requested — Round 1. First fix executor assigned to request UTC responses from PostgREST, preserve microsecond ordering and reject year-zero cursors before any data request. Hosted run 49074595403 passed.

- in_review — PR #48 at e852d28. Fresh second review assigned. A disposable non-UTC database returned UTC data with exact microsecond paging and denied unauthorized access.

- in_review — APPROVE. Hosted run 49077263638 passed. The reviewer passed 644 unit tests and checked a disposable non-UTC PostgREST v16.6 database with live RLS, exact paging and synthetic sessions.

- done — PR #48 squash-merged. T16 and T19 can use the scoped metadata reader. The server requests UTC without losing microseconds.
