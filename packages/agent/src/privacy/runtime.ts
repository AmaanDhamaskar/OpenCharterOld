import {
  CallbackManager,
  type Callbacks,
} from "@langchain/core/callbacks/manager";
import type { RunnableConfig } from "@langchain/core/runnables";
import {
  AsyncLocalStorageProviderSingleton,
  _CONTEXT_VARIABLES_KEY,
} from "@langchain/core/singletons";

const disabledSwitches = new Set([
  "LANGCHAIN_DEBUG",
  "LANGCHAIN_OTEL_ENABLED",
  "LANGCHAIN_TRACING",
  "LANGCHAIN_TRACING_V2",
  "LANGCHAIN_VERBOSE",
  "LANGSMITH_DEBUG",
  "LANGSMITH_OTEL_ENABLED",
  "LANGSMITH_TRACING",
  "LANGSMITH_TRACING_V2",
  "OTEL_ENABLED",
]);

type PrivacyFailure =
  | "AGENT_RUNTIME_UNSAFE_ENVIRONMENT"
  | "AGENT_RUNTIME_UNSAFE_CONTEXT"
  | "AGENT_RUNTIME_UNSAFE_CALLBACKS"
  | "AGENT_RUNTIME_UNSAFE_DIAGNOSTICS";

class AgentRuntimePrivacyError extends Error {
  readonly code: PrivacyFailure;

  constructor(code: PrivacyFailure) {
    super(code);
    this.name = "AgentRuntimePrivacyError";
    this.code = code;
  }
}

type PrivacySettings = {
  callbacks?: Callbacks;
  verbose?: boolean;
  debug?: boolean;
};

type RuntimeOptions = RunnableConfig & PrivacySettings;
type Runtime = PrivacySettings & { config?: RuntimeOptions };

function checkEnvironment() {
  for (const name of Object.keys(process.env)) {
    if (!/^(LANGCHAIN_|LANGGRAPH_|LANGSMITH_|OTEL_)/i.test(name)) {
      continue;
    }
    const value = process.env[name];
    if (
      value &&
      !(value === "false" && disabledSwitches.has(name.toUpperCase())) &&
      !(name.toUpperCase() === "OTEL_SDK_DISABLED" && value === "true")
    ) {
      throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSAFE_ENVIRONMENT");
    }
  }
}

function checkCallbacks(callbacks: Callbacks | undefined) {
  if (
    callbacks === undefined ||
    (Array.isArray(callbacks) && callbacks.length === 0) ||
    (callbacks instanceof CallbackManager &&
      Object.getPrototypeOf(callbacks) === CallbackManager.prototype &&
      callbacks.handlers.length === 0 &&
      callbacks.inheritableHandlers.length === 0)
  ) {
    return;
  }
  throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSAFE_CALLBACKS");
}

/**
 * Enter immediately before operating on a compiled graph or concrete chat
 * model. Pass the actual instance and the same options used by the operation.
 */
export function runWithAgentPrivacy<T>(
  runtime: Runtime,
  options: RuntimeOptions | undefined,
  operation: () => T,
): T {
  checkEnvironment();

  const storage = AsyncLocalStorageProviderSingleton.getInstance();
  const context: unknown = storage.getStore();
  if (
    context !== undefined &&
    (typeof context !== "object" ||
      context === null ||
      !("tracingEnabled" in context) ||
      context.tracingEnabled !== false ||
      _CONTEXT_VARIABLES_KEY in context)
  ) {
    throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSAFE_CONTEXT");
  }

  const inherited: RuntimeOptions | undefined =
    AsyncLocalStorageProviderSingleton.getRunnableConfig();
  for (const settings of [runtime, runtime.config, options, inherited]) {
    checkCallbacks(settings?.callbacks);
    if (settings?.verbose || settings?.debug) {
      throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSAFE_DIAGNOSTICS");
    }
  }

  // Keep LangGraph's inert node context and its checkpoint and stream config.
  // At the root, the pinned tracer reads tracingEnabled from this shared store.
  return context === undefined
    ? storage.run({ tracingEnabled: false }, operation)
    : operation();
}
