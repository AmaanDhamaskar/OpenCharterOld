# M3-T104 Derive a read-only account of an interactive graph from authenticated events

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T104-history-projection |
| Base | milestone/M3 |
| Depends on | T28, T29, T66, T93 |
| Requirements | AG-1, AG-5, AG-6, AG-9 |
| Security-sensitive | yes |

## Goal

Extract a bounded, ordered record for T50 without running a graph, approval, tool or model.

## Scope

packages/agent read-only history projection through the existing root worker boundary, tests and docs/agent-history-projection.md. No RPCs, browser imports, execution or permission changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Validate T66 checkpoint and write lineage, exact trusted run binding and registered request. Project T28 selections, tool calls, incomplete or verified results and citations, plus T29 proposal, pause, decision and outcome references. Include T93 external results only after verifying the exact frame and reference via an injected authenticated reader. Treat data as private until the worker separately checks current authority and evidence. Do not infer approval or execution from a pause.
- [ ] Exercise real assistant and closure journal fixtures with restart, multiple phases, lost replies, an incomplete prefix and malformed or cross-run records. Check bounds, exact input, action and citation identity, no raw checkpoints, hidden instructions, credentials, callbacks or dispatch. Document which decision and replacement details need independent live receipts.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T50 needs an independently tested, non-executing decoder for the T28 and T29 checkpoint formats.

- in_progress — Validate T28 and T29 journal lineage without graph execution. Bind T93 external outputs to authenticated request bytes and the exact frame. Verify scheduled tasks independently of supplied interrupt writes as in T92.

- in_review — PR #355 at fbc47b7. Hosted run 51706542569 passed. Independent review assigned. Review read-only graph history, task lineage and external result binding.

- changes_requested — Round 1 on PR #355. Valid verified incomplete answers and unset Compliance filters can fail projection.

- changes_requested — Fix 1 assigned at fbc47b7. Preserve verified incomplete results and normalize absent list filters as T88 does. Add both real journal regressions.

- in_review — PR #355 at 21793ed. Hosted run 51711036436 passed. Independent review assigned. Round 2 covers both real graph regressions.

- in_review — APPROVE. Hosted run 51711036436 passed. Round 2 approved. Read-only history validates T28 and T29 lineage and retains verified incomplete answers.

- done — PR #355 squash-merged at 458ebc2. Round 2 approved. Read-only history validates T28 and T29 lineage and retains verified incomplete answers.
