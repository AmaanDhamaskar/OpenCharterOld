# M2-T22 Record immutable Equity proposals and explicit admin decisions

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T22-approval-requests |
| Base | milestone/M2 |
| Depends on | T04, T06, T47 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Implement the decision half of the proposal and decision journal using the immutable native batches and imports from T47.

## Scope

One new migration after T47 with tests and docs/equity-approvals.md. No ledger writes, raw browser inserts or generic execution RPC.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Bind each decision to the exact immutable T47 request, tenant, verified proposer and grant, operation, expected revision and full review digest. Record the approver identity, grant id and version, decision and time. Keep all requests separate from the approved ledger. Use a fresh authenticated admin decision against the exact content with explicit approve or reject. Reject unauthorized decisions, stale input, mismatched digest, replacement, duplicate and replay. Audit without payloads.
- [ ] Test policies for every role and operation, cross-tenant denial, malformed inputs, changed authority, and transaction rollback on audit failure. Harden privileges, search paths and direct access. Preserve actor and evidence for later consumption by T23.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T04, T06.

- todo — T47 owns the immutable proposal. Implement only explicit approval and rejection with verified current authority. T48 owns read operations.

- in_progress — Sole migration executor assigned after T47. Require explicit authorized human approval or rejection of the exact review digest. Serialize against grant and ledger changes. No posting.

- in_review — PR #112 at 198a2ab. Fresh independent review assigned.

- changes_requested — Round 1 found contention on the company row before authorization and no concurrency proof of the grant and revision rechecks.

- changes_requested — Fix 1 assigned. Check the exact admin grant before the company lock and again under lock. Add scoped local concurrency tests of both rechecks and foreign denial on a disposable database.

- in_review — PR #112 at 35f5c96. Fix 1 checks admin before locking and after waiting. Isolated races exercise foreign denial and grant and revision changes. Independent second review assigned.

- in_review — APPROVE. Hosted run 49275144051 passed. 18 rollback suites and disposable races passed. Independent rerun verified authorization before lock wait and both grant and revision checks.

- done — PR #112 squash-merged. One explicit admin decision per proposal with exact digest and grant versions. Decision and audit commit together.
