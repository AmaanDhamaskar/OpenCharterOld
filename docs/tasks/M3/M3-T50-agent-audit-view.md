# M3-T50 Inspect the authorized history of an agent run

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T50-agent-audit-view |
| Base | milestone/M3 |
| Depends on | T17, T38, T43, T45, T46, T60, T106, T131, T132, T134, T135, T137 |
| Requirements | AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Show the initiating user an authorized run history with exact tool, approval and result provenance.

## Scope

apps/web authenticated navigation, run list and integration of the T137 view using T132 discovery and T135 detail reads over the T131 private route, tests including isolated browser startup in scripts/test-browser-auth.mjs and Playwright configuration, and docs/agent-run-history.md. No new blanket administrator access, credential or raw provider log view.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Verify exact original and current grants and underlying source access before every history read. Show ordered inputs, tools, evidence, final output and attributable decisions, withhold inaccessible data and keep credentials, system instructions and private checkpoints out of responses. Audit sensitive reads and render untrusted material inertly.
- [ ] Test cross-company and user denial, revoked and restored grants, changed evidence, tampered or incomplete history, stale browser navigation, inaccessible run IDs and accurate successful history in a browser.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Make durable run provenance useful to authorized users.

- todo — Also depends on M3-T60. Supply a verified starting point to the graph and history viewer after restart.

- todo — Also depends on M3-T106. Use the T105 scoped list and the T106 private read route. Never rely on a client-supplied run identity for authority.

- todo — T50 owns authenticated web access, navigation and browser coverage. T104 through T106 verify and project the history.

- todo — Show verified decision and execution receipts separately from run status. After T107 intermediate settlement the last pending replacement can expire or the last sibling job can be canceled, leaving an active run with no worker. Do not infer completion or a pending approval from the run status alone.

- todo — Also depends on M3-T131. Use the verified T131 private route and shared schema for authorized history detail.

- todo — Also depends on M3-T132. Use T132 for the authenticated discovery list and current web grant checks.

- todo — T132 owns authenticated run discovery and web grant checks. T50 owns detail integration, navigation and browser coverage.

- todo — Also depends on M3-T134. Use T134 for validated run details.

- todo — Also depends on M3-T135. Use the authenticated T135 detail operation. Verify real worker integration in the browser suite.

- todo — T50 owns list and detail presentation, navigation and integrated browser coverage using T132 and T135.

- todo — Integrate after T46 so the browser configuration and navigation stay consistent. Enable T131 and T135 in the disposable fixture only. Avoid competing with enrollment and decision fixtures.

- todo — Also depends on M3-T137. Use the T137 read-only detail view for verified T135 results.

- todo — Use T137 for rendered detail. T50 owns the authenticated navigation, scoped pages, context clearing and end-to-end verification.

- in_progress — Connect T132 list and T135 detail to T137. Exercise the T131 worker, signed browser, revoked grants, source changes and history navigation. Keep poller-company writes ordered.

- in_review — PR #381 at f0646fb. Hosted run 51808350299 passed. Independent review assigned. History pages and the server use T132, T135 and T137. Browser coverage checks sources, decision receipts, denial and navigation.

- changes_requested — Round 1 on PR #381. The web wait can outlast source eligibility. Viewer denials used an already invalid initiator grant.

- changes_requested — Fix 1 assigned at f0646fb. Include the web detail operation and tests. Preserve the post-EOF session and grant recheck. As the final awaited operation obtain a fresh T131 worker projection under the same authority and shared deadline, with a current T133 source, audit and head check. Fail closed on mismatches. Test this race and isolate discovery and direct detail denials while the initiator remains eligible.

- in_review — PR #381 at 4b32514. Hosted run 51812708650 passed. Independent review assigned. Round 2 checks fresh history verification after the web wait and both administrator denials while the initiator retains access.

- in_review — APPROVE. Hosted run 51812708650 passed. Round 2 approved. Initiator-only run history requires matching audited projections across the session recheck. Verified grant changes, source changes and administrator denial.

- done — PR #381 squash-merged at 0f5785e. Round 2 approved. Initiator-only run history requires matching audited projections across the session recheck. Verified grant changes, source changes and administrator denial.
