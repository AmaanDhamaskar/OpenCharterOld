import { AsyncLocalStorage } from "node:async_hooks";
import {
  CallbackManager,
  type Callbacks,
} from "@langchain/core/callbacks/manager";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { RunnableConfig } from "@langchain/core/runnables";
import {
  AsyncLocalStorageProviderSingleton,
  MockAsyncLocalStorage,
  _CONTEXT_VARIABLES_KEY,
} from "@langchain/core/singletons";
import { StructuredTool } from "@langchain/core/tools";
import {
  CompiledStateGraph,
  type RetryPolicy,
  type StreamMode,
} from "@langchain/langgraph";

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
  | "AGENT_RUNTIME_UNSAFE_DIAGNOSTICS"
  | "AGENT_RUNTIME_UNSUPPORTED_OPERATION";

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
  streamMode?: StreamMode | StreamMode[];
};

type RuntimeOptions = RunnableConfig & PrivacySettings;
type Runtime = PrivacySettings & { config?: RuntimeOptions };

const optionsIndex = {
  invoke: 1,
  generate: 1,
  generatePrompt: 1,
  getState: 0,
  updateState: 0,
} as const;

type Operation = keyof typeof optionsIndex;
type OperationMethod = (...args: never[]) => unknown;
type PrivacyScope = { environmentFailed?: true };
type RetrySettings = { retryPolicy?: RetryPolicy };
type RetryGraph = RetrySettings & {
  nodes: Record<string, RetrySettings>;
  getSubgraphs(): Iterable<[string, RetryGraph]>;
};

const privateExecution = new AsyncLocalStorage<PrivacyScope>();
const guardedDispatches = new WeakSet<object>();
const guardedRetrySettings = new WeakSet<RetrySettings>();
const disabledContext = Object.freeze({ tracingEnabled: false });
const childConfigKey = Symbol.for("lc:child_config");
const graphCallKey = "__pregel_call";

const callbackStreamModes = new Set<StreamMode>(["messages", "tools"]);

function checkEnvironment(scope = privateExecution.getStore()) {
  if (scope?.environmentFailed) {
    throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSAFE_ENVIRONMENT");
  }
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
      if (scope) {
        scope.environmentFailed = true;
      }
      throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSAFE_ENVIRONMENT");
    }
  }
}

/**
 * Call a plain tool immediately inside a guarded invocation, after
 * the caller has completed its authorization awaits.
 */
export function runPlainToolWithAgentPrivacy<Result>(
  dispatch: () => Result,
): Result {
  const scope = privateExecution.getStore();
  if (!scope) {
    throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSUPPORTED_OPERATION");
  }
  checkEnvironment(scope);
  return dispatch();
}

function quietRetryPolicy(policy: RetryPolicy | undefined) {
  return policy && { ...policy, logWarning: false };
}

function guardRetrySettings(target: RetrySettings) {
  if (!target.retryPolicy || guardedRetrySettings.has(target)) {
    return;
  }

  // Pinned LangGraph reads these fields when preparing a task or tick.
  // Each guarded run receives quiet policies. Outside calls keep the originals.
  let policy: RetryPolicy | undefined = target.retryPolicy;
  Object.defineProperty(target, "retryPolicy", {
    configurable: true,
    enumerable: true,
    get() {
      return privateExecution.getStore() ? quietRetryPolicy(policy) : policy;
    },
    set(value: RetryPolicy | undefined) {
      policy = value;
    },
  });
  guardedRetrySettings.add(target);
}

function guardGraphRetries(graph: RetryGraph, visited = new Set<RetryGraph>()) {
  if (visited.has(graph)) {
    return;
  }
  visited.add(graph);
  guardRetrySettings(graph);
  for (const node of Object.values(graph.nodes)) {
    guardRetrySettings(node);
  }
  for (const [, subgraph] of graph.getSubgraphs()) {
    guardGraphRetries(subgraph, visited);
  }
}

function guardTaskConfig(config: RuntimeOptions | undefined) {
  const call: unknown = config?.configurable?.[graphCallKey];
  if (typeof call !== "function") {
    return config;
  }
  return {
    ...config,
    configurable: {
      ...config?.configurable,
      // Functional tasks can supply a retry policy when they are scheduled.
      [graphCallKey]: (
        func: unknown,
        name: string,
        input: unknown,
        options: { retry?: RetryPolicy },
      ) => {
        checkEnvironment();
        return Reflect.apply(call, undefined, [
          func,
          name,
          input,
          { ...options, retry: quietRetryPolicy(options.retry) },
        ]);
      },
    },
  };
}

function checkCallbacks(callbacks: unknown) {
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

function checkSettings(settings?: RuntimeOptions) {
  checkCallbacks(settings?.callbacks);
  const streamMode = settings?.streamMode;
  const modes = Array.isArray(streamMode) ? streamMode : [streamMode];
  if (modes.some((mode) => mode && callbackStreamModes.has(mode))) {
    throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSAFE_CALLBACKS");
  }
  if (settings?.verbose || settings?.debug) {
    throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSAFE_DIAGNOSTICS");
  }
}

let hooksInstalled = false;

function installPrivacyHooks() {
  if (hooksInstalled) {
    return;
  }

  const configure = CallbackManager._configureSync;
  CallbackManager._configureSync = function (
    this: typeof CallbackManager,
    ...args
  ) {
    if (!privateExecution.getStore()) {
      return configure.apply(this, args);
    }

    // Both pinned runtimes reach this method before building callback managers.
    // Core's disabled trace context does not disable verbosity or env hooks.
    checkEnvironment();
    checkCallbacks(args[0]);
    checkCallbacks(args[1]);
    checkSettings(args[6]);
    return undefined;
  };

  const provider = AsyncLocalStorageProviderSingleton;
  const runWithConfig = provider.runWithConfig;
  provider.runWithConfig = function <T>(
    this: typeof provider,
    config: RuntimeOptions | undefined,
    callback: () => T,
    avoidCreatingRootRunTree?: boolean,
  ): T {
    if (!privateExecution.getStore()) {
      return Reflect.apply(runWithConfig, this, [
        config,
        callback,
        avoidCreatingRootRunTree,
      ]);
    }

    // Core otherwise constructs a disabled LangSmith RunTree, which can
    // still initialize a client and read deployment settings. Keep the
    // child config used by LangGraph without constructing that client.
    checkEnvironment();
    checkSettings(config);
    const context = avoidCreatingRootRunTree
      ? disabledContext
      : Object.freeze({
          ...disabledContext,
          extra: Object.freeze({ [childConfigKey]: guardTaskConfig(config) }),
        });
    return this.getInstance().run(context, callback);
  };

  const tool = StructuredTool.prototype;
  const callTool = tool.call;
  tool.call = function (this: StructuredTool, ...args) {
    if (privateExecution.getStore()) {
      checkEnvironment();
      guardDispatch(this, "_call");
    }
    return Reflect.apply(callTool, this, args);
  };

  hooksInstalled = true;
}

function guardDispatch(runtime: object, method: "_generate" | "_call") {
  if (guardedDispatches.has(runtime)) {
    return;
  }

  // Core awaits after configuring callbacks. Check again just before it
  // enters the concrete chat adapter or tool implementation.
  const dispatch: unknown = Reflect.get(runtime, method);
  if (typeof dispatch !== "function") {
    throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSUPPORTED_OPERATION");
  }
  const guarded = function (this: unknown, ...args: unknown[]) {
    if (privateExecution.getStore()) {
      checkEnvironment();
    }
    return Reflect.apply(dispatch, this, args);
  };
  if (!Reflect.set(runtime, method, guarded)) {
    throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSUPPORTED_OPERATION");
  }
  guardedDispatches.add(runtime);
}

/**
 * Check the arguments at their upstream positions and invoke the concrete
 * runtime directly. Each entry point has a different configuration signature.
 */
export function runWithAgentPrivacy<
  Method extends Operation,
  Target extends Runtime & Record<Method, OperationMethod>,
>(
  runtime: Target,
  method: Method,
  ...args: Parameters<Target[Method]>
): ReturnType<Target[Method]> {
  checkEnvironment();

  const isChat = runtime instanceof BaseChatModel;
  const isGraph = runtime instanceof CompiledStateGraph;
  const isGeneration = method === "generate" || method === "generatePrompt";
  const supportsMethod = isChat
    ? method === "invoke" || isGeneration
    : isGraph && !isGeneration;
  if (!Object.hasOwn(optionsIndex, method) || !supportsMethod) {
    throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSUPPORTED_OPERATION");
  }

  const storage = AsyncLocalStorageProviderSingleton.getInstance();
  if (storage instanceof MockAsyncLocalStorage) {
    throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSAFE_CONTEXT");
  }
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

  const callArgs: unknown[] = [...args];
  const index = optionsIndex[method];
  const callOptions: RuntimeOptions | string[] | undefined = args[index];
  let options: RuntimeOptions | undefined;
  if (Array.isArray(callOptions)) {
    if (!isGeneration) {
      throw new AgentRuntimePrivacyError("AGENT_RUNTIME_UNSUPPORTED_OPERATION");
    }
    if ("callbacks" in callOptions) {
      checkCallbacks(callOptions.callbacks);
    }
    callArgs[index] = [...callOptions];
  } else if (callOptions !== undefined) {
    // Forward a snapshot without the caller's callback value.
    const { callbacks, ...settings } = callOptions;
    checkCallbacks(callbacks);
    options = settings;
    if (Array.isArray(options.streamMode)) {
      options.streamMode = [...options.streamMode];
    }
    callArgs[index] = options;
  }
  if (isGeneration && args.length > 2) {
    checkCallbacks(args[2]);
    callArgs[2] = undefined;
  }

  const inherited: RuntimeOptions | undefined =
    AsyncLocalStorageProviderSingleton.getRunnableConfig();
  for (const settings of [runtime, runtime.config, options, inherited]) {
    checkSettings(settings);
  }

  installPrivacyHooks();
  if (isChat) {
    guardDispatch(runtime, "_generate");
  } else if (isGraph) {
    guardGraphRetries(runtime);
  }

  // A nested call has a fresh Core context and shares the enclosing failure
  // state. Separate top-level calls inherit neither state from each other.
  return privateExecution.run(privateExecution.getStore() ?? {}, () =>
    storage.run(Object.freeze({ ...disabledContext }), async () => {
      checkEnvironment();
      try {
        return await Reflect.apply(runtime[method], runtime, callArgs);
      } finally {
        // A final node or cleanup can change settings without calling Core
        // again. Fail with the fixed diagnostic on success and failure.
        checkEnvironment();
      }
    }),
  ) as ReturnType<Target[Method]>;
}
