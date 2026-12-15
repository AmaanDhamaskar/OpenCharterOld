# M2-T92 Reject rolled-back worker write receipts

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T92-worker-write-receipts |
| Base | milestone/M2 |
| Depends on | T68, T88 |
| Requirements | EQ-1, EQ-2, EQ-4, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Ensure the worker only acknowledges successful proposal and posting writes under the supported PostgREST transaction settings.

## Scope

Only apps/worker/src/equity-rpc-transport.ts, directly related worker RPC tests and docs/equity-worker-rpc.md. Keep the public contracts and credentials unchanged. No registration, schema or permission changes.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Treat a response indicating rollback or conflicting transaction outcomes as unconfirmed even when its JSON is a valid receipt. Check combined and repeated fields. Preserve supported scalar response headers and normal commit responses. Keep bounded deadlines and exact read-only recovery. Never retry a write implicitly.
- [ ] Cover both writes through the worker adapter using realistic PostgREST scalar headers, rollback responses and positive cases. Document required deployment commit mode, how to verify it before use and why a forced silent rollback is unsupported. Avoid claiming that an absent preference alone proves durability.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T78 review identified PostgREST rollback responses. The T68 worker transport also accepts those responses. Correct before activation.

- in_progress — Executor assigned PostgREST rollback and ambiguous worker write receipt handling. Keep normal scalar responses and read-only receipt recovery working.

- in_progress — PR #165 at 18483dd. Hosted verification running for scalar responses and transaction outcomes.

- in_review — PR #165 at 18483dd. Hosted run 49459803615 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49459803615 passed. Verified both writes reject explicit rollback and conflicting preferences without retry. T28 retains gateway verification and independent readback before activation.

- done — PR #165 squash-merged at b838514. Verified both writes reject explicit rollback and conflicting preferences without retry. T28 retains gateway verification and independent readback before activation.
