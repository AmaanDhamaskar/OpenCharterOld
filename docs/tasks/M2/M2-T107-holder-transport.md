# M2-T107 Serve the restricted holder projection on the private worker

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T107-holder-transport |
| Base | milestone/M2 |
| Depends on | T26, T38, T81, T88, T96, T99 |
| Requirements | EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Expose exactly the T38 projection for the current signed-in holder to the trusted web server. Authorization must work for verified holders without broad Equity scope.

## Scope

Worker-only private HTTP handler and registration on the existing loopback listener, focused tests and docs/holder-transport.md. Reuse T26 transport protections and T99 without changing public package exports, other commands, mappings, SQL, UI or document authority. Coordinate startup edits separately from T28.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Accept only a bounded, strictly validated POST on a dedicated path with the original authenticated bearer, exact company, actor, grant and version. No selectable stakeholder identity or client-supplied projection. Use T99 and T38 under a shared deadline. Fail closed if unconfigured. Use fixed errors, no caches, retries, credentials in responses, redirects, logging or unrelated fields.
- [ ] Test synthetic successful and denied requests on the real listener, including a holder without broad scope, revoked or changed grants, tampered user or company, malformed or oversized requests, cancellation, missing settings and a failed final check. Verify the serialized output is bounded and never contains raw ledger data or other holders. Ensure existing worker routes and authority checks remain intact. Document T39's exact request and response contract and separate current document checks.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T38 is deliberately internal. Separate private worker routing from the holder UI.

- in_progress — Assigned the private holder projection handler with startup registration. Keep the worker’s document checks separate and coordinate T28 activation.

- in_review — PR #190 at 8032c34. Hosted run 49492639128 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49492639128 passed. Round 1 verified the bounded listener, self-mapping without broad Equity scope, cancellation and final authorization checks. T114 separately handles document references.

- done — PR #190 squash-merged at 9b2054b. Round 1 verified the bounded listener, self-mapping without broad Equity scope, cancellation and final authorization checks. T114 separately handles document references.
