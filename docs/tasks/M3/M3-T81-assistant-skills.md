# M3-T81 Map interactive requests to grounded skill results

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T81-assistant-skills |
| Base | milestone/M3 |
| Depends on | T05, T23, T24, T25, T36, T39 |
| Requirements | AG-1, AG-2, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Separate the deterministic read and draft step of T28 from its graph and optional model orchestration.

## Scope

Internal packages/agent/src/assistant/skills, tests and docs/assistant-skills.md. No public exports, worker imports, graph, model, proposals or new data access.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Validate the exact T39 command and immutable binding against the T05-issued grant. Derive the only permitted call and exact selection for a supported command, preserving the requested revision, cutoff, subject, query and output. Reject closure, substituted input, unauthorized tasks and forged grants. Use the supplied live checks before and after tools, a bounded signal and trusted readers compatible with T36.
- [ ] Use the existing ledger, vault and obligation readers and T25 draft skills. Only return T39-valid grounded results or explicit incomplete or failure status. Use the exact T39 evidence projection, include gap markers and keep financing terms subject to confirmation. Do not combine different grants or trust model-supplied facts. Give T28 the validated tool and result data it needs for the encrypted history.
- [ ] Test answer and draft commands including Lumen citation identity, partial evidence, untrusted text, altered selection or grant, cancellation and loss of access. Verify the real T39 codec accepts valid results. Keep the graph and any model choice with T28.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Split the deterministic skill dispatcher from T28. T28 still owns grant derivation, bounded graph execution, model intent checks, history and streaming.

- in_progress — Connect the authorized T23–T25 skills to T39 with trusted T36-compatible readers and live grant checks. Keep dispatch internal to the agent package.

- in_review — PR #301 at 383d385. Hosted run 51540589986 passed. Independent review assigned. Round 1 checks authorized reads and drafts against T39. T28 owns graph and history integration.

- changes_requested — Round 1 on PR #301. Command substitution before planning, mismatched bound readers and empty partial vault results need correction.

- changes_requested — Fix 1 assigned at 383d385. Require an independent accepted command and exact trusted reader and selection bindings. Preserve partial coverage with zero excerpts for answers, drafts and history. Test each issue within the internal T81 scope.

- in_review — PR #301 at 485e290. Hosted run 51544932014 passed. Independent review assigned. Round 2 checks independent command selection, exact reader identity and partial vault results with zero hits.

- changes_requested — Round 2 on PR #301. Missing evidence drafts and oversized partial responses obscure gaps. T28 also needs fixed failure metadata for attempted calls.

- changes_requested — Fix 2 assigned at 485e290. Cover incomplete and oversized results for both answer and summary. Retain T25 gaps and record safe server-only failure metadata distinguishing attempted calls from missing readers. Keep live access and evidence withholding intact.

- in_review — PR #301 at b67e65e. Hosted run 51549875585 passed. Independent review assigned. Round 3 checks empty drafts, oversized partial results and server-only metadata for failed attempts.

- in_review — APPROVE. Hosted run 51549875585 passed. Round 3 approved. T39 command and selection bound to T05 grant and T36 readers. Lumen 10,000,000 fully diluted and 5,325,000 founder shares confirmed. Incomplete results preserve coverage and server-only tool history.

- done — PR #301 squash-merged at 0a14eb6. Round 3 approved. T39 command and selection bound to T05 grant and T36 readers. Lumen 10,000,000 fully diluted and 5,325,000 founder shares confirmed. Incomplete results preserve coverage and server-only tool history.
