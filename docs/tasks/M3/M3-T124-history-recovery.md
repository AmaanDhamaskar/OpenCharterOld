# M3-T124 Recover registered history from the authenticated journal after restart

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T124-history-recovery |
| Base | milestone/M3 |
| Depends on | T60, T88, T92, T93, T104, T105 |
| Requirements | AG-1, AG-5, AG-9, ROLE-4 |
| Security-sensitive | yes |

## Goal

Recover a private T104 projection after restart using the authenticated first checkpoint and the independent T105 registration. Never rely on a browser-supplied command or a retained server session.

## Scope

Private apps/worker/src/agent/history/recovery module, tests and docs/agent-history-recovery.md. Inject only the read and recover operations of the T17 journal and the verified T105 binding. No network route, key changes, database changes, graph execution or public exports.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Pin and recheck one T60 head. Decode the exact T88 canonical assistant request and accepted selection or T91 closure input from authenticated initial state, and match every available field against the independent run, grant, request and session provenance. Use T104 to validate all checkpoint lineage and T93 references. Preserve T92 replacement output identities for separate verification. Keep all results private until T106 checks current authority, source access, committed outcomes and audit.
- [ ] Enforce existing T60, T66 and T93 limits before decoding. Handle empty and interrupted journals, cancellation and changed heads. Clear owned plaintext buffers. Test production encrypted recovery after restart for both graphs, including a large frame, wrong session context, malformed or substituted events, output references and terminal states. No active invocation, append or model call.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T105 stores registration identifiers. The encrypted first checkpoint holds the command and selections that T104 requires after restart.

- in_progress — Recover the private projection under the exact T105 binding with a read-only journal. Keep key handling and release outside this module.

- in_review — PR #359 at f977d3c. Hosted run 51716038947 passed. Independent review assigned. Review restart recovery, stable journal head, exact provenance and replacement output identities.

- changes_requested — Round 1 on PR #359. Validate external frames on interrupted or failed graphs and reject replacements after a non-edit root.

- changes_requested — Fix 1 assigned at f977d3c. Include minimal internal changes in packages/agent/src/assistant/history.ts as necessary to authenticate external frames without releasing incomplete results. Verify both findings with encrypted regressions.

- in_review — PR #359 at 059d38f. Hosted run 51721254093 passed. Independent review assigned. Round 2 covers interrupted and failed T93 frames and contradictory replacement histories.

- in_review — APPROVE. Hosted run 51721254093 passed. Round 2 approved. Restart recovery verifies the pinned head and external frames before returning private history.

- done — PR #359 squash-merged at 2c259af. Round 2 approved. Restart recovery verifies the pinned head and external frames before returning private history.
