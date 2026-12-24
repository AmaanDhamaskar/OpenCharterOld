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
   revision and Compliance selection it receives from the T81 binder. Supply
   an `AssistantOutputStore` backed by encrypted tool-result history under
   the same live session and owner.
2. For a configured model, use `assistantReadIntentSchema(command)` and the
   guarded T22 registry's reasoning handle. A disabled provider leaves the
   selected read on the deterministic path. The financing draft uses the trusted
   offline interpreter and requires confirmation. Closure belongs to the
   separately approved action path.
3. In the `stream` execution callback, pass `data`, `inputSchema` and `compile`
   to the T27 interactive checkpoint invoker. Supply an `exclusive` adapter
   that calls the T78 interactive guard once with the trusted binding and
   signal. Inside that guard's owned callback, await T27's `work(ownership)`,
   then call and await `invocation.complete(state)` with the durable state it
   returned. This final read and citation check uses the same owner and
   signal as the graph. Use the boolean from `complete` in T78's terminal
   status selector to choose `succeeded` for a verified result or `failed`
   for a failure. Return the state to T27 after T78 confirms settlement.
   For a new run, await T27's `start(input, signal)`. To recover a still-active
   read or draft, rebuild the same registered request and current capabilities
   and await `recover(signal, { completedStateSchema })` with the schema from
   the invocation. T27 advances outstanding tasks or, if the final checkpoint
   already committed, loads its authenticated state without invoking the graph.
   The same owned callback must call `invocation.complete(state)` and confirm
   settlement in both cases. Bind `checkAccess` to the original live session,
   run and grant. Bind `verifyResult` to current access to each cited resource,
   version, revision and selection.
4. Forward the frames to the private T39 response and propagate disconnection
   through the cancellation signal. The stream emits up to three progress
   frames and one final frame. It withholds a verified result until T78
   confirms terminal success. An unconfirmed settlement yields a fixed
   unavailable failure. A recovered run can skip completed progress steps.
   A canceled consumer receives no final frame.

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
coverage gaps, fixed attempt metadata and final verification decision to the
encrypted journal before a result can stream. The graph stores verified tool
results and citations up to 36,000 bytes in bounded ASCII checkpoint chunks.
For larger T39 frames, the worker commits the exact frame to encrypted
tool-result history and confirms its durable location before the graph saves
the sequence, payload UUID and SHA-256 digest. Complete and partial frames keep
their full evidence and coverage status within T66's checkpoint limits.

The output store verifies the live run and exact request binding on every
operation, including after restart. A write confirms an authenticated journal
commit. Retrying the same run, request and frame digest reuses its committed
record. A read authenticates the exact tool-result purpose, sequence and
payload UUID, and returns a caller-owned copy of the bounded frame. The graph
checks the digest, T39 framing and current evidence access before releasing it.
A failed write leaves the step recoverable. A missing or mismatched frame
withholds the result. Recovery restores the same plan and model mode and
rechecks current authority before continuing. The store capability, credentials,
attempt metadata and checkpoint representation stay private. The HTTP route
and approval continuation are separate worker integrations.

T27 applies the runtime privacy guard on initial and recovery dispatch and
state reads. T22 applies the guard again at the pinned chat invocation. The
assistant checks the live privacy environment before starting the skill, at
reader provisioning and before calling each reader or offline interpreter.
These checks cover work that resumes after an authorization await. LangChain
Core 1.5.5 checks `LANGCHAIN_TRACING`, `LANGCHAIN_TRACING_V2`,
`LANGSMITH_TRACING` and `LANGSMITH_TRACING_V2` and can install configure-hook
and verbose callbacks. LangGraph 1.8.1 configures the same Core callback
manager and inherits runnable settings through shared async-local storage.
LangSmith 0.14.6 supplies that shared context. The guard rejects hostile
environment and callback settings through dispatch and settlement. Use the
existing worker privacy configuration and dedicated account.

No new settings or dependencies are needed. The existing LangGraph, LangChain
Core, LangGraph Checkpoint, LangSmith and Zod dependencies use MIT. OpenCharter
uses AGPL-3.0-or-later. Tests use the fictional Lumen fixture, injected readers,
an in-memory checkpoint journal, an owner-bound output store and mocked model
transport. Tracing tests leave hostile environment settings enabled through
initial and recovered dispatch while asserting that provider, network,
callback and console sinks stay idle. Large-result tests check that every
read and verification happens under one live owner and that the final result
stays private through settlement. The worker integration test stops after the
actual final checkpoint commits, acquires a fresh owner and checks authorization
and citation verification again without repeating the model or reader. It
withholds the answer when authorization or settlement confirmation fails.

[Private protocol](agent-wire.md) · [Runtime privacy](agent-privacy.md) ·
[Checkpoint invoker](agent-checkpoints.md) · [Skills](assistant-skills.md) ·
[Runtime dependency decision](decisions/0019-agent-runtime.md) ·
[Pinned Core flags](https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/utils/callbacks.ts) ·
[Pinned Core callbacks](https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/callbacks/manager.ts) ·
[Pinned graph runtime](https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/index.ts)
