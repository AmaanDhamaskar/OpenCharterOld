# M2-T48 Retrieve exact Equity review and execution inputs

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T48-proposal-read |
| Base | milestone/M2 |
| Depends on | T22 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, ROLE-3 |
| Security-sensitive | yes |

## Goal

Let the human reviewer inspect the exact pending proposal and the worker reload a decided request for independent validation.

## Scope

One migration after T22, trusted read operations, SQL tests and docs/equity-review-data.md. No posting, decision, raw table access or browser service credentials.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Return a bounded list of pending proposals and individual details for the current authorized company admin, limited to the exact actor and current grant. Include request, batch and review digests, revision, source and evidence needed for an informed decision. Support a scoped worker read of the exact approved objects with decision identity and grant versions before T23. Do not expose rejected, replaced or wrong-tenant requests for execution. Fail closed on stale state.
- [ ] Test revoked and reinstated access, wrong role, wrong tenant and identifier, stale revision, unauthorized worker calls, incomplete results and valid multi-object reads. Preserve the private journal boundary and use safe diagnostics.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T22.

- in_progress — Sole migration executor assigned scoped admin proposal and decision retrieval plus approved worker reads. Check exact current authority, distinguish a recoverable decision from an executable proposal, and protect the private journal.

- in_review — PR #118 at 643520b. Fresh independent review assigned.

- changes_requested — Round 1 found gaps proving the worker-only execution privilege and refusal of stale transaction isolation.

- changes_requested — Fix 1 assigned. Add precise execution privilege regressions, demonstrate denial at repeatable read using a disposable test, and document uncached POST calls. T58 separately protects grant version uniqueness.

- in_review — PR #118 at d56aac0. Fix 1 checks direct execution privileges and denies identical calls under repeatable read. Independent second review assigned.

- in_review — APPROVE. Hosted run 49283010187 passed. Independently reran the isolated races and transaction isolation checks. An authorized list succeeds at READ COMMITTED and fails at REPEATABLE READ.

- done — PR #118 squash-merged. Admin list and detail, original decision receipt and worker-only execution read verified. T58 enforces grant version uniqueness.
