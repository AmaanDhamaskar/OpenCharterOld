# M2-T23 Commit one approved and validated OCF batch atomically

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T23-atomic-posting |
| Base | milestone/M2 |
| Depends on | T22, T48, T25, T56, T58 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, EQ-11, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Add the only trusted posting operation for T06 storage. Give it no browser execution grant.

## Scope

One new migration, database tests, race harness and docs/equity-posting.md. No opening of direct writes, secret handling or equity arithmetic.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Require a worker-authenticated call after validation. Bind to one approved immutable request, company, actor, exact batch, expected prior revision and digest. Lock and recheck the original current approver’s authority, proposer scope, grant and version before executing. Reject altered, stale or rejected requests. Persist posting, OCF objects in order, corresponding audit and event evidence, and consumption as one transaction. Make safe retries deterministic.
- [ ] Test anonymous, all roles and direct service writes, cross-company payloads, stale authority, duplicate IDs, rejected approval, replay, simultaneous approval consumption and injected failure of history or audit. Show that failed batches leave no partial state. Use only isolated local races.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T22.

- todo — Run after proposal lookup and approval. Revalidate the complete approved proposal in the worker before posting.

- todo — Preserve T25 readability. Check the cumulative 5,000-row and 16 MiB limits under the posting lock, including projected row overhead. Prove oversized writes cannot make the approved ledger unreadable.

- todo — Keep execution receipts compatible with T56 while retaining the T25 limits and atomicity requirements.

- todo — Require the non-repeating grant version before consuming any approval. Preserve T25 capacity constraints and T56 receipts.

- in_progress — Sole migration executor assigned atomic posting. Recheck approved identities and capacity under lock, consume once, permit safe receipt recovery. Include T56 receipt, T25 cumulative page bounds and rollback and race tests.

- in_review — PR #133 at 4867776. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49308207897 passed. All 20 SQL suites passed. Independent races verified single consumption, stale grant denial and exact receipt recovery.

- done — PR #133 squash-merged. One approved proposal per posting. T24 binds the instrument and consent versions. T27 must revalidate at the worker.
