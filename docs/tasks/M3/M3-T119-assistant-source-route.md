# M3-T119 Bind an authorized source request to the released answer

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T119-assistant-source-route |
| Base | milestone/M3 |
| Depends on | T41, T42, T118 |
| Requirements | AG-1, AG-2, AG-5, ROLE-3 |
| Security-sensitive | yes |

## Goal

Allow T43 to call T118 with the exact trusted result released by T41, without accepting authority or a private result from the browser.

## Scope

Web assistant route, authenticated source POST, handoff cleanup at Node startup in apps/web/instrumentation.ts, private web handoff and client transport in apps/web/lib/agent, the T42 transport reset hook in apps/web/components/agent, tests and docs/assistant-source.md, docs/agent-panel.md and decision 0022. No shell changes, worker grants, database writes, browser persistence or new keys.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind the source request to a single verified response after clean EOF and successful T115 and T82 checks. Keep T39, the internal result and all private authority server-side. Use a bounded, short-lived server memory handoff with a fresh opaque reference, hashed at rest and useless without matching live credentials. Keep only a digest of the bearer and compare a freshly verified bearer before passing it to T118. No stored tokens, disk writes, shared caches or sensitive logs. Deny on eviction, mismatch, expiry or restart. Document deployment and routing assumptions.
- [ ] Require a same-origin authenticated, uncached, bounded POST with a typed locator. Release only T118 display data. Supply T43 with tested browser transport for T42 and T118, including fixed handling of T41 pre-stream denials without retry. Test wrong users, companies, grants, revoked sessions, invalid and unreleased references, expiry, replay across results, cancellation and stale or overlapping requests. The client must forget the previous reference on a new submission or context change.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T118 needs the original server-side request and released result. T41 exposes only public events and retains no session state. Review this handoff separately before T43 connects the shell.

- in_progress — Bind T118 to a verified T41 result with a bounded handoff and fresh credentials. Cover T42 denial and reset behavior before T43.

- in_progress — T42 clears completed results without notifying its transport. Allow a minimal reset hook for clearing, cancellation and unmount so T119 also forgets the source reference.

- in_progress — Use a startup cleanup timer for the private handoff so request context cannot retain credentials through a per-request timer. Enforce expiry at lookup regardless of timer delays.

- in_review — PR #347 at b5fd1e0. Hosted run 51686813328 passed. Independent review assigned. Round 1 checks the handoff, fresh authorization, cleared browser references and terminal denials. Two PostgreSQL image downloads failed before CI passed unchanged.

- changes_requested — Round 1 on PR #347. Missing tests for unreleased source references after T82 or T115 denial and T42 reset through the panel.

- changes_requested — Fix 1 assigned at b5fd1e0. Verify denial after restoring authority. Exercise the panel clear, cancel and context change paths with the transport to confirm the reference is discarded.

- in_review — PR #347 at 11fa3fa. Hosted run 51690855735 passed. Independent review assigned. Round 2 checks route denial after authority restoration, real panel reference clearing and cancellation before EOF.

- in_review — APPROVE. Hosted run 51690855735 passed. Round 2 approved. Exact verified source references expire after two minutes in the same web process. Attempt 2 timed out at assistant-panel.spec.ts line 94 waiting for question focus. Passed unchanged on attempt 3. T43 checks keyboard navigation.

- done — PR #347 squash-merged at 5e64e74. Round 2 approved. Exact verified source references expire after two minutes in the same web process. Attempt 2 timed out at assistant-panel.spec.ts line 94 waiting for question focus. Passed unchanged on attempt 3. T43 checks keyboard navigation.
