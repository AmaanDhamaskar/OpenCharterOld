# M3-T137 Render verified interactive run details and decision provenance

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T137-history-detail-view |
| Base | milestone/M3 |
| Depends on | T86, T106, T107, T134, T135 |
| Requirements | AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Render the verified T134 AgentHistoryDetail from T135 as a read-only account. Distinguish a run status from the state of a proposal or effect.

## Scope

New presentation components under apps/web/components/agent/history, focused rendering tests and docs/agent-history-detail.md. Reuse existing result and timestamp presentation. No UI shell, routes, transport, new authority, source fetching, decisions, simulator handoff or effect controls.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Show the run ID, task, workspace and observed status. For authorized assistant details show original input, exact selection, tool and its recorded state, actual output and sources. Reuse T86 read-only output including incomplete answers and drafts. Use accessible structure, plain language, exact strings, unambiguous identifiers and escaped inert text. Keep source identifiers visible as provenance. Never construct active URLs from content.
- [ ] Show closure input and ordered action versions with exact evidence, effect, decision identity, actor and timestamps, replacement links by ID and confirmed execution details when present. Treat states as observations. Never infer an execution, live worker or pending decision from run status. Cover the T107 case where a run remains active after a replacement expires or its final sibling is cancelled.
- [ ] Test status-only and partial runs, separate tool selection and completion, cited answers and drafts, edits, approval with and without execution, rejection, expired or cancelled replacements and inert untrusted content. Document integration for T50 and how to clear details on context changes.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate T50 detail rendering and tests from authorized navigation and browser integration.

- in_progress — Use T134 verified detail and T86 read-only results. Show decisions and receipts separately from run status. Keep navigation in T50.

- in_review — PR #379 at f210832. Hosted run 51801995506 passed. Independent review assigned. T86 output and verified closure details display the recorded action and tool state independently of observed run status.

- in_review — APPROVE. Hosted run 51801995506 passed. Round 1 approved. Read-only history keeps decisions and execution distinct from status, including expired replacements and cancelled jobs.

- done — PR #379 squash-merged at 8032093. Round 1 approved. Read-only history keeps decisions and execution distinct from status, including expired replacements and cancelled jobs.
