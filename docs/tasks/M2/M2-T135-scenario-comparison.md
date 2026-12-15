# M2-T135 Replay and compare private scenarios under one grant

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T135-scenario-comparison |
| Base | milestone/M2 |
| Depends on | T40, T93, T104, T122 |
| Requirements | EQ-13, EQ-15, EQ-16, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Supply T44 with authorized, recomputed private results and exact side-by-side differences. A pair of separate T104 calls can cross a change of session, grant or company.

## Scope

Web server-only private scenario reader helpers and tests under apps/web/lib/equity, docs/private-scenario-reader.md. Reuse T104 and T80. No client or route changes, changes to shared reader behavior, package API, SQL, worker or persistence.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Open one or two exact private scenario IDs with their audited T102 receipts under one authenticated company, bearer, exact current management grant and checked T80 snapshot. Validate each T40 contract including engine version and saved ledger revision. Recompute against its immutable prefix. Recheck live access after processing and before release. Keep the ledger, envelopes and session on the server. Document the result, binding and editing handoff to T44.
- [ ] Use compareSimulatedOwnership for two comparable results. Preserve the order requested, independent revisions, stable identifiers, changed and absent rows and exact deltas. Never substitute a newer opening. Deny invalid, inaccessible or incompatible inputs without leaking a partial result. Bound work, time and cancellation.
- [ ] Test T03 and an edited copy with independently checked changes, same-name scenarios, later ledger changes, stale or wrong versions, lost authority between reads or before disclosure, different owner or company, failed audit and cancellation. Show no ledger mutation.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T104 can open one saved copy. Bind comparison of two private copies to a single verified session before T44 releases either result.

- in_progress — Assigned server-only private replay and comparison using T104, T80 and T40. Test grant changes across the paired operation and confirm historical prefixes.

- in_review — PR #225 at 6ed4cd0. Hosted run 49554085061 passed. Fresh review assigned to check ordered results, historical revisions, one session and the final T122 authorization.

- in_review — APPROVE. Hosted run 49554085061 passed. Verified 17,946,273 and 18,843,587 closing shares, independent historical revisions and exact differences under one grant. T122 rechecks the default workspace immediately before release.

- done — PR #225 squash-merged at 0782e7e. Verified 17,946,273 and 18,843,587 closing shares, independent historical revisions and exact differences under one grant. T122 rechecks the default workspace immediately before release.
