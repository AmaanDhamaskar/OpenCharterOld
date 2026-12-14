# M2-T25 Read complete scoped OCF revisions with current authority

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T25-ledger-read |
| Base | milestone/M2 |
| Depends on | T06, T04, T58 |
| Requirements | EQ-1, EQ-2, EQ-9, EQ-11, ROLE-3 |
| Security-sensitive | yes |

## Goal

Provide a server-only read adapter for complete ordered OCF histories under caller RLS.

## Scope

Only apps/web/lib/equity ledger read modules and tests, docs/equity-reading.md. No toolbar, migration, worker or package API changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Verify session and company and require current Equity read scope. Return one bounded, consistent revision with authoritative order and OCF JSON, provenance, dates and stable IDs. Detect incomplete PostgREST responses, row caps, gaps, revision drift, stale sessions or grant changes. No implicit service-role fallback. Fail closed without payload logs or cross-company caching.
- [ ] Use strict Zod boundaries, explicit deadline, no redirects, safe errors and no exposure of privileged approval records. Test all applicable roles, wrong users, removed and re-added grants, concurrent updates, truncated payloads and empty ledgers. Coordinate with T20 for later calculation.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Rewritten scope after round 3

I read the original diff and both fixes through e79c8ef. The before and after comparisons are necessary, but a reused (id, updated_at) can hide a revoke and restore during verification. The tenancy trigger assigns statement time and the service can supply both fields on insert. This affects the proposal and decision bindings too. Keep PR #111 open and require M2-T58 before the next implementation. T58 owns the database invariant and its database regression. T25 will integrate the enforced version using its exact database representation, exercise the removal and restoration case against this contract and document the snapshot guarantee and migration prerequisite. Retain the original tests and require a fresh full review.

## Log

- todo — Wait for T06, T04.

- in_progress — Executor assigned the scoped read adapter. Check exact page counts and head consistency, current membership id and version, caller RLS and restricted column grants.

- in_review — PR #111 at 8b698be. Fresh independent review assigned.

- changes_requested — Round 1 reproduced revocation during the final grant read, numeric token rounding and synchronous work beyond the timeout.

- changes_requested — Fix 1 assigned. Verify exact bearer after final REST calls, validate original integer tokens, enforce monotonic deadline and use shared T04 eligibility.

- in_review — PR #111 at 564245b. Fix 1 adds final Auth verification, original numeric token and monotonic deadline checks, and shared T04 permissions. Independent second review assigned.

- changes_requested — Round 2 confirmed prior fixes. A grant change or posting during Auth can escape the current comparison. Queue fix 2 to bracket the final validation point with matching head and grant reads and accurately specify the consistency guarantee.

- changes_requested — Fix 2 assigned. Confirm one consistent snapshot at the last Auth verification by comparing the exact grant and immutable ledger head and count before and after. Cover delayed changes and explain the point-in-time boundary.

- in_review — PR #111 at 4f865b9. Fix 2 checks the exact grant and revision around the final bearer verification. Concurrent changes covered in 72 reader tests. Independent third review assigned.

- changes_requested — Round 3 blocked. After two fixes and personal diff review, split out T58 to enforce distinct membership versions at storage. Resume the read adapter on that base.

- changes_requested — PR #111 at f6a5586. Integrated T58. Rewritten task assigned for round 4. Exercise the restored-grant case and document the point-in-time snapshot guarantee.

- in_review — PR #111 at 478ad5f. Rewritten task verified all 80 reader tests after migration integration. Independent fourth review assigned.

- in_review — APPROVE. Hosted run 49303417356 passed. 80 reader tests passed under the non-repeating grant identity contract.

- done — PR #111 squash-merged. Round 4 verified complete RLS-scoped reads around the final bearer verification instant.
