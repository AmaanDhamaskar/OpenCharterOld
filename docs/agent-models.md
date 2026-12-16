# Worker model registry

The private Node worker builds a registry with `createWorkerModelRegistry`, using the verified
interactive run session, its server-derived authority projection and a trusted Zod response schema.
The same captured run goes to the input boundary and to the authenticated budget guard. Reuse the
registry for that run and schema. The worker registry is the only production importer of the internal
model preparation module. It passes the prepared attempt directly to the authenticated budget guard.
Scheduled runs require their own authorized budget binding.

`getModel(task)` resolves `default`, `extraction`, `drafting` or `reasoning`. Each
returned handle exposes only `invoke(callId, sources, signal?)`. Generate call IDs in the worker
and reuse the same ID when retrying an interrupted call. Use the returned `parseIntent` for tool
intents so the granted tools and source handles come from the same turn. Tool execution still
requires its own authority checks.

## Configuration

See [model settings](agent-model-settings.md) for the deployment variables, token and price
bounds, and a complete override. A task without an override inherits the configured default route.
A partial override is a configuration error. Disabled deployments, unconfigured billing bounds,
or invalid run authority yield no model. The registry uses the worker's settings snapshot for
the lifetime of the run. Credentials remain in the settings module's private store and reach
only the guarded transport for the selected route. The registry and handles expose no settings,
credentials, raw LangChain instances, callbacks, batch or streaming methods.

## Invocation

The input boundary prepares labelled model-safe sources for the bound run. A candidate response
must pass the provider dialect's schema constraints and the exact Zod schema bound at construction.
The budget guard commits and verifies each reservation before dispatch and checks verified usage,
settlement and live authorization before releasing output. All handles in the worker for the same
company and run share the local usage halt, including handles bound to a different schema. Invalid
usage or an overrun prevents subsequent dispatch even when the settlement never commits. Denials
use a fixed result. See
[worker model metering](agent-metering.md) and the [OpenAI and compatible](agent-openai.md),
[Anthropic](agent-anthropic.md) and [Google](agent-google.md) dialects.

Every adapter invokes its private LangChain chat model through the [privacy guard](agent-privacy.md).
The Node-only `@opencharter/agent` entry point also exposes `runWithAgentPrivacy` for
trusted graph dispatch. Apply it to each graph entry, including resume and checkpoint operations.
The guard rechecks ambient tracing and callbacks each time. If privacy checks deny a call after
the reservation, metering retains the conservative charge.

## Dependencies and tests

The registry uses the existing LangChain Core (MIT), LangGraph (MIT), LangSmith (MIT, transitive)
and Zod (MIT) dependencies. Versions and upstream sources are recorded in
[decision 0019](decisions/0019-agent-runtime.md). The adapters use the existing bounded HTTPS
transport. Tests use fictional fixtures and mock all provider transport.
