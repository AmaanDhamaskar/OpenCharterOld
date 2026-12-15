# M2-T102 Store immutable private scenarios at an exact ledger revision

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T102-private-scenarios |
| Base | milestone/M2 |
| Depends on | T04, T23, T24, T58, T88 |
| Requirements | EQ-15, EQ-16, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Provide a company-scoped store for named private simulations before T43 adds explicit internal sharing. Keep the source ledger separate and read-only.

## Scope

One new migration after 02900, rollback-only role and isolation tests, docs/private-scenarios.md. Follow decision 0013. No sharing, UI, worker implementation, engine changes or ownership arithmetic.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Store a bounded, versioned envelope of simulation inputs validated by the trusted worker, an exact source ledger revision, owner grant, name and immutable identity. Use an exact revision reference to the append-only ledger for replay. Never copy a ledger into scenario storage. Do not accept simulation outputs as authority. Document the worker validation and replay contract for T40 and T44.
- [ ] Limit creation to the worker after verifying the human caller. Recheck that exact active user, grant, company, current T04 manage permission and revision under lock. Allow authorized owners to list and reopen only their own copies with current scope. Preserve access to earlier saved revisions when a new posting arrives. Keep all rows under tested RLS and deny direct table access. Audit creation and reads without sensitive contents.
- [ ] Exercise every operation and role, grant replacement, cross-user and cross-company isolation, stale source on save, duplicate or changed inputs, malformed envelopes, lost access, strict non-anonymous identity and audit coverage. Prove no ledger changes or unapproved disclosure. Use only disposable local database tests.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate private persistence from T43 share approvals. The payload contract is versioned independently of T40.

- in_progress — Sole migration executor assigned private storage and audited reads. T43 owns sharing separately.

- in_review — PR #176 at 85d55fa. Hosted run 49476423310 passed. Fresh independent review assigned.

- changes_requested — Round 1 needs independent RLS and append-only test coverage. Table privilege denials alone mask missing controls.

- changes_requested — Fix 1 assigned. Prove RLS independently with temporary privileges and policy checks. Exercise owner update and delete denials. Verify the enabled BEFORE TRUNCATE binding to the same unconditional 55000 trigger via catalog assertions without issuing TRUNCATE, per the autonomous instructions.

- in_review — PR #176 at d030905. Hosted run 49479353221 passed. Round 2 assigned to verify role grants, independent RLS coverage and append-only mutation safeguards.

- in_review — APPROVE. Hosted run 49479353221 passed. Round 2 verified locked worker saves, private audited reads, four independent RLS checks and the append-only guard in 03000.

- done — PR #176 squash-merged at 8af3317. Round 2 verified locked worker saves, private audited reads, four independent RLS checks and the append-only guard in 03000.
