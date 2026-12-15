# M2-T47 Store immutable validated Equity proposals

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T47-proposal-storage |
| Base | milestone/M2 |
| Depends on | T04, T06 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Isolate the request half of T22. Persist exact worker-validated proposals independently of approval and ledger posting.

## Scope

One migration after T06, matching role and invariant tests, docs/equity-proposals.md. No decision or ledger writes, raw client writes or anonymous access. T22 owns the decision journal and T48 owns review retrieval.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Record one immutable proposal per company and submission identity through a restricted worker-only operation. Require a verified current proposer with T04 permission, exact membership id and version, expected prior ledger revision, operation, ordered OCF objects, separate linked evidence and import context as applicable. Match T06 batch digest semantics. Bind all review-relevant fields to an additional immutable review digest. Bound inputs, document the worker trust boundary, and allow no direct writes. Reject stale or contradictory submissions and preserve identity on safe retries.
- [ ] Keep proposal payloads private. Record history and audit without contents. Test grants and RLS for all roles and operations, cross-company and stale authority denial, malformed or oversized requests, exact binding, replay and atomic rollback. Use the existing membership and journal conventions and leave the ledger unchanged.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T04, T06.

- in_progress — Sole migration assignment after T06. Bind worker-validated proposals and source evidence immutably to the verified grant and ledger revision. No decisions or posting.

- in_review — PR #107 at d38bdff. Fresh independent review assigned.

- changes_requested — PR #107 round 1 found a positive SQL fixture missing issuer fields and linked class and stakeholder. T05 independently rejects the incomplete issuer.

- changes_requested — Fix 1 assigned. Verify the positive synthetic batches and complete references at both ledger heads without losing the denial or retry coverage.

- in_review — PR #107 at 79e4a52. Fix 1 completes references at both heads. Orchestrator confirmed T05 accepts all four positive objects. Independent second review assigned.

- in_review — APPROVE. Hosted run 49267770950 passed. 17 SQL suites passed in isolation. Four positive OCF objects validated at both heads.

- done — PR #107 squash-merged. Immutable worker submissions with separate review and batch digests. No approval or ledger mutation.
