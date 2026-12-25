# M3-T143 Recheck shared web evidence requests at dispatch

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | todo |
| Branch | task/M3-T143-web-evidence-dispatch |
| Base | milestone/M3 |
| Depends on | T140, T144 |
| Requirements | AG-1, AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Complete the web coverage of [audit round 2](../../reviews/M3-security.md). The Vault and Compliance adapters make further requests after session and source checks. Keep the same protection across those waits.

## Scope

Agent evidence and source reads for Vault and Compliance in apps/web/lib/agent, their shared paths under apps/web/lib/{auth,vault,compliance}, apps/web/lib/private-worker.ts, focused tests and docs/agent-evidence.md. No ledger reader, Equity binding, general proxy, database, public UI or worker changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Trace Agent calls through readVaultTermReview, getVaultVersion and obligation reads to shared Auth, Data API and private worker requests. Carry T140's safety check through these calls to the dispatch points, including session and membership reads. Require explicit HTTPS certificate verification in the shared private worker client. Preserve authorized HTTP loopback, deadlines, validation, exact bearer and tenant checks, and fixed failure responses.
- [ ] Keep standalone Vault and Compliance callers working on their supported platforms. Use synthetic tests to exercise normal traffic and settings that become unsafe after entry. Check that no subsequent credentialed request or partial source response is released. Verify the shared private worker HTTPS setting. Keep the change focused on the inherited paths.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The orchestrator traced additional requests inside shared web adapters after T140's delegation checks. Separate from T142's ledger work.

- todo — Also depends on M3-T144. Use the isolated request helper for inherited Agent requests.
