# Agent runtime privacy

OpenCharter runs agent graphs and chat models without implicit tracing. The encrypted run
journal is the application audit trail. `runWithAgentPrivacy` in
`packages/agent/src/privacy/runtime.ts` is the internal boundary for Node worker code.

## Integration

- Call `runWithAgentPrivacy(instance, method, ...args)` with the concrete compiled state graph
  or chat model. Use it for every supported entry, including fresh invocations, resumes,
  retries, nested calls and checkpoint operations. The boundary supports `invoke` on both
  targets, `generate` and `generatePrompt` on chat models, and `getState` and `updateState`
  on compiled state graphs. It checks callbacks in the supplied options and in the separate
  positional chat generation argument before starting the operation. Only chat generation
  methods accept array options for stop sequences. Other operations require object options
  when supplied.
- Build graphs, models and plain options in trusted worker code. Keep callbacks out of graph
  nodes and provider adapters. Use typed graph updates or custom events for progress. The
  boundary denies graph message and tool stream modes because LangGraph adds callbacks for
  them. Lazy streaming and state history need guarded creation and consumption before use.
- Supply required run options explicitly at each call, including the authorized thread and
  checkpoint identifiers for state operations and nested graph invocations. Pass only the
  configuration that the worker intends to use for that operation. Automatic LangGraph
  subgraph execution that relies on the parent's graph state, checkpoint namespace or stream
  writer requires a verified integration before use.
- Use separate provider and checkpoint transports through their existing authorization and
  configuration. The guard covers implicit tracing. Provider requests still need the model
  spend and authorization checks, and checkpoint operations still need tenant scope and
  encryption.

The guard reads the real process environment on every entry. Set tracing and verbosity flags
to `false` or leave them unset. It rejects nonempty `LANGCHAIN_`, `LANGGRAPH_`, `LANGSMITH_`
and `OTEL_` settings except the disabled switches listed in the implementation and
`OTEL_SDK_DISABLED=true`. This also denies tracing destinations, profile configuration,
debug settings and transport-selection settings before LangSmith can read them. Denials
use fixed error codes. The guard neither changes environment variables nor installs hooks.

The guard rejects ambient tracing contexts and configure hooks. It checks call options,
instance settings, bound graph settings and inherited runnable configuration for callbacks.
An empty callback list or empty standard callback manager is permitted. The guard checks and
removes explicit callback values from the arguments it forwards. Every dispatch installs a
fresh disabled context in the shared async-local storage, including calls from graph nodes.
Both libraries resolve ambient configuration again during dispatch, so the guard leaves the
caller's store outside the operation for its entire asynchronous execution. This discards
ambient runnable configuration, including callback, diagnostic, checkpoint and stream settings.
The caller resumes in its original context.

## Runtime limits

The boundary loads the Node LangGraph entry point to initialize the shared async-local
storage in the private worker. Keep process environment, graph-bound configuration and model
settings stable throughout each operation. Each operation entry rechecks the current settings,
including when a run resumes. Global settings such as `LANGCHAIN_VERBOSE` can be read later
inside upstream code independently of the disabled context. The guard assumes trusted
dependencies and worker code with no preloaded instrumentation, independent OpenTelemetry
exporter, direct LangSmith client use or background work started outside the guarded scope.
Its scope is implicit tracing and diagnostics from the pinned runtimes.

## Pinned behavior and licences

- LangChain Core 1.5.5 (MIT) combines call and instance callbacks with the ambient runnable
  config, resolves tracing from the shared context and environment, and can add console and
  configure-hook callbacks. Its generation methods also accept positional callbacks.
  [Callback manager][callbacks], [flag resolution][flags], [runnable config][core-config] and
  [chat methods][chat].
- LangGraph 1.8.1 (MIT) initializes Node async-local storage and configures the real compiled
  graph through Core's callback manager. [Node entry point][node], [Pregel config][graph-config]
  and [Pregel runtime][pregel].
- LangSmith 0.14.6 (MIT) is already transitive. Its shared context and client can choose
  tracing transport and read deployment configuration. [Shared context][context] and
  [client][client]. See [decision 0019][decision] for dependency pins and licences.

The regression tests use a compiled graph and a fake chat model. They stub the network and
console sinks and check that changing inherited settings stay outside both runtimes during
asynchronous and nested calls.

[callbacks]: https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/callbacks/manager.ts
[flags]: https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/utils/callbacks.ts
[chat]: https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/language_models/chat_models.ts
[core-config]: https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/runnables/config.ts
[graph-config]: https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/utils/config.ts
[node]: https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/index.ts
[pregel]: https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/index.ts
[context]: https://github.com/langchain-ai/langsmith-javascript/blob/v0.14.6/src/lib/singletons/traceable.ts
[client]: https://github.com/langchain-ai/langsmith-javascript/blob/v0.14.6/src/lib/client.ts
[decision]: decisions/0019-agent-runtime.md
