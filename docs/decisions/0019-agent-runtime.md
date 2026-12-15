# 0019 Agent runtime dependencies

| Field | Value |
| --- | --- |
| Status | accepted |
| Task | M3-T01 |

## Context

The agent workspace needs a local graph runtime and a provider-independent chat model interface.
[Decision 0002](0002-versions.md) anticipated LangGraph 1.7.6 and the full LangChain 1.6.9
package. The public npm registry listed LangGraph 1.8.1, LangChain Core 1.5.5 and LangChain 1.6.12
as the stable releases when this workspace was resolved. The chat model interface comes from
LangChain Core, so this workspace only installs the core package.

## Decision

| Dependency | Pin | Licence | Official source |
| --- | --- | --- | --- |
| Node.js | 24 LTS | MIT | [Release schedule](https://nodejs.org/en/about/previous-releases) |
| pnpm | 12.25.1 | MIT | [Release](https://github.com/pnpm/pnpm/releases/tag/v12.25.1) |
| `@langchain/langgraph` | 1.8.1 | MIT | [Release manifest](https://github.com/langchain-ai/langgraphjs/blob/%40langchain/langgraph%401.8.1/libs/langgraph-core/package.json) |
| `@langchain/core` | 1.5.5 | MIT | [Release manifest](https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/package.json) |
| `zod` | 4.6.7 | MIT | [npm package](https://www.npmjs.com/package/zod/v/4.6.7) |

LangGraph declares Node 18 or later, Core `^1.3.4` and Zod `^3.25.32 || ^4.2.0`.
LangChain Core declares Node 20 or later and depends on Zod `^4.6.6`.
OpenCharter's Node 24 runtime and pinned Core and Zod versions satisfy those declarations.
The private ESM workspace reuses the existing TypeScript 6.0.3, Node types 24.19.4 and Vitest 5.1.2
pins. Skills can declare workspace links to core and equity as they start using those packages.

The 18 new transitive package versions declare MIT in the public npm registry. This includes the
LangGraph SDK and in-memory checkpointer dependency and the LangSmith dependency pulled in by
LangChain Core. There are no additional copyleft or unusual terms among those additions. The SDK
resolves its optional React peers to the existing workspace versions.

## Offline operation and configuration

A unit test compiles a single LangGraph node and calls the deterministic `FakeChatModel` through
the `BaseChatModel` interface. A Zod schema validates its input and the node validates the text
returned by the fake model. Tests cover the expected answer, invalid input rejected before the
model call, and a model failure propagated to the caller.

The workspace exposes only the test fixture in source and has no production entry point, services
or runtime configuration. The test disables `LANGSMITH_TRACING`, `LANGSMITH_TRACING_V2`,
`LANGCHAIN_TRACING` and `LANGCHAIN_TRACING_V2` in its isolated environment and fails if a run
attempts to use `fetch`. There are no provider credentials, tracing clients, tools, checkpointers
or remote graph endpoints configured. The LangChain callback implementation checks all four
tracing flags. Future runtime entry points must keep implicit tracing off.
[Tracing flag implementation](https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/utils/callbacks.ts)
