# M3-T120 Restore the first durable assistant checkpoint through PostgREST

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T120-worker-interactive-gateway |
| Base | milestone/M3 |
| Depends on | T17, T40, T78, T84, T88, T121 |
| Requirements | AG-1, AG-2, AG-6, AG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Reproduce and resolve the production worker failure between acquiring an interactive invocation and the first verified response.

## Scope

Private worker interactive path under apps/worker/src/agent and its directly affected helpers, scripts/auth-browser-invocations.mts and dedicated synthetic probes beside that module, tests and docs/worker-assistant-graph.md. No changes to T43 branch or shell, scripts/test-browser-auth.mjs, T38 poller or job cleanup, workflow, database grants or applied migrations.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the existing disposable real Auth and PostgREST harness to exercise a real, model-disabled T88 request through T78 and T17 with a registered, eligible synthetic member. Verify progress and a valid bound result including an honest incomplete result for missing evidence, independent durable journal events, and correct final state. Identify and fix the cause of zero journal rows seen in PR #351. Keep the regression mandatory in hosted verification.
- [ ] Preserve tenant and session checks, integer and timestamp fidelity, privacy controls, authenticated encryption, commit verification and exact current grants. Include negative coverage for the actual failure boundary. No permissive transport fallback, credential material in arguments or logs, or new sensitive diagnostics. Document the exact mismatch and the proved fix.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T43 run 51699211654 returned unavailable for both Equity and Vault before accepted progress. Both runs remained running with zero journal rows. Isolate this production boundary before retrying the shell.

- in_progress — Reproduce the empty journal through T84 against the production worker and disposable gateway, correct the verified cause and retain the regression.

- in_progress — Also depends on M3-T121. Use the verified T121 interactive journal path for T40 and T88 including closure. Remove temporary environment provisioning. Preserve a regression for direct denial.

- blocked — PR #352 at 50c5ee3. Direct company key lookup denied by 00700. Run 51703169399 verified citation, incomplete answer and committed checkpoints with the correct fixture key. Temporary deployment configuration removed. Resume after T121 and verify with production resolution.

- in_progress — Resumed PR #352 at 7a9e321 after integrating prerequisites. T121 merged. Verify the production interactive resolver through the disposable gateway with direct key table access still denied.

- in_review — PR #352 at 2a352f2. Hosted run 51720285189 passed. Independent review assigned. Verify the production gateway on first use, separate confirmation, encrypted recovery and direct denial.

- changes_requested — Round 1 on PR #352. Support exact JSONB key versions with trailing zeroes and prove confirmation failure prevents sealing.

- changes_requested — Fix 1 assigned at 2a352f2. Use exact integer decoding only on the key RPC, verify absent or changed confirmation and correct docs/agent-journal.md.

- in_review — PR #352 at ae560e8. Hosted run 51723913766 passed. Independent review assigned. Round 2 checks exact key version parsing and independent confirmation before sealing.

- changes_requested — Round 2 on PR #352. The 1 KiB transport cap still excludes valid JSONB envelopes with long integral scales.

- changes_requested — Fix 2 assigned at ae560e8. Bound the key response for both full PostgreSQL numeric scales, test above 1 KiB through the gateway and retain a strict upper limit.

- in_review — PR #352 at 82791b9. Hosted run 51728038601 passed. Independent review assigned. Round 3 checks full PostgreSQL numeric scale against the key-only response cap.

- in_review — APPROVE. Hosted run 51728038601 passed. Round 3 approved. Real gateway verified cited and incomplete results, durable checkpoints and recovery with both full-scale key versions.

- done — PR #352 squash-merged at 601ebff. Round 3 approved. Real gateway verified cited and incomplete results, durable checkpoints and recovery with both full-scale key versions.
