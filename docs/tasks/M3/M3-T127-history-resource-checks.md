# M3-T127 Recheck assistant history against current resource access

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T127-history-resource-checks |
| Base | milestone/M3 |
| Depends on | T36, T64, T104, T105, T115, T124 |
| Requirements | AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Verify current live eligibility of the private T124 assistant projection for a viewer already authenticated by T106. Preserve the T36 active-run boundary.

## Scope

apps/worker/src/agent/history/resources and directly relevant internal read helpers, focused tests and docs/agent-history-resources.md. No changes to job runners, model dispatch, HTTP routes, database, journal or public interfaces.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the exact actor, original grant, authorized task and verified current viewer session. Recheck the actual ledger revision and cutoff, Compliance selection, obligations and revisions, and eligible current nonprivileged Vault versions and referenced evidence as applicable. Include incomplete and interrupted responses and record drafts. Use audited paths for sensitive document reads. Confirm simulation drafts deterministically. Do not call a model or rerun a graph.
- [ ] Use bounded read-only operations under the verified viewer with cancellation. Never impersonate the original session, acquire an invocation, authorize active-run tools for settled runs or expose data through a new endpoint. Leave T105 authority, head and audit checks and handoff to T106.
- [ ] Test current, changed and inaccessible sources, cross-tenant and mixed grants, terminal and interrupted histories, stale or missing evidence and cancellation. Show the active reader still denies settled runs. Document the T106 integration and the final resource recheck.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate history resource checks from T106 transport and T126 closure receipts.

- in_progress — Verify exact current resource eligibility for recovered assistant results without replay or active tool access.

- in_review — PR #367 at 1a0791c. Hosted run 51753799573 passed. Independent review assigned. Verify the current viewer and exact grant, historical selection, evidence and live tool separation.

- changes_requested — Round 1 on PR #367. A valid ledger row can carry the wrong citation role or be included unnecessarily past the cutoff.

- changes_requested — Fix 1 assigned at 1a0791c. Check the exact T23 answer and replay bundle and exercise both cases with genuine rows.

- in_review — PR #367 at 4741ae2. Hosted run 51758703365 passed. Independent review assigned. Round 2 checks ordered ledger evidence, including the case where a later reference is required to replay the dated result.

- in_review — APPROVE. Hosted run 51758703365 passed. Round 2 approved. Verified current assistant resources and exact T23 citation roles and dated replay. Settled runs cannot invoke active readers.

- done — PR #367 squash-merged at ad946f4. Round 2 approved. Verified current assistant resources and exact T23 citation roles and dated replay. Settled runs cannot invoke active readers.
