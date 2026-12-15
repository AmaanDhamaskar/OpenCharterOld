# M2-T138 Recover a proposer’s historical submission by ID

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T138-proposal-recovery |
| Base | milestone/M2 |
| Depends on | T47, T77, T115, T116, T122, T126 |
| Requirements | EQ-1, EQ-2, EQ-4, REC-1, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Resolve lost proposal acknowledgements for the original signed-in proposer after a decision or later posting removes a request from the pending queue.

## Scope

One additive 03800 migration for an authenticated read-only RPC, rollback-only SQL tests and a server-only web adapter with tests under apps/web/lib/equity, docs/equity-submission.md. No table, write operation, earlier migration edits, service credential, worker, route or UI. Keep T77 submission behavior unchanged.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Look up an exact submission UUID in one company under the current active non-anonymous original proposer and same exact live grant version with proposal rights. Verify one snapshot against the immutable request, decision and posting records. Return only minimal receipt metadata binding company, submission, intent, request, exact revision and factual state. Distinguish recorded, rejected, approved without posting and posted. Handle a stale undecided request without representing it as actionable. Never disclose the underlying source, evidence or another user’s record. No extra table grants or direct mutations.
- [ ] Bind server reads to the authenticated workspace and original bearer. Use strict bounded transport, exact identifiers and decimal revisions, no redirect, no caching, cancellation, fixed errors and a final T122 check. Treat missing, mismatching and unavailable results as unconfirmed. No retry, decision or execution. Document how T32 and subsequent native forms can consume the helper.
- [ ] Test actual privileges and read outcomes before and after decisions, independent later posting, wrong company, another administrator, anonymous caller, inactive identity, lost scope and replaced or changed grant. Test malformed or substituted receipts, session changes, timeout and cancellation. Verify all reads leave proposals, decisions, ledger and posting counts unchanged.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Round 3 of T32 found no lookup after a submission leaves the pending queue. Reserve 03800 for this read only.

- in_progress — Assigned 03800 and server-only historical proposal lookup. Preserve the exact original actor and grant. T32 resumes after independent approval and integration.

- in_review — PR #228 at 71d9e3a. Hosted run 49562080937 passed. Independent review assigned for 03800, five historical states, isolation, authority changes and the absence of mutations.

- changes_requested — Round 1 requests an independent SQL scope-loss fixture with an otherwise matching grant. Current version mismatch can mask scope denial.

- changes_requested — Fix 1 assigned at 71d9e3a. Isolate scope denial under rollback, prove the positive control, and keep the existing historical version and replacement tests.

- in_review — PR #228 at c2d9032. Hosted run 49565999595 passed. Round 2 assigned after a separate positive control, real scope withdrawal and matched-version scope denial in a rollback-only fixture.

- in_review — APPROVE. Hosted run 49565999595 passed. Original proposer receipt lookup passed fresh authority and matched-grant scope denial tests. No change to proposals, decisions, postings or ledger.

- done — PR #228 squash-merged at 26c7abf. Original proposer receipt lookup passed fresh authority and matched-grant scope denial tests. No change to proposals, decisions, postings or ledger.
