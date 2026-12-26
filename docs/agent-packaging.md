# Agent package boundary

The private Node 24 worker links `@opencharter/agent` through pnpm. Import its root from worker code
for the graph primitives and the provider-independent `BaseChatModel` type. The root uses the
`node` export condition, with TypeScript source resolved through the installed workspace link.
Internal paths are outside the package exports. The agent links `@opencharter/core` for grant
contracts and `@opencharter/equity` for server-side ledger reads. Skills still apply the relevant
authority checks before reading tenant data.

The web app and shared packages use application contracts. Keep agent imports, worker source and
provider SDKs out of their module graphs, including from re-exports and dynamic imports. Provider SDK
imports belong inside `packages/agent/src/models`. Keep provider and service credentials on the
worker and out of browser-visible environment variables.

Importing the package only loads graph primitives. Worker startup and model configuration are
unchanged. An unconfigured deployment or one with `LLM_ENABLED=0` or a zero model budget can
load the package without a model key. The package import reads no model settings and starts no
graph, provider client, tracing session or background job.

The packaging change adds workspace links only. The linked OpenCharter packages are
AGPL-3.0-or-later. The existing LangGraph, LangChain Core and Zod dependencies are MIT.
[Runtime versions and dependency licences](decisions/0019-agent-runtime.md)

`pnpm test` exercises the installed package through the worker in a separate Node process, checks
TypeScript resolution and tests source boundaries for the web app and shared packages. The
worker smoke test runs a local graph without a provider and rejects network use.

The source check reads literal specifiers in imports, re-exports, TypeScript import types and import
assignments, and direct `import()` and `require()` calls. It covers dot and literal bracket access
such as `module.require()` and `module["require"]()`, including parentheses and TypeScript
assertions around a callee or argument. Use package names with optional scopes and subpaths,
`node:` built-ins, or plain `./` and `../` paths.

The guard checks declared dependency aliases, normalized relative paths and canonical filesystem
targets. It also checks targets found through Node's CommonJS resolver and the repository's
TypeScript bundler resolution conventions, including extensionless paths. Local dependency links
are checked against their canonical workspace targets. The guard rejects package-local `#` imports,
paths through `node_modules`, absolute paths, filesystem and network URLs, percent escapes, and
query or fragment suffixes.

The check enforces repository conventions for workspace application source. It covers direct
syntax and the documented resolution conventions. Computed specifiers or property names, indirect
calls, custom loaders and custom resolver configuration are outside its scope. It cannot sandbox
executable code.
