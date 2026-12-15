# M2-T96 Authorize private worker replay for one verified holder

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T96-holder-replay-authority |
| Base | milestone/M2 |
| Depends on | T23, T24, T81, T88 |
| Requirements | EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Supply the private worker with the authorized inputs for T20 replay and a final authorization check. A user without Equity scope must never obtain raw OCF inputs. T38 will calculate in the worker and project only that holder’s own positions.

## Scope

One new migration after 02800, role and isolation tests, local rollback-only concurrency tests if needed, docs/holder-replay.md. Reuse T81 and T88. No direct table grants, document access, new ledger writes, UI, worker code, ownership arithmetic or changes to earlier migrations.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Use a service-only, tenant-scoped read boundary for the trusted worker after it has verified the caller's bearer and exact grant. Follow docs/holder-mapping.md T38 authorization contract, including current verified non-anonymous Auth and grant checks, one live mapping and exact posted stakeholder row in the same snapshot as access. Require their exact identities and reject stale, revoked, replaced and foreign bindings. Never let an authenticated or anonymous caller invoke the worker-only function or read additional ledger rows.
- [ ] Return only the bounded ordered inputs the worker needs for deterministic T20 replay in one company and the selected stakeholder identity. Bind completeness to an exact ledger head and count, including on any pages. No approvals, document contents, unrelated history metadata or general search. Provide an exact final authority and head check before releasing the projection, following T81's lock order and fresh checks. Document the worker verification, internal-only data and final recheck contract. Keep any document authorization separate.
- [ ] Test privileges and denials for every role, including non-Equity holders, missing and unverified identities, direct reads, foreign, stale and replaced mappings and grants, revocation, changed head, transaction isolation, completeness and concurrent changes. No production, remote reset or destructive operations.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Split the SQL boundary from T38 so replay can stay in packages/equity and raw inputs stay inside the worker.

- in_progress — Assigned the service-only SQL read boundary. No holder-facing ledger grant or document access.

- in_review — PR #169 at 88c8e5c. Hosted run 49466528091 passed. Fresh independent review assigned.

- changes_requested — Add an isolated concurrent ledger posting race covering the final authorization under the company lock.

- changes_requested — Fix 1 assigned for stale revision rejection after the concurrent posting commits. Preserve all other races.

- in_review — PR #169 at 5806e1f. Hosted run 49468513184 passed. Round 2 assigned to verify the concurrent posting test.

- in_review — APPROVE. Hosted run 49468513184 passed. Round 2 verified the locked company and holder checks, concurrent posting denial and fresh snapshot confirmation in 02900.

- done — PR #169 squash-merged at 27e86e4. Round 2 verified the locked company and holder checks, concurrent posting denial and fresh snapshot confirmation in 02900.
