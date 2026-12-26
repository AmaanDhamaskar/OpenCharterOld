# M3-T142 Protect credentialed Equity page reads used by the assistant

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T142-ledger-agent-transport |
| Base | milestone/M3 |
| Depends on | T138, T139, T140, T141, T144 |
| Requirements | AG-1, AG-9, EQ-9, ROLE-4 |
| Security-sensitive | yes |

## Goal

Ensure the separately implemented shared ledger reader performs credentialed requests under the same protections as the web and worker callers. Complete the follow-up to [security audit round 2](../../reviews/M3-security.md).

## Scope

The Node-only ledger reader and related evidence requests in packages/core/src/equity-ledger-reader.ts and equity-ledger-evidence.ts, directly related Agent and Equity session bindings, focused tests and docs/agent-ledger-answers.md. No changes to browser package exports, production arithmetic, OCF payloads, SQL or unrelated request paths.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Protect the confirmation continuation issued by an Agent financing proposal, including confirmSimulatorQuestion and runSimulatorSession. Recreate the transport for this invocation from server settings. Capture no credential or function in serialized action state. Test protected continuation and unchanged offline simulation.
- [ ] Follow each Agent ledger call from the worker, web broker, history and source verification to the exact page request. Apply the T138 diagnostics guard at point of use before each credentialed dispatch including later pages and continuations. Require safe TLS settings for remote fetch. Preserve session rechecks, tenant filters, cancellation and byte bounds. Never log credentials, responses or settings.
- [ ] Preserve ordinary non-Agent Equity workflows and supported deployment paths. Test safe controls and refusals, including unsafe settings introduced after an earlier page, with synthetic local transports. Verify that no further credentialed page can be sent after a refusal and no partial ledger result is released.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T141 inventory identified a separate credentialed page path in the Node-only core reader. Verify it after the shared worker and web guards.

- todo — Also depends on M3-T144. Use the isolated request helper for Agent ledger reads.

- in_progress — Use T144 for every credentialed Agent ledger page and evidence request. Bind T145 for web Equity sessions. Preserve independent Equity behavior.

- in_progress — Implementation in PR #390. The financing proposal's final confirmation also performs a ledger continuation. Include its server transport binding and tests.

- in_review — PR #390 at 7d8c95c. Hosted run 51887037606 passed. Independent review assigned. Check dispatch protection across ledger and evidence pages, including financing confirmation. Verify offline callers remain independent.

- in_review — APPROVE. Hosted run 51887037606 passed. Round 1 approved. Protected ledger and posted-evidence requests include continuations and financing confirmation.

- done — PR #390 squash-merged at caef73d. Round 1 approved. Protected ledger and posted-evidence requests include continuations and financing confirmation.
