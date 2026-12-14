# M2-T67 Load exact Equity proposals for admin review

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T67-review-reads |
| Base | milestone/M2 |
| Depends on | T25, T57, T60, T66 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, ROLE-3 |
| Security-sensitive | yes |

## Goal

Separate server-only pending queue, detail and historical decision recovery reads from T29 UI and mutation.

## Scope

Only apps/web/lib/equity review readers and tests, docs/equity-review-client.md. Use T60 contracts. No web actions, UI, SQL, service role, decision or posting commands.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Call the three authenticated T48 read operations with the exact caller bearer after verifying selected workspace and current administrator. Bind pages to expected revision and cursor, details to the exact selected summary and both digests, and recovery to the intended decision. Revalidate current authority. Recovering a receipt cannot authorize a new execution. Enforce bounded transport, deadlines, no redirects, no caching and fixed errors.
- [ ] Test continuation order, same-time proposals, wrong tenant and actor, stale grant, changed ledger, substituted or partial responses, denial, cancellation and uncertain outcomes. Verify evidence is returned only as authorized identifiers and cannot become URLs or diagnostics.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T25, T57, T60, T66.

- in_progress — Executor assigned authenticated web review reads and historical recovery. Use T60, exact admin grant and caller workspace. Isolate reusable verification for T78 without enabling decisions.

- in_review — PR #146 at e66fe87. Fresh independent review assigned.

- changes_requested — Review 1 found incorrect PostgREST error mapping and late requests after the operation deadline.

- changes_requested — Fix 1 assigned. Verify bounded PostgREST errors and check time before every dispatch and after synchronous decoding.

- in_review — PR #146 at 763651c. Second independent review assigned for deadline checks and bounded PostgREST error handling.

- changes_requested — Review 2 confirmed the error mapping fix. The session helper can still dispatch after the deadline when the timer is late.

- changes_requested — Fix 2 assigned. Permit an optional monotonic guard in web lib/auth/session.ts and lib/auth/supabase.ts for the review client's verified Auth requests. Preserve other callers and check browser regressions.

- in_review — PR #146 at ae651ce. Third independent review assigned for full read and recovery protocol, monotonic Auth guard and browser compatibility.

- in_review — APPROVE. Hosted run 49349770167 passed. 45 review client checks and 95 browser tests passed. The reviewer verified both prior findings including the pre-fetch Auth deadline.

- done — PR #146 squash-merged. Verified review reads and decision recovery. T78 owns the explicit decision and T84 applies the deadline guard to T80.
