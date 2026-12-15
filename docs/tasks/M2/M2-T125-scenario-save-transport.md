# M2-T125 Connect private scenario saves to the signed-in web server

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T125-scenario-save-transport |
| Base | milestone/M2 |
| Depends on | T28, T57, T104, T112, T124 |
| Requirements | EQ-15, EQ-16, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Expose the T124 handler through one private POST operation with a matching web server client for T44.

## Scope

Private worker routing and startup, server-only web client, tests in the existing authenticated harness and docs/scenario-save-transport.md. Preserve posting, vault and holder operations. No SQL, client-side credentials, package API, or UI changes.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the original verified session and exact authorized workspace and grant, stable intent UUID and bounded T124 operation. Recheck identity, company, grant and matching saved contents before disclosure. Preserve safe private transport protections, no caching, redirects, blind retries, or secret or content diagnostics. Support read-only recovery after uncertain delivery. Document T44 invocation and commit-only configuration.
- [ ] Exercise the real worker and disposable Supabase through T112 with separate durable reads, auditing, repeat submission and denied cross-tenant or changed authority. Test malformed input and response, timeouts, cancellation, missing configuration, speculative or unauthorized requests and unchanged ledger.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Reserve worker startup after T28. Cover real save and reopen before T44.

- in_progress — Assigned private scenario save transport, opt-in activation and T112 coverage with commit-only PostgREST. Keep existing posting and holder routes intact.

- in_review — PR #212 at e09b6ec. Hosted run 49525265460 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49525265460 passed. Verified opt-in private POST with durable saves, audited recovery and independent contents and grant checks. T44 will connect the UI.

- done — PR #212 squash-merged at 3520e7b. Verified opt-in private POST with durable saves, audited recovery and independent contents and grant checks. T44 will connect the UI.
