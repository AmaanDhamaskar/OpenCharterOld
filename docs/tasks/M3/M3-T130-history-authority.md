# M3-T130 Verify the history viewer and confirm the read audit

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T130-history-authority |
| Base | milestone/M3 |
| Depends on | T40, T105, T123, T126 |
| Requirements | AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Bind one history read to a verified current viewer and the exact original grant. Provide T106 with private registration, receipt and audit operations.

## Scope

apps/worker/src/agent/history/access modules, focused tests, docs/agent-history-access.md and the isolated scripts/auth-browser-history.mts probe if needed. Keep recovery, resource validation, response filtering and the private route in their respective tasks. No new public API, schema changes, lease acquisition or graph execution.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Verify the viewer bearer independently, including actor, expiry and live session. Use T105 verify_agent_history_binding with verified claims to pin company, run, actor, task, workspace and membership including microseconds. Preserve the immutable request and original session separately for T124. Support rechecking the same viewer and binding after waits.
- [ ] Provide the bounded T126 ReadReceipts adapter over the configured commit-only gateway with exact verified viewer and registration, scoped service access, cancellation, no redirects and a 64 KiB response limit. Keep all results private.
- [ ] Generate a new audit UUID per release. Record the read for the exact T105 binding and head, then confirm independently in another transaction. Require the matching committed receipt even after a lost reply. Fail closed on mismatch, stale authority, expiry or cancellation. Do not log private data.
- [ ] Exercise different legitimate sessions, company and grant substitution, changed registration or head, malformed and oversized responses, unconfirmed and ambiguous audit writes, denial and cancellation. Document safe use in T106.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate T105 and T123 service access from the T106 history release boundary for independent review.

- in_progress — Verify the independent viewer, original grant, bounded T123 transport and confirmed T105 audit for T106.

- in_review — PR #369 at fa29fbd. Hosted run 51763082612 passed. Independent review assigned. Verified two real sessions of a fictional viewer and independent audit confirmation.

- changes_requested — Round 1 on PR #369. Missing independent cancellation coverage for streaming receipt reads.

- changes_requested — Fix 1 assigned at fa29fbd. Abort only the T123 call during a streaming response and assert cancellation and connection closure.

- in_review — PR #369 at 029b07f. Hosted run 51766771431 passed. Independent review assigned. Round 2 tests cancellation of an individual receipt read and socket closure while the verification signal remains active.

- in_review — APPROVE. Hosted run 51766771431 passed. Round 2 approved. Verified original grant, independent viewer and committed read audit. Receipt cancellation closed the socket.

- done — PR #369 squash-merged at 01bee48. Round 2 approved. Verified original grant, independent viewer and committed read audit. Receipt cancellation closed the socket.
