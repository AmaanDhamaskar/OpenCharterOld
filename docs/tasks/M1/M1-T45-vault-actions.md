# M1-T45 Scoped web metadata edits and original attachment downloads

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T45-vault-actions |
| Base | milestone/M1 |
| Depends on | T28, T34, T35, T41 |
| Requirements | REC-3, REC-4, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Split the web boundary for existing documents from T16. Use the T41 server-side metadata reader and the T28 client. T09 registers worker operations. T16 supplies the user controls and real integrated browser tests.

## Scope

New server-only files under apps/web/lib/vault for the catalog edit operation and apps/web/app/api/vault/download for attachment delivery, tests and directly related documentation. No workspace UI, middleware, shared exports, package changes, SQL or worker edits.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Provide an internal catalog edit helper that T16 can call from an authorized server action. Bind document, expected company, expected head, scope and revision to the displayed edit without refreshing stale input into a newer revision. Validate T35 inputs and the returned scoped receipt. Test altered IDs, stale head or revision, invalid fields, unauthorized access and safe failure handling. Do not expose credentials or service diagnostics.
- [ ] Provide a same-origin POST attachment route usable by an ordinary HTML form, with bounded, validated input, no secrets or titles in URLs and no caching. Use the verified user, T41 exact version with workspace and document, and T28 audited download. Return original bytes only on success with safe attachment name, binary media type, nosniff and no-store. No inline rendering. Validate actual size and identity. Prevent cross-origin requests and enforce the deployment origin. Exercise negative cases including malformed, oversize and streaming requests, unauthorized or wrong versions, and upstream failures.
- [ ] Use synthetic route and worker contract tests. Document exact payloads, safe results and integration instructions for T16. Verify no privileged metadata in failures. No service-role or master credentials in web code.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — T41, T34 and T35 are approved. Keep the server operations separate from the T16 interactive workspace.

- in_progress — Executor assigned the server-side metadata helper and bounded, same-origin original download route for T16.

- in_review — PR #51 at 0e692ad. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49080944376 passed. Both local runs passed 748 tests. The reviewer also checked oversized and incomplete requests through the Next.js adapter.

- done — PR #51 squash-merged. T16 connects the scoped edit helper and same-origin POST download form.
