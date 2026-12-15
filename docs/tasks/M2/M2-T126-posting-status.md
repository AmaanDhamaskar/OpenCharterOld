# M2-T126 Recover an exact historical posting without execution

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T126-posting-status |
| Base | milestone/M2 |
| Depends on | T23, T56, T67, T78, T88, T115, T116, T122 |
| Requirements | EQ-1, EQ-2, EQ-4, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Let the original approving administrator check a lost posting acknowledgement. T67 confirms only a recorded choice. Sending execute_approved could carry out an unconsumed approval, so status checks need their own read operation.

## Scope

One additive 03700 migration, rollback-only SQL tests, server-only web status reader and tests under apps/web/lib/equity, docs/equity-posting-status.md. Do not change existing SQL, worker routes, posting policy, decision functions, UI or package exports.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Provide a read-only authenticated RPC returning only the existing T23 receipt fields for a committed posting. Derive the caller from strict active non-anonymous Auth. Require the same current original administrator grant and company, exact request, approval, decision actor, batch and review digests, intent and prior revision. Match journal, decision and proposal in one snapshot. Work after the ledger advances. No table grants, service credential, direct writes or call to a write function.
- [ ] Require the original session, current workspace and exact grant in server code, with T67 transport protections and final T122 checks. Reuse exact T56 receipt validation. Treat absence, cancellation, malformed or mismatched results and changed authority as unconfirmed. No automatic retry or execution. Exercise real read privileges including another administrator, replaced or disabled user, anonymous or foreign actor, unposted approval, changed identifiers and later postings. Verify no side effects including after a lookup against a valid unconsumed approval. Test transport and denial paths.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T78 can confirm approval while the posting response is still missing. A status read must never execute an unconsumed approval.

- in_progress — Assigned 03700 and the authenticated web status check after T116. Reserve the migration sequence and review transport. No operation may consume an approval.

- in_review — PR #206 at 2131ba0. Hosted run 49513308090 passed. Fresh independent review assigned.

- changes_requested — Round 1 requires isolated SQL coverage for a changed membership version with the same administrator role and membership ID. Fix 1 queued.

- changes_requested — Fix 1 assigned at 2131ba0. Test old and new versions of an unchanged administrator membership UUID with rollback-only fixtures.

- in_review — PR #206 at 3526320. Hosted run 49516234517 passed. Independent review 2 assigned. Verify old and changed versions of the same administrator grant against a historical posting.

- in_review — APPROVE. Hosted run 49516234517 passed. Round 2 verified 03700 read-only posting status. Old and changed versions of the same administrator grant cannot recover the original receipt. Unconsumed approvals remain untouched.

- done — PR #206 squash-merged at 3d929b7. Round 2 verified 03700 read-only posting status. Old and changed versions of the same administrator grant cannot recover the original receipt. Unconsumed approvals remain untouched.
