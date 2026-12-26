# M3-T150 Guard the Agent financing question entry and preserve offline use

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T150-financing-question-entry |
| Base | milestone/M3 |
| Depends on | T142, T147, T148, T149 |
| Requirements | AG-1, AG-2, EQ-14, EQ-16, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Resolve finding 2 from [security audit round 4](../../reviews/M3-security.md). The financing question can offer Agent interpretation. Its proxy, layout and page start before the action chooses a transport.

## Scope

apps/web/app/(workspace)/equity/simulator/question entry, apps/web/lib/agent/workspace-entry.ts, apps/web/proxy.ts and narrow server-only configuration or membership helpers if necessary. Focused tests and docs/agent-page-access.md. Do not change arithmetic, the review and confirmation protocol, other pages, worker or database.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Protect entry to /equity/simulator/question before any credentialed dispatch through the proxy, layout and independent page membership. Use the T148 verified, deadline-bound transport on the Agent-capable path including refresh, navigation, prefetches and actions. Unsafe TLS or diagnostics must never cause a fallback to unverified Auth. Preserve scope checks, signed-out behavior, confirmation and user choice. Do not rely on a client claim or the absence of the routing marker for safety.
- [ ] Keep the existing offline question and deterministic simulation available without an Agent provider, including on standalone installations without procfs. Separate an offline-only entry if necessary and document how the server determines eligibility. A purely offline route must never present or start Agent interpretation, and disabled TLS verification must not cause credentialed dispatch to unverified HTTPS.
- [ ] Test actual proxy, layout and page with synthetic sessions including unsafe TLS or diagnostics before and between calls, cookie refresh, protected and offline flows, permission denials, unrelated routes and existing browser interpretation and confirmation. Keep standalone offline action behavior and no ledger writes.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

Use the existing workspace layout and routing contract. Determine any standalone, offline-only mode on the server before checking transport availability. Keep the Agent diagnostics guard unchanged. A failed guard must never select a less protected client.

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Follow the inbox change to serialize edits to the shared proxy and routing rules.

- in_progress — Protect the financing question entry and preserve offline interpretation without an Agent provider. Test unsafe TLS and diagnostics across the proxy, layout and page.

- in_progress — Use the existing workspace layout. Select any offline-only mode from server configuration, independently of transport errors. Keep Core safeguards unchanged.

- in_progress — PR #395 protects Agent-capable entry and refuses disabled TLS in offline-only mode. T151 and T152 separately address pooled HTTPS after settings are restored and diagnostics when procfs is unavailable. All three are required for milestone review.

- in_review — PR #395 at 10bca21. Hosted run 51911727172 passed. Independent review assigned. Check the Agent and offline-only entry paths, mode selection, session checks and confirmation. T151 and T152 address standalone HTTPS pool isolation before milestone review.

- changes_requested — Round 1 on PR #395. Add monotonic deadlines and a mode-change regression. I verified sign-out uses a separate shared action outside this page. T153 will cover that action on every protected route.

- changes_requested — Fix 1 assigned at 10bca21. Apply a monotonic deadline to both financing actions and cover mode changes before confirmation. Finding 1 belongs to T153, required on every protected page before milestone review.

- in_review — PR #395 at e64129d. Hosted run 51915607946 passed. Independent review assigned. Round 2 examines deadline and mode-change regressions across the full financing entry. Shared sign-out split into T153 and isolated standalone binding into T152.

- in_review — APPROVE. Hosted run 51915607946 passed. Round 2 approved. Verified server-selected mode, independent membership and monotonic proposal and confirmation deadlines. T152 and T153 remain required.

- done — PR #395 squash-merged at 3e72bbe. Round 2 approved. Verified server-selected mode, independent membership and monotonic proposal and confirmation deadlines. T152 and T153 remain required.
