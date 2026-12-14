# M1-T63 Authenticated web caller for term review and decisions

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T63-review-client |
| Base | milestone/M1 |
| Depends on | T28, T41, T48, T62 |
| Requirements | REC-4, REC-5, REC-6, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Prepare T17’s server-only web API for the review and decide operations. Keep UI, client state and routes independent from authentication and transport.

## Scope

New server-only helpers and tests in apps/web/lib/vault with related docs. Reuse T28 and T41. No new routes, actions, package changes, worker handlers or UI.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T62 for strict request and response validation. Require current authenticated user, company and visibility of the requested document and version under the exact workspace. Reject privileged sources and bind the verified session, company, document, version, requested page and decision result to the request. Reject stale forms even if the user or company changes. Restrict writes to the current head with write authority. Allow exact historical reads under current authorization.
- [ ] Use T28 with no caching or logging of private data. Return safe typed statuses and errors, including conflicts and ambiguous results, without retrying a decision. Document T17’s server action responsibilities including same-origin protection and an explicit authenticated human action. Cover session changes, access denial, stale head, privilege, wrong receipts, corrections and malformed responses with local synthetic tests.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T28, T41, T48, T62.

- in_progress — Executor assigned the authenticated web caller using T62, T48 and the existing scoped catalog. Bind every receipt and require a unique server-generated submission identifier for each explicit decision.

- in_review — PR #75 at b504eaf. Fresh independent review assigned.

- changes_requested — First fix assigned to reject membership lookup redirects before any worker dispatch. Verify the destination receives no request with synthetic fixtures.

- in_review — PR #75 at 2e58c8f. Round 2 assigned to verify same-origin membership checks, denied redirects and no dispatch on an unavailable preflight.

- in_review — APPROVE. Hosted run 49154661736 passed. Independent verification passed 1,976 unit tests, including redirect rejection without contacting another origin or dispatching a worker request.

- done — PR #75 squash-merged. Use the render-bound server target and explicit decision controls in T17. T68 covers the shared session client and proxy.
