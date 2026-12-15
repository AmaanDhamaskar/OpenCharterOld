# Agent runtime privacy

OpenCharter runs agent graphs and chat models without implicit tracing. The encrypted run
journal is the application audit trail. `runWithAgentPrivacy` in
`packages/agent/src/privacy/runtime.ts` is the internal boundary for Node worker code.

## Integration

- Call the boundary immediately before each operation on the concrete compiled graph or chat
  model. Pass that instance, the exact call options and a function that starts the operation.
  Check before fresh invocations, checkpoint or state operations, resumes, retries and every
  nested model or graph call. Keep stream creation and consumption within the guarded function.
- Build graphs, models and options in trusted worker code. Use plain options and no callbacks
  on applications' graph nodes, bound runnables or model adapters. Use typed graph updates or
  custom events for progress. LangGraph message and tool stream modes add internal handlers
  that can reach a nested call. Review those modes before supporting them at this boundary.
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
An empty callback list or empty standard callback manager is permitted. A root call enters a
disabled context in the same async-local storage used by both libraries. A nested call keeps
the existing inert context so it can still use the graph's state and stream configuration.

## Runtime limits

Use the Node LangGraph entry point in the private worker. Keep environment and instance
configuration stable during a run. Each operation entry rechecks the current settings,
including when a run resumes. The disabled async context also suppresses the pinned Core
tracer during asynchronous work. Global settings such as `LANGCHAIN_VERBOSE` can be read
later inside upstream code independently of that context. The guard assumes trusted
dependencies and worker code with no preloaded instrumentation, independent OpenTelemetry
exporter, direct LangSmith client use or background work started outside the guarded scope.
It provides no general network or logging sandbox.

## Pinned behavior and licences

- LangChain Core 1.5.5 (MIT) combines call and instance callbacks with the ambient runnable
  config, resolves tracing from the shared context and environment, and can add console and
  configure-hook callbacks. [Callback manager][callbacks] and [flag resolution][flags].
- LangGraph 1.8.1 (MIT) initializes Node async-local storage and configures the real compiled
  graph through Core's callback manager. [Node entry point][node] and [Pregel runtime][pregel].
- LangSmith 0.14.6 (MIT) is already transitive. Its shared context and client can choose
  tracing transport and read deployment configuration. [Shared context][context] and
  [client][client]. See [decision 0019][decision] for dependency pins and licences.

The regression tests use a compiled graph and a fake chat model. They stub the network and
console sinks and check that callbacks remain idle under hostile configuration.

[callbacks]: https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/callbacks/manager.ts
[flags]: https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/utils/callbacks.ts
[node]: https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/index.ts
[pregel]: https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/index.ts
[context]: https://github.com/langchain-ai/langsmith-sdk/blob/v0.14.6/js/src/singletons/traceable.ts
[client]: https://github.com/langchain-ai/langsmith-sdk/blob/v0.14.6/js/src/client.ts
[decision]: decisions/0019-agent-runtime.md
