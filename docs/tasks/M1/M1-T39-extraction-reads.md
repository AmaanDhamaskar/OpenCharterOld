# M1-T39 Audited extraction reads and authorized search candidates

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T39-extraction-reads |
| Base | milestone/M1 |
| Depends on | T13 |
| Requirements | REC-4, REC-5, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T14 and T15 scoped access to stored derivatives with human authority. Follow decision 0010.

## Scope

SQL migration after T13, role tests and read contract. No worker, UI or new storage without coordination.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Only the worker can request encrypted derivatives. Recheck the tenant, current actor and exact version, enforce nonprivileged status and audit before releasing the requested material. Provide bounded review and search reads with safe status handling and no direct service table grants.
- [ ] List eligible candidates with stable keyset paging before reading any text. Never expose privileged titles, identifiers, counts, snippets or results, even to admins. Reauthorize each selected item under current permissions. Bound payloads. Include access to historical versions for citations.
- [ ] Test all roles, multiple pages, mismatched and revoked identity, stale permissions between listing and reading, version confusion and audit failure. Document RPC arguments, paging, responses and errors for T14 and T15.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T13.

- todo — Use separately bounded reads for large results, including historical decisions. See [decision 0011](../../decisions/0011-term-decisions.md).

- todo — Read up to 128 decisions for the exact version together, separately from large derivatives. T13 applies a 16 KiB limit per decision.

- in_progress — Executor assigned the next migration after T13. Serve scoped status, auditable derivative and decision reads and keyset search candidates. Separate reads must fit T31 bounds.

- in_review — PR #55 at e86e1b8. Fresh independent review assigned. The new T53 task handles worker transport on behalf of T14 and T15.

- in_review — APPROVE. Hosted run 49087076289 passed. Both local runs passed 748 tests and the isolated Supabase migration and role checks across all 14 suites.

- done — PR #55 squash-merged. T53 supplies the RPC client and updates the transport owner in docs/extraction-reads.md.
