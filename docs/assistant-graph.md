# Interactive assistant graph

The assistant accepts the private T39 request and the independently registered
binding, command and Compliance selection. It derives a single T05 grant from
verified worker authority. T81 pins the exact read or draft for that request.
The worker supplies the current session and resource verification as trusted
functions. The graph keeps those capabilities, the model, provider settings
and credentials outside the checkpoint.

## Worker integration

1. Verify the original actor and Auth session and obtain the exact registered
   request and authority before calling `createAssistantGraph`. Provision T36
   readers through the supplied factory using the binding, issued grant, ledger
   revision and Compliance selection it receives from the T81 binder.
2. For a configured model, use `assistantReadIntentSchema(command)` and the
   guarded T22 registry's reasoning handle. A disabled provider leaves the
   selected read on the deterministic path. The financing draft uses the trusted
   offline interpreter and requires confirmation. Closure belongs to the
   separately approved action path.
3. In the `stream` execution callback, pass `data`, `inputSchema` and `compile`
   to the T27 interactive checkpoint invoker under T78 ownership. Start
   with the supplied `input` and `signal`. For recovery, rebuild the same
   registered request and current capabilities and call T27's `recover(signal)`.
   Bind `checkAccess` to the original live session, run and grant. Bind
   `verifyResult` to current access to each cited resource, version, revision
   and selection. A denial withholds the result.
4. Forward the frames to the private T39 response and propagate disconnection
   through the cancellation signal. The stream emits up to three progress
   frames and one final frame after durable graph completion and another live
   result check. A recovered run can skip completed progress steps. A canceled
   consumer receives no final frame.

The graph follows a fixed selection, execution and verification sequence.
Each invocation has a deadline of at most 30 seconds and one model intent and
one skill dispatch. T81 supplies the inner tool deadline and T36 bounds its
queries. T22 reuses the request UUID as the model call ID for recovery and
enforces its reserved usage limits. Model replies with an invalid shape,
unrecognized source handle or a call that differs from the registered tool and
arguments are denied. A configured model denial or budget refusal yields an
unavailable result. Only the submitted query or selected measure and cutoff
reach the model through T05. Vault text and reviewed evidence remain outside
the model turn. The typed result comes directly from verified records or the
draft contract. Missing or partial evidence receives an explicit incomplete
status.

## Durable history and privacy

T27 and T66 commit the initial request, registered selection, exact routed call,
tool result, citations, coverage gaps, fixed attempt metadata and final
verification decision to the encrypted journal before a result can stream.
A restart restores the same plan and model mode and rechecks access before any
remaining work. The graph stores outcome frames in bounded ASCII chunks to fit
T66's record limits. A verified result above 36,000 bytes receives an incomplete
status with the coverage reason retained. The fixed attempt metadata and
checkpoint representation stay private. The HTTP route and approval continuation
are separate worker integrations.

T27 applies T52 on initial and recovery dispatch and state reads. T22 applies it
again at the pinned chat invocation. LangChain Core 1.5.5 checks
`LANGCHAIN_TRACING`, `LANGCHAIN_TRACING_V2`, `LANGSMITH_TRACING` and
`LANGSMITH_TRACING_V2` and can install configure-hook and verbose callbacks.
LangGraph 1.8.1 configures the same Core callback manager and inherits runnable
settings through shared async-local storage. LangSmith 0.14.6 supplies that
shared context. The T52 guard rejects ambient tracing, callback and diagnostic
configuration on each entry. Use the existing worker privacy configuration and
dedicated account.

No new settings or dependencies are needed. The existing LangGraph, LangChain
Core, LangGraph Checkpoint, LangSmith and Zod dependencies use MIT. OpenCharter
uses AGPL-3.0-or-later. Tests use the fictional Lumen fixture, injected readers,
an in-memory checkpoint journal and mocked model transport.

[Private protocol](agent-wire.md) · [Runtime privacy](agent-privacy.md) ·
[Checkpoint invoker](agent-checkpoints.md) · [Skills](assistant-skills.md) ·
[Runtime dependency decision](decisions/0019-agent-runtime.md) ·
[Pinned Core flags](https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/utils/callbacks.ts) ·
[Pinned Core callbacks](https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/callbacks/manager.ts) ·
[Pinned graph runtime](https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/index.ts)
