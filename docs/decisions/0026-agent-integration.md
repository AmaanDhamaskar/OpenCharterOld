# 0026 Agent core integration and deployment

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-25 |
| Decided by | Orchestrator after [M3-T51 review](../reviews/tasks/M3-T51.md) |
| Task | [M3-T51](../tasks/M3/M3-T51-agent-exit.md) |

## Context

The original architecture described interactive runs as queue work,
checkpointing only as generic PostgreSQL state and model routing as a
normal startup dependency. The M3 implementation has distinct authority
and delivery paths that operators need to verify before activation.

## Decision

Serve interactive dispatch from the authenticated web broker through the
private worker's `POST /agent/run` route. Recheck the original live session,
exact grant and registered command before dispatch and before releasing a
result. Use the scoped, encrypted run-event journal for LangGraph
checkpoints and bind each operation to its current invocation owner.
Authorized history uses a separate private HTTP route and verifies the
viewer, sources, audit and final journal head before a web release.
[Interactive broker](../agent-web.md) · [Checkpoint journal](../agent-checkpoint-journal.md) · [History release](0025-history-release-state.md)

Use the tenant-scoped PostgreSQL queue for scheduled and targeted sweeps
and immutable decision jobs. The worker claims for one configured company.
A closure's exact recorded approval, live grants and current lease fence
`execute_agent_action_job`. The effect, history, audit and execution record
commit together. A subsequent lease-bound resolution confirms the receipt.
Approval, execution and graph settlement have distinct states. An edited
proposal's replacement needs its own approval. [Queue](0021-agent-queue.md) · [Decision jobs](../agent-decision-jobs.md) · [Closure](../agent-closure.md)

Keep interactive dispatch, polling, worker history and web history off by
default. Treat their verified gateway configuration as a deployment
attestation. Confirm actual commits over an independent connection before
setting it. Keep private proxy, node runtime and provider tracing out of the
request path. Model routes are optional and subject to explicit credentials,
validated outputs and checked budgets. Deterministic execution and offline
evaluations supply the exit evidence. [Deployment and checks](../DEMO.md#m3-agent-core-exit-walkthrough)

## Consequences

A worker can recover incomplete leased work only under a current binding.
A lost execution response can recover its original durable receipt. T107
settles intermediate decisions atomically, but expiry without a decision or
cancellation of the last sibling can leave an active run without eligible
work. Operators reconcile against immutable decisions and receipts using
authorized read-only inspection. Automatic terminal reconciliation for
these stranded runs remains a follow-up. [Recovery](../DEMO.md#recover-or-reconcile-a-run)

M3 covers cited reads, initial draft skills, record-integrity and deadline
sweeps, the Compliance closure and authorized run history. Production
email, web and MCP ingestion and other external effects remain future work.
The pre-fence T16 SQL race is retained alongside the real fenced worker
retry and browser checks. The milestone reviewer owns the independent
security audit and repeats the exit suite on the integrated milestone head.

No new dependencies or storage are required. Tests reuse the runtime pins
and MIT-licensed Node.js, LangGraph, LangChain Core and Zod. Playwright
uses Apache-2.0, PostgreSQL and pg_cron use the PostgreSQL License, and
OpenCharter uses AGPL-3.0-or-later. [Runtime licences](0019-agent-runtime.md) · [CI licences](../CI.md)

## Alternatives considered

A single queued transport for interactive requests and poller tasks would
require a durable user-session handoff and separate stream delivery. The
brokered session provides live authorization and response cancellation,
while the existing queue lease gives background work a server-owned retry
boundary.
