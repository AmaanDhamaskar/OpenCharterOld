# M3-T40 Serve scoped interactive runs on the private worker

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T40-worker-agent-route |
| Base | milestone/M3 |
| Depends on | T28, T29, T36, T39, T78, T82, T84, T88, T91, T116 |
| Requirements | AG-1, AG-2, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Run the verified graph through an explicit private worker route with bounded streams and cancellation.

## Scope

apps/worker/src/agent/http, worker route registration and docs/agent-private-route.md. No service credential in web requests or new public listener.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Require existing private transport authentication and a live actor session matching trusted company, grant and workspace. Register the exact run, bind selected sources to authority and refuse effects beyond pending proposal. Recheck current access around asynchronous tools and all data-bearing output. Emit only validated T39 messages. Default disabled, no caching or payload logging.
- [ ] Test invalid callers, mixed sessions, stale grants during output, unauthorized proposal attempts, size, deadline, abort, malformed frame and lost final response. Verify other worker handlers remain isolated and the server exposes no internal identifiers beyond authorized citations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Keep model and service credentials in the worker.

- todo — Also depends on M3-T78. T27 defines and tests the exclusive invocation contract around the graph. T78 binds it to T77 before any worker route or poller can invoke a graph.

- todo — Also depends on M3-T82. The web server registers the run first. Verify the exact request ID and run through T116 read-only registration verification with independently checked authority before T78. Never substitute a second run. Bind the stored graph input to the same command on retry.

- todo — Also depends on M3-T84. Require verified T78 gateway behavior before connecting the graph.

- todo — Also depends on M3-T88. Use T88 for non-effectful execution and T29 for human checkpoints. T40 retains private transport, trusted request verification and activation.

- todo — Also depends on M3-T91. Use T91 for the deliberate proposal path.

- in_progress — Implement the disabled-by-default private route using T88 and T91. Verify the exact registered command and recheck authority through final output.

- in_review — PR #332 at aa4f4e7. Hosted run 51635665642 passed. Independent review assigned. Verify private authentication, exact run binding, cancellation, resource checks and final output.

- changes_requested — Round 1 on PR #332. T07 replay can create a queued run for a mismatched request ID. Fix 1 waits for T116 read-only registration verification.

- changes_requested — Also depends on M3-T116. Replace T07 registration replay with exact read-only confirmation and test that mismatches create no run. Document the 15-minute limit.

- changes_requested — Fix 1 assigned at f37f957. Use T116 for the preflight check without creating a run on rejected requests. Exercise a valid run with a new request ID and document the retry limit.

- in_review — PR #332 at d2a47f4. Hosted run 51643434202 passed. Independent review assigned. Round 2 verifies T116 read-only confirmation and the fresh request ID regression.

- in_review — APPROVE. Hosted run 51643434202 passed. Round 2 approved. Private route disabled by default. T116 rejects unknown request IDs without registering runs. Verified reauthorization and documented 15-minute recovery window.

- done — PR #332 squash-merged at e3108ac. Round 2 approved. Private route disabled by default. T116 rejects unknown request IDs without registering runs. Verified reauthorization and documented 15-minute recovery window.
