# M1-T54 Authorized obligation reads, saves and evidence checks

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T54-obligation-operations |
| Base | milestone/M1 |
| Depends on | T20, T41 |
| Requirements | REC-6, REC-7, REC-10, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Provide server-only operations for the T21 Compliance list and manual forms. Follow [decision 0012](../../decisions/0012-manual-obligations.md) and the T20 storage contract.

## Scope

Internal modules and tests under apps/web/lib/compliance with related docs. No SQL, public exports, UI files or worker changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Require a current verified user, default company and Compliance authority on each operation. Apply tenant filters and strict Zod schemas including civil dates, cadence, source details and close state. Preserve UTC microseconds. Support exact lookup and bounded paginated listing with status filtering. Keep the membership and owner restrictions of T20 intact.
- [ ] Use T20 save and close with the exact company, ID and displayed revision bound to the action and T41 to resolve evidence in the correct tenant and scope. Check receipts. Handle stale, completed and revoked targets and suppress raw diagnostics. Never send, file or retrieve original content. Document the T21 call and form contract.
- [ ] Test create, edit, close, owner choices, forged targets, tampered versions and wrong scope, malformed rows, cross-tenant access, pagination, revocation, stale revisions and safe errors using synthetic fixtures.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T20, T41.

- in_progress — Executor assigned internal operations for the approved T20 manual obligation contract. Check current scope and precise evidence links on every operation.

- in_review — PR #59 at 907657b. Fresh independent review assigned.

- changes_requested — First fix assigned for bounded owner paging, an independent admin check and server-captured write targets. Hosted run 49097230076 passed.

- in_review — PR #59 at 22048d5. Second review assigned after the roster and admin changes. The 1,002-member regression passed. T21 will bind write targets inside server actions.

- in_review — APPROVE. Hosted run 49103238700 passed. 838 unit tests passed, including the large roster. The optional local PostgREST probe stopped during container startup. T21 covers integrated browser behavior.

- done — PR #59 squash-merged. Admin checks are independent of owner paging. T21 must use render-time action targets and verify live reads and writes.
