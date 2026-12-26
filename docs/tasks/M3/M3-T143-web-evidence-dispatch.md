# M3-T143 Recheck shared web evidence requests at dispatch

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T143-web-evidence-dispatch |
| Base | milestone/M3 |
| Depends on | T145 |
| Requirements | AG-1, AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Complete the web coverage of [audit round 2](../../reviews/M3-security.md). The Vault and Compliance adapters make further requests after session and source checks. Keep the same protection across those waits.

## Scope

Only the shared web evidence paths under apps/web/lib/{vault,compliance}, apps/web/lib/private-worker.ts, focused tests and docs/agent-evidence.md. Leave apps/web/lib/agent, auth, ledger reader, Equity binding, proxy, database, public UI and worker code unchanged.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Trace Agent calls through readVaultTermReview, getVaultVersion and obligation reads to shared Auth, Data API and private worker requests. Allow trusted server callers to supply T145's request-local transport and check through these calls to the dispatch points, including session and membership reads. Require explicit HTTPS certificate verification in the shared private worker client. Preserve authorized HTTP loopback, deadlines, validation, exact bearer and tenant checks, and fixed failure responses.
- [ ] Keep standalone Vault and Compliance callers working on their supported platforms. Use synthetic tests to exercise normal traffic and settings that become unsafe after entry. Check that no subsequent credentialed request or partial source response is released. Verify the shared private worker HTTPS setting. Use injected test functions. The separate T140 fix will supply the T144 transport and the checks from Agent code.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The orchestrator traced additional requests inside shared web adapters after T140's delegation checks. Separate from T142's ledger work.

- todo — Also depends on M3-T144. Use the isolated request helper for inherited Agent requests.

- todo — Prerequisite for T140 fix 1 after the first review. T145 supplies the Auth binding. T140 will connect T144, so this adapter task no longer waits for either.

- in_progress — Expose T145 transport and guard at shared Vault and Compliance evidence dispatches. T140 supplies the caller bindings.

- in_review — PR #389 at ff79b15. Hosted run 51855217661 passed. Independent review assigned. Check inherited evidence paths, TLS and ordinary callers. T140 supplies the Agent bindings.

- in_review — APPROVE. Hosted run 51855217661 passed. Round 1 approved. Vault and Compliance now support checks after waits and before dispatch.

- done — PR #389 squash-merged at 79181fa. Round 1 approved. Vault and Compliance now support checks after waits and before dispatch.
