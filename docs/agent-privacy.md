# Agent runtime privacy

OpenCharter runs agent graphs and chat models without implicit tracing. The encrypted run
journal is the application audit trail. `runWithAgentPrivacy` in
`packages/agent/src/privacy/runtime.ts` is the internal boundary for Node worker code.

## Network diagnostics

The Node web broker, private run history transport and worker model transport
refuse credentialed dispatch when Node network diagnostics or TLS key logging
are enabled. They check again immediately before dispatch, including after
authorization or DNS lookup. The web paths return their fixed unavailable
failure. Providers use the fixed transport failure reported through the model
adapter. The worker also checks diagnostics before creating a model reservation
for interactive calls, financing drafts or sweep explanations. If the check
refuses the request at that point, it uses the existing denial or fallback with
no budget charge. The worker retains the maximum charge for ambiguous outcomes
after a reservation has been committed.

The worker checks the same settings before each direct Supabase request. This
covers job polling and settlement, action resolution and execution, findings,
invocations, proposals, the journal, history, Vault selection, Compliance, and
the route's run registration and final read. Follow-up requests and retries
check the live process settings again. Guard failures use the operation's
existing unavailable path.

Native worker RPCs require HTTPS certificate verification. Run registration
and final reads use the [verified Agent Supabase transport](agent-https.md).
Each HTTPS call opens a fresh connection and verifies the certificate and
hostname using Node's trusted CAs, independently of the global fetch pool.
Keep `NODE_TLS_REJECT_UNAUTHORIZED` unset or set to `1` throughout the worker's
lifetime. The route refuses to dispatch when it is `0`. The configured local
`127.0.0.1` HTTP development gateway remains supported with safe settings.

Start both processes with `NODE_DEBUG`, `NODE_DEBUG_NATIVE` and
`SSLKEYLOGFILE` unset or empty. Stop and restart any process launched with
HTTP, HTTPS, HTTP2, NET or TLS debugging enabled because Node retains active
debug categories after environment changes. Remove `--tls-keylog` from both
the Node command line and `NODE_OPTIONS`. Node accepts underscore spellings and
quoted flags in `NODE_OPTIONS`. The transports also refuse startup through
`--env-file`, `--env-file-if-exists`, `--config-file` or the
`--experimental-config-file` and `--experimental-default-config-file` aliases
because those files can supply Node options. Use the service environment for
deployment settings. The worker's `start` and `dev` commands load the optional
repository-root `.env.local` after Node starts and before the worker imports its
application code. Existing environment values take precedence. Values in this
file cannot configure Node's startup, and unsafe diagnostic settings still
block credentialed dispatch. Other `NODE_OPTIONS` such as
`--enable-source-maps` work with these transports.

Credentialed Agent requests require Linux with a readable `/proc/self/environ`.
The guard uses that file to check the original process environment because
Node can retain TLS key logging after startup code clears `NODE_OPTIONS`. It
refuses dispatch when it cannot verify that environment.

On macOS or Windows, run the web server and worker in a Linux VM or development
container with procfs mounted to exercise protected Agent flows. Install the
repository's Node 24 and pnpm versions there and follow the
[M3 walkthrough](DEMO.md#m3-agent-core-exit-walkthrough).
The transport unit tests can use a synthetic startup environment for their
mocked requests. The real launch and startup checks run in isolated Node
processes. The live-evaluation runner has its own
[startup requirements](agent-evals.md#local-milestone-review).

The guard uses Node built-ins. OpenCharter is AGPL-3.0-or-later and the change
adds no dependencies.

## Integration

- Call `runWithAgentPrivacy(instance, method, ...args)` with the concrete compiled state graph
  or chat model. Use it for every supported entry, including fresh invocations, resumes,
  retries, nested calls and checkpoint operations. The boundary supports `invoke` on both
  targets, `generate` and `generatePrompt` on chat models, and `getState` and `updateState`
  on compiled state graphs. It checks callbacks in the supplied options and in the separate
  positional chat generation argument before starting the operation. Only chat generation
  methods accept array options for stop sequences. Other operations require object options
  when supplied.
- Call `runPlainToolWithAgentPrivacy(() => tool(...args))` inside a guarded graph node,
  immediately after authorization, deadline and cancellation checks that precede a plain
  tool call. Finish those checks and prepare the arguments before entering the callback.
  For the M3-T28 assistant execution node, the callback should directly call
  `runAssistantSkill` with the authorized readers and inputs. Import the helper from the
  internal runtime module.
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

The guard reads the real process environment at entry and again during dispatch. Set tracing and
verbosity flags to `false` or leave them unset. The guard rejects nonempty `LANGCHAIN_`,
`LANGGRAPH_`, `LANGSMITH_` and `OTEL_` settings except the disabled switches listed in the
implementation and `OTEL_SDK_DISABLED=true`. The same fixed diagnostic,
`AGENT_RUNTIME_UNSAFE_ENVIRONMENT`, covers unsafe settings detected before invocation, at a later
dispatch boundary or during settlement. A denial detected during execution also blocks later
work in that asynchronous scope, including pending work and nested calls. Each denied task
gets its own error so LangGraph can annotate it and route sibling failures independently.
Once the process settings are safe, a new invocation or checkpoint recovery can proceed in its
own scope.

Each guarded operation starts with a fresh disabled tracing context. The guard rejects active
ambient tracing contexts and context variables. It checks call options, instance settings,
bound graph settings and inherited runnable configuration for callbacks. It permits an empty
callback list or an empty standard callback manager and removes explicit callback values from
the forwarded arguments. Ambient callback, diagnostic, checkpoint and stream settings stay
outside the new operation. The caller resumes in its original context.

The guard adapts the pinned Core callback configuration and runnable context methods. Inside
a guarded scope, callback configuration checks the environment and arguments before it can
install a handler. Core's child context carries the runnable configuration that LangGraph needs
for graph work without constructing a LangSmith run tree or reading a LangSmith client profile.
The guard also checks the environment at entry to the chat generation adapter or Core tool handler,
since the pinned runtimes can yield after callback configuration. The adapters are scoped by Node
async-local storage and delegate to the original methods outside a guarded operation.
Guarded graphs also turn off LangGraph's retry warnings through the pinned `logWarning`
policy option. This covers graph defaults, node policies and functional tasks scheduled
inside a graph. Retries still use their configured conditions, limits and backoff. Outside
the guarded scope, LangGraph uses the original retry policies. Use the encrypted run journal
for worker diagnostics.

## Runtime limits

The boundary loads the Node LangGraph entry point to initialize the shared async-local storage.
Build graph and model instances in trusted code and keep their configuration stable throughout
execution. Use the internal guard for each plain tool and model call. Environment checks
run at the dispatch boundaries and at settlement. Work that has already entered an
authorized transport is subject to that transport's cancellation and authorization rules.

The boundary covers implicit tracing and diagnostics from the pinned runtimes. The worker
assumes trusted dependencies and runs without preloaded instrumentation, independent
OpenTelemetry exporters, direct LangSmith clients, or detached work started outside the guarded
scope. Review the callback, child-context and retry policy adapters when updating any
runtime pin.

## Pinned behavior and licences

- LangChain Core 1.5.5 (MIT) combines call and instance callbacks with the ambient runnable
  config, resolves tracing from the shared context and environment, and can add console and
  configure-hook callbacks. Its generation methods also accept positional callbacks.
  [Callback manager][callbacks], [flag resolution][flags], [runnable config][core-config],
  [child context][core-context], [chat methods][chat] and [tool dispatch][tools].
- LangGraph 1.8.1 (MIT) initializes Node async-local storage and configures the real compiled
  graph through Core's callback manager. [Node entry point][node], [Pregel config][graph-config]
  and [Pregel runtime][pregel]. The runtime prepares node and functional task retries
  from separate policies. It enables retry warnings by default and annotates individual
  task errors for routing. [Task scheduling][graph-call], [retry policy][retry-policy],
  [retry loop][retry] and [runner][runner].
- LangSmith 0.14.6 (MIT) is already transitive. Its shared context and client can choose
  tracing transport and read deployment configuration. [Shared context][context] and
  [client][client]. See [decision 0019][decision] for dependency pins and licences.

The regression tests use compiled graphs, a checkpoint saver and the pinned fake chat model.
They mock provider, network, console and callback sinks and keep hostile settings active through
dispatch and settlement. Separate cases cover same-node tool dispatch, retry diagnostics,
sibling error routing, pending work, overlapping calls and recovery with safe settings.

[callbacks]: https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/callbacks/manager.ts
[flags]: https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/utils/callbacks.ts
[chat]: https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/language_models/chat_models.ts
[tools]: https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/tools/index.ts
[core-context]: https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/singletons/async_local_storage/index.ts
[core-config]: https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/runnables/config.ts
[graph-config]: https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/utils/config.ts
[node]: https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/index.ts
[pregel]: https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/index.ts
[graph-call]: https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/call.ts
[retry-policy]: https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/utils/index.ts
[retry]: https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/retry.ts
[runner]: https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/src/pregel/runner.ts
[context]: https://github.com/langchain-ai/langsmith-javascript/blob/v0.14.6/src/lib/singletons/traceable.ts
[client]: https://github.com/langchain-ai/langsmith-javascript/blob/v0.14.6/src/lib/client.ts
[decision]: decisions/0019-agent-runtime.md
