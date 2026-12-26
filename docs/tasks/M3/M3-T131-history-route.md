# M3-T131 Carry verified run history over the private worker transport

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T131-history-route |
| Base | milestone/M3 |
| Depends on | T40, T106, T134 |
| Requirements | AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Expose only T106’s authorized and audited projection through a separately validated private request on the existing worker listener. Use the T134 transport contract shared with T135.

## Scope

Private worker HTTP history adapter, startup and configuration wiring, T134 strict request and response validation, focused tests and docs/agent-history-worker.md. No public web endpoints, broader authority or changes to live graph execution.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the existing private transport protections, authenticated broker secret and independent viewer bearer. Require explicit activation and a verified commit-only gateway. Limit the request to exact viewer selection and run identity. Never accept registration provenance, claims or history from the caller.
- [ ] Use T106 and validate the exact response binding and bounded user-facing projection. Never send bytes before the final checks. Enforce a deadline, cancellation, expiry, strict byte limits, unambiguous framing, fixed failures and redaction. Clear sensitive buffers. Keep session IDs, raw receipts, claims, service data, grant details, graph internals and journal references private.
- [ ] Exercise the private route with real HTTP and T106 integration. Cover successful and denied reads, changed access, missing or mismatched authentication, disabled configuration, corrupt, oversized or partial data, cancellation and unconfirmed audit. Document T50 usage and production deployment.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate the HTTP boundary and shared schemas from the T106 authorization and release checks for review.

- todo — Also depends on M3-T134. Use the shared T134 schemas and binding checks. Exercise actual T106 projections in integration tests.

- todo — T134 owns the shared contract. T131 owns the private worker adapter and its integration with T106.

- in_progress — Serve T106 on the existing private listener with T134 framing and verified commit-only activation. Web client T135 uses Connection close and checks through EOF.

- in_review — PR #378 at 5d9232a. Hosted run 51796182793 passed. Independent review assigned. Private history transport uses the T78 commit-only verification setting. T50 will exercise its integrated web path.

- changes_requested — Round 1 on PR #378. Queued responses can outlive the final history check. The shared receive timeout, parser failures, header limit and oversize test need correction.

- changes_requested — Fix 1 assigned at 5d9232a. Reject queued history reads, preserve existing listener deadlines and validate complete headers and per-exchange failures. Exercise all five findings in the isolated HTTP suite.

- in_review — PR #378 at eb65314. Hosted run 51800200460 passed. Independent review assigned. Round 2 rejects queued history reads and preserves the shared receive deadline. Tests cover keep-alive parser failures and header and response limits.

- in_review — APPROVE. Hosted run 51800200460 passed. Round 2 approved. Verified queued request denial, fixed parser responses, shared receive deadline, header limits and response size checks.

- done — PR #378 squash-merged at 74980c9. Round 2 approved. Verified queued request denial, fixed parser responses, shared receive deadline, header limits and response size checks.
