import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CallbackManager } from "@langchain/core/callbacks/manager";
import {
  registerConfigureHook,
  setContextVariable,
} from "@langchain/core/context";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { StringPromptValue } from "@langchain/core/prompt_values";
import type { RunnableConfig } from "@langchain/core/runnables";
import { AsyncLocalStorageProviderSingleton } from "@langchain/core/singletons";
import { DynamicTool } from "@langchain/core/tools";
import { FakeChatModel } from "@langchain/core/utils/testing";
import {
  END,
  MemorySaver,
  START,
  StateGraph,
  task,
} from "@langchain/langgraph";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  runPlainToolWithAgentPrivacy,
  runWithAgentPrivacy,
} from "./runtime.ts";

const prompt = "Fictional private prompt";
const state = z.object({ prompt: z.string(), answer: z.string().optional() });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function invokeChat(model: BaseChatModel, options?: RunnableConfig) {
  return runWithAgentPrivacy(model, "invoke", prompt, options);
}

function buildGraph(
  model: BaseChatModel,
  beforeChat?: () => Promise<void>,
  checkpointer?: MemorySaver,
) {
  return new StateGraph(state)
    .addNode("chat", async () => {
      await beforeChat?.();
      const reply = await invokeChat(model);
      return { answer: z.string().parse(reply.content) };
    })
    .addEdge(START, "chat")
    .addEdge("chat", END)
    .compile({ checkpointer });
}

async function invokeGraph(
  graph: ReturnType<typeof buildGraph>,
  options?: RunnableConfig,
) {
  return runWithAgentPrivacy(graph, "invoke", { prompt }, options);
}

describe("private agent runtime", () => {
  const fetch = vi.fn(async () => {
    throw new Error("Unexpected network request");
  });
  const handleChainStart = vi.fn();
  const handleChatModelStart = vi.fn();
  const callbacks = [{ handleChainStart, handleChatModelStart }];
  const storage = AsyncLocalStorageProviderSingleton.getInstance();

  beforeEach(() => {
    for (const name of Object.keys(process.env)) {
      if (/^(LANGCHAIN_|LANGGRAPH_|LANGSMITH_|OTEL_)/i.test(name)) {
        vi.stubEnv(name, undefined);
      }
    }
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetch);
    for (const method of ["debug", "error", "info", "log", "warn"] as const) {
      vi.spyOn(console, method).mockImplementation(() => {});
    }
  });

  afterEach(() => {
    try {
      expect(fetch).not.toHaveBeenCalled();
      expect(handleChainStart).not.toHaveBeenCalled();
      expect(handleChatModelStart).not.toHaveBeenCalled();
      for (const method of ["debug", "error", "info", "log", "warn"] as const) {
        expect(console[method]).not.toHaveBeenCalled();
      }
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("retains and restores the shared context under native Node execution", () => {
    const moduleUrl = new URL("./runtime.ts", import.meta.url).href;
    const cwd = fileURLToPath(new URL("../../", import.meta.url));
    const script = `
      globalThis.fetch = () => {
        process.exitCode = 1;
        throw new Error("Unexpected network request");
      };
      const { runWithAgentPrivacy } = await import(process.argv[1]);
      const { AsyncLocalStorageProviderSingleton } =
        await import("@langchain/core/singletons");
      const { FakeChatModel } = await import("@langchain/core/utils/testing");
      const storage = AsyncLocalStorageProviderSingleton.getInstance();
      const caller = { tracingEnabled: false };
      const model = new FakeChatModel({});
      const generate = model._generate.bind(model);
      model._generate = async (...args) => {
        const active = storage.getStore();
        await Promise.resolve();
        if (
          active?.tracingEnabled !== false ||
          active === caller ||
          storage.getStore() !== active
        ) {
          throw new Error("Isolated tracing context was lost");
        }
        return generate(...args);
      };

      const pending = runWithAgentPrivacy(model, "invoke", "ready");
      if (storage.getStore() !== undefined || (await pending).content !== "ready") {
        throw new Error("Root call did not restore the outer scope");
      }
      if (storage.getStore() !== undefined) {
        throw new Error("Root call leaked its context");
      }

      await storage.run(caller, async () => {
        await runWithAgentPrivacy(model, "invoke", "ready");
        if (storage.getStore() !== caller) {
          throw new Error("Nested call did not restore the caller context");
        }
      });
      if (storage.getStore() !== undefined) {
        throw new Error("Nested call leaked its context");
      }
    `;
    const child = spawnSync(
      process.execPath,
      ["--input-type=module", "--eval", script, moduleUrl],
      { cwd, env: {}, stdio: "ignore", timeout: 4_000 },
    );
    expect(child.status).toBe(0);
  });

  it("runs a compiled graph and fake chat with tracing disabled", async () => {
    vi.stubEnv("LANGCHAIN_TRACING", "false");
    vi.stubEnv("LANGCHAIN_TRACING_V2", "false");
    vi.stubEnv("LANGSMITH_TRACING", "false");
    vi.stubEnv("LANGSMITH_TRACING_V2", "false");
    const model = new FakeChatModel({});
    await expect(invokeGraph(buildGraph(model))).resolves.toMatchObject({
      prompt,
      answer: prompt,
    });
    await expect(invokeChat(model)).resolves.toMatchObject({ content: prompt });
    expect(process.env.LANGCHAIN_TRACING).toBe("false");
    expect(storage.getStore()).toBeUndefined();
  });

  it.each([
    ["LANGCHAIN_TRACING", "true"],
    ["LANGCHAIN_TRACING_V2", "true"],
    ["LANGSMITH_TRACING", "true"],
    ["LANGSMITH_TRACING_V2", "true"],
    ["LANGCHAIN_VERBOSE", "true"],
    ["LANGSMITH_DEBUG", "true"],
    ["LANGCHAIN_OTEL_ENABLED", "true"],
    ["LANGSMITH_OTEL_ENABLED", "true"],
    ["OTEL_ENABLED", "true"],
    ["LANGSMITH_TRACING_MODE", "otel"],
    ["OTEL_EXPORTER_OTLP_ENDPOINT", "fixture-value"],
    ["LANGSMITH_ENDPOINT", "fixture-value"],
    ["LANGSMITH_TRACING", "fixture-value"],
  ])(
    "denies unsafe %s before invoking a graph or chat model",
    async (name, value) => {
      const model = new FakeChatModel({});
      const graph = buildGraph(model);
      const graphInvoke = vi.spyOn(graph, "invoke");
      const modelInvoke = vi.spyOn(model, "invoke");
      vi.stubEnv(name, value);

      const diagnostic = {
        code: "AGENT_RUNTIME_UNSAFE_ENVIRONMENT",
        message: "AGENT_RUNTIME_UNSAFE_ENVIRONMENT",
      };
      await expect(invokeGraph(graph)).rejects.toMatchObject(diagnostic);
      await expect(invokeChat(model)).rejects.toMatchObject(diagnostic);
      expect(graphInvoke).not.toHaveBeenCalled();
      expect(modelInvoke).not.toHaveBeenCalled();
      expect(process.env[name]).toBe(value);
    },
  );

  it("denies call-site and bound callbacks on graphs and chat models", async () => {
    const model = new FakeChatModel({});
    const graph = buildGraph(model);
    const boundGraph = graph.withConfig({
      callbacks: CallbackManager.fromHandlers(callbacks[0]),
    });
    const boundModel = new FakeChatModel({ callbacks });
    const diagnostic = { code: "AGENT_RUNTIME_UNSAFE_CALLBACKS" };

    await expect(invokeGraph(graph, { callbacks })).rejects.toMatchObject(
      diagnostic,
    );
    await expect(
      invokeGraph(boundGraph, { callbacks: [] }),
    ).rejects.toMatchObject(diagnostic);
    await expect(invokeChat(model, { callbacks })).rejects.toMatchObject(
      diagnostic,
    );
    await expect(
      invokeChat(boundModel, { callbacks: [] }),
    ).rejects.toMatchObject(diagnostic);
  });

  it("denies callback-bearing array options before either invoke method starts", () => {
    const model = new FakeChatModel({});
    const graph = buildGraph(model);
    const modelInvoke = vi.spyOn(model, "invoke");
    const graphInvoke = vi.spyOn(graph, "invoke");
    const options = Object.assign(["fixture stop"], { callbacks });
    const diagnostic = "AGENT_RUNTIME_UNSUPPORTED_OPERATION";

    expect(() => runWithAgentPrivacy(model, "invoke", prompt, options)).toThrow(
      diagnostic,
    );
    expect(() =>
      runWithAgentPrivacy(graph, "invoke", { prompt }, options),
    ).toThrow(diagnostic);
    expect(modelInvoke).not.toHaveBeenCalled();
    expect(graphInvoke).not.toHaveBeenCalled();
  });

  it.each(["graph", "chat"])(
    "reads call-option callbacks once before %s invocation",
    async (target) => {
      const model = new FakeChatModel({});
      const readCallbacks = vi.fn(() => callbacks).mockReturnValueOnce([]);
      const options = {
        get callbacks() {
          return readCallbacks();
        },
      };

      if (target === "graph") {
        await expect(
          invokeGraph(buildGraph(model), options),
        ).resolves.toMatchObject({ answer: prompt });
      } else {
        await expect(invokeChat(model, options)).resolves.toMatchObject({
          content: prompt,
        });
      }
      expect(readCallbacks).toHaveBeenCalledTimes(1);
    },
  );

  it("denies positional chat callbacks before either generation method starts", () => {
    const model = new FakeChatModel({});
    const generate = vi.spyOn(model, "generate");
    const generatePrompt = vi.spyOn(model, "generatePrompt");
    const promptValues = [new StringPromptValue(prompt)];
    const diagnostic = "AGENT_RUNTIME_UNSAFE_CALLBACKS";

    expect(() =>
      runWithAgentPrivacy(model, "generate", [[prompt]], undefined, callbacks),
    ).toThrow(diagnostic);
    expect(() =>
      runWithAgentPrivacy(
        model,
        "generatePrompt",
        promptValues,
        ["fixture stop"],
        CallbackManager.fromHandlers(callbacks[0]),
      ),
    ).toThrow(diagnostic);
    expect(generate).not.toHaveBeenCalled();
    expect(generatePrompt).not.toHaveBeenCalled();
  });

  it("runs guarded chat generation with safe options and callbacks", async () => {
    const model = new FakeChatModel({});
    await expect(
      runWithAgentPrivacy(model, "generate", [[prompt]], {}, []),
    ).resolves.toMatchObject({ generations: [[{ text: prompt }]] });
    await expect(
      runWithAgentPrivacy(
        model,
        "generatePrompt",
        [new StringPromptValue(prompt)],
        ["fixture stop"],
        new CallbackManager(),
      ),
    ).resolves.toMatchObject({ generations: [[{ text: "fixture stop" }]] });
  });

  it("checks state operation options before using the checkpointer", async () => {
    const model = new FakeChatModel({});
    const graph = buildGraph(model, undefined, new MemorySaver());
    const config = { configurable: { thread_id: "fictional-thread" } };
    const getState = vi.spyOn(graph, "getState");
    const updateState = vi.spyOn(graph, "updateState");
    const unsafe = { ...config, callbacks };
    const diagnostic = "AGENT_RUNTIME_UNSAFE_CALLBACKS";

    expect(() => runWithAgentPrivacy(graph, "getState", unsafe)).toThrow(
      diagnostic,
    );
    expect(() =>
      runWithAgentPrivacy(graph, "updateState", unsafe, { prompt }),
    ).toThrow(diagnostic);
    expect(getState).not.toHaveBeenCalled();
    expect(updateState).not.toHaveBeenCalled();

    await invokeGraph(graph, config);
    await runWithAgentPrivacy(graph, "updateState", config, {
      answer: "Fictional update",
    });
    const snapshot = await runWithAgentPrivacy(graph, "getState", config);
    expect(snapshot.values).toEqual({ prompt, answer: "Fictional update" });
  });

  it("denies callback-backed graph stream modes before invocation", () => {
    const graph = buildGraph(new FakeChatModel({}));
    const invoke = vi.spyOn(graph, "invoke");
    const options = { streamMode: "messages" } as const;
    expect(() =>
      runWithAgentPrivacy(graph, "invoke", { prompt }, options),
    ).toThrow("AGENT_RUNTIME_UNSAFE_CALLBACKS");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("denies a runnable binding in place of a concrete model", () => {
    const model = new FakeChatModel({});
    const bound = model.withConfig({ callbacks });
    const invoke = vi.spyOn(bound, "invoke");
    expect(() => runWithAgentPrivacy(bound, "invoke", prompt)).toThrow(
      "AGENT_RUNTIME_UNSUPPORTED_OPERATION",
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it("denies inherited callbacks in a disabled context", async () => {
    const model = new FakeChatModel({});
    const graph = buildGraph(model);
    const context = {
      tracingEnabled: false,
      extra: { [Symbol.for("lc:child_config")]: { callbacks } },
    };
    const diagnostic = { code: "AGENT_RUNTIME_UNSAFE_CALLBACKS" };

    await storage.run(context, async () => {
      await expect(invokeGraph(graph)).rejects.toMatchObject(diagnostic);
      await expect(invokeChat(model)).rejects.toMatchObject(diagnostic);
      expect(storage.getStore()).toBe(context);
    });
  });

  it.each([
    ["graph", "async caller"],
    ["chat", "async caller"],
    ["graph", "graph node"],
    ["chat", "graph node"],
  ] as const)(
    "isolates %s dispatch from changing inherited settings in a %s",
    async (target, caller) => {
      const model = new FakeChatModel({});
      const graph = buildGraph(model);
      const readCallbacks = vi.fn(() => callbacks).mockReturnValueOnce([]);
      const readTracingEnabled = vi.fn(() => true).mockReturnValueOnce(false);
      const readVerbose = vi.fn(() => true).mockReturnValueOnce(false);
      const readDebug = vi.fn(() => true).mockReturnValueOnce(false);
      const readStreamMode = vi
        .fn<() => "values" | "messages">(() => "messages")
        .mockReturnValueOnce("values");
      const readConfigurable = vi.fn(() => ({ thread_id: "ambient-thread" }));
      const context = {
        get tracingEnabled() {
          return readTracingEnabled();
        },
        extra: {
          [Symbol.for("lc:child_config")]: {
            get callbacks() {
              return readCallbacks();
            },
            get verbose() {
              return readVerbose();
            },
            get debug() {
              return readDebug();
            },
            get streamMode() {
              return readStreamMode();
            },
            get configurable() {
              return readConfigurable();
            },
          },
        },
      };

      const invokeFromCaller = async () => {
        const callerContext = storage.getStore();
        await storage.run(context, async () => {
          await Promise.resolve();
          if (target === "graph") {
            await expect(invokeGraph(graph)).resolves.toMatchObject({
              answer: prompt,
            });
          } else {
            await expect(invokeChat(model)).resolves.toMatchObject({
              content: prompt,
            });
          }
          expect(storage.getStore()).toBe(context);
        });
        expect(storage.getStore()).toBe(callerContext);
      };

      if (caller === "graph node") {
        const outerGraph = buildGraph(model, invokeFromCaller);
        await expect(invokeGraph(outerGraph)).resolves.toMatchObject({
          answer: prompt,
        });
      } else {
        await invokeFromCaller();
      }

      for (const read of [
        readCallbacks,
        readTracingEnabled,
        readVerbose,
        readDebug,
        readStreamMode,
      ]) {
        expect(read).toHaveBeenCalledTimes(1);
      }
      expect(readConfigurable).not.toHaveBeenCalled();
    },
  );

  it("denies ambient configure hooks even with tracing disabled", async () => {
    const model = new FakeChatModel({});
    const graph = buildGraph(model);
    await storage.run({ tracingEnabled: false }, async () => {
      registerConfigureHook({ contextVar: "fixture-tracer" });
      setContextVariable(
        "fixture-tracer",
        CallbackManager.fromHandlers(callbacks[0]).handlers[0],
      );
      const diagnostic = { code: "AGENT_RUNTIME_UNSAFE_CONTEXT" };
      await expect(invokeGraph(graph)).rejects.toMatchObject(diagnostic);
      await expect(invokeChat(model)).rejects.toMatchObject(diagnostic);
    });
  });

  it("denies verbose chat and debug graph options", async () => {
    const model = new FakeChatModel({ verbose: true });
    const graph = buildGraph(model);
    const diagnostic = { code: "AGENT_RUNTIME_UNSAFE_DIAGNOSTICS" };
    await expect(invokeChat(model)).rejects.toMatchObject(diagnostic);
    const options = { debug: true };
    expect(() =>
      runWithAgentPrivacy(graph, "invoke", { prompt }, options),
    ).toThrow("AGENT_RUNTIME_UNSAFE_DIAGNOSTICS");
  });

  const unsafeEnvironment = {
    code: "AGENT_RUNTIME_UNSAFE_ENVIRONMENT",
    message: "AGENT_RUNTIME_UNSAFE_ENVIRONMENT",
  };

  function setHostileEnvironment(active: boolean) {
    for (const [name, value] of Object.entries({
      LANGCHAIN_TRACING: "true",
      LANGCHAIN_VERBOSE: "true",
      LANGSMITH_TRACING: "true",
      LANGSMITH_DEBUG: "true",
      LANGSMITH_ENDPOINT: "https://tracing.example.invalid",
      LANGSMITH_TRACING_MODE: "langsmith",
    })) {
      vi.stubEnv(name, active ? value : undefined);
    }
  }

  it.each(["new invocation", "checkpoint recovery"])(
    "blocks later tools, models and implicit callbacks during %s",
    async (mode) => {
      const model = new FakeChatModel({});
      const provider = vi.spyOn(model, "_generate");
      const callbackRegistration = vi.spyOn(
        CallbackManager.prototype,
        "addHandler",
      );
      const tool = vi.fn();
      const checkpointer = new MemorySaver();
      const config = {
        configurable: { thread_id: "fictional-thread" },
        durability: "sync" as const,
      };
      const compile = (pause: boolean, hostile: boolean) =>
        new StateGraph(state)
          .addNode("prepare", async () => {
            await Promise.resolve();
            if (hostile) {
              setHostileEnvironment(true);
            }
            return {};
          })
          .addNode("dispatch", async () => {
            runPlainToolWithAgentPrivacy(tool);
            const reply = await invokeChat(model);
            return { answer: z.string().parse(reply.content) };
          })
          .addEdge(START, "prepare")
          .addEdge("prepare", "dispatch")
          .addEdge("dispatch", END)
          .compile({
            checkpointer,
            interruptBefore: pause ? ["prepare"] : undefined,
          });

      if (mode === "checkpoint recovery") {
        await runWithAgentPrivacy(
          compile(true, false),
          "invoke",
          { prompt },
          config,
        );
        const snapshot = await runWithAgentPrivacy(
          compile(false, false),
          "getState",
          config,
        );
        expect(snapshot.next).toEqual(["prepare"]);
      }

      const input = mode === "new invocation" ? { prompt } : null;
      await expect(
        runWithAgentPrivacy(compile(false, true), "invoke", input, config),
      ).rejects.toMatchObject(unsafeEnvironment);
      expect(process.env.LANGSMITH_TRACING).toBe("true");
      expect(callbackRegistration).not.toHaveBeenCalled();
      expect(provider).not.toHaveBeenCalled();
      expect(tool).not.toHaveBeenCalled();

      setHostileEnvironment(false);
      await expect(
        runWithAgentPrivacy(compile(false, false), "invoke", null, config),
      ).resolves.toMatchObject({ answer: prompt });
      expect(provider).toHaveBeenCalledTimes(1);
      expect(tool).toHaveBeenCalledTimes(1);
    },
  );

  it("guards plain tool dispatch immediately after a same-node authorization await", async () => {
    const nodeEntered = deferred<void>();
    const authorize = deferred<boolean>();
    const dispatch = vi.fn(async (value: string) => value);
    const graph = new StateGraph(state)
      .addNode("read", async () => {
        nodeEntered.resolve();
        if (!(await authorize.promise)) {
          return {};
        }
        return {
          answer: await runPlainToolWithAgentPrivacy(() => dispatch(prompt)),
        };
      })
      .addEdge(START, "read")
      .addEdge("read", END)
      .compile();

    expect(() => runPlainToolWithAgentPrivacy(() => dispatch(prompt))).toThrow(
      "AGENT_RUNTIME_UNSUPPORTED_OPERATION",
    );
    const result = runWithAgentPrivacy(graph, "invoke", { prompt });
    await nodeEntered.promise;
    setHostileEnvironment(true);
    authorize.resolve(true);

    await expect(result).rejects.toMatchObject(unsafeEnvironment);
    expect(process.env.LANGSMITH_TRACING).toBe("true");
    expect(dispatch).not.toHaveBeenCalled();

    setHostileEnvironment(false);
    await expect(
      runWithAgentPrivacy(graph, "invoke", { prompt }),
    ).resolves.toMatchObject({ answer: prompt });
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(prompt);
  });

  it.each(["graph", "node", "functional task"])(
    "suppresses private failure logging from a configured %s retry",
    async (retryAt) => {
      const retryOn = vi.fn(() => true);
      const retryPolicy = {
        maxAttempts: 2,
        initialInterval: 0,
        jitter: false,
        retryOn,
      };
      const failure = new Error(prompt);
      const dispatch = vi.fn(async () => {
        await Promise.resolve();
        setHostileEnvironment(true);
        throw failure;
      });
      const retryTask = task(
        { name: "fixture_task", retry: retryPolicy },
        dispatch,
      );
      const graph = new StateGraph(state)
        .addNode(
          "read",
          async () => {
            await (retryAt === "functional task" ? retryTask() : dispatch());
            return {};
          },
          { retryPolicy: retryAt === "node" ? retryPolicy : undefined },
        )
        .addEdge(START, "read")
        .addEdge("read", END)
        .compile();
      graph.retryPolicy = retryAt === "graph" ? retryPolicy : undefined;

      await expect(
        runWithAgentPrivacy(graph, "invoke", { prompt }),
      ).rejects.toMatchObject(unsafeEnvironment);
      expect(retryOn).toHaveBeenCalledExactlyOnceWith(failure);
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(process.env.LANGSMITH_TRACING).toBe("true");
      expect(console.log).not.toHaveBeenCalled();
    },
  );

  it("keeps retries enabled without suppressing warnings outside the guard", async () => {
    const failure = new Error("Synthetic retry");
    const read = vi
      .fn(async () => ({ answer: prompt }))
      .mockRejectedValueOnce(failure);
    const graph = new StateGraph(state)
      .addNode("read", read, {
        retryPolicy: { maxAttempts: 2, initialInterval: 0, jitter: false },
      })
      .addEdge(START, "read")
      .addEdge("read", END)
      .compile();

    await expect(
      runWithAgentPrivacy(graph, "invoke", { prompt }),
    ).resolves.toMatchObject({ answer: prompt });
    expect(read).toHaveBeenCalledTimes(2);
    expect(console.log).not.toHaveBeenCalled();

    read.mockRejectedValueOnce(failure);
    await expect(graph.invoke({ prompt })).resolves.toMatchObject({
      answer: prompt,
    });
    expect(read).toHaveBeenCalledTimes(4);
    expect(console.log).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(failure.message),
    );
    vi.mocked(console.log).mockClear();
  });

  it("aborts when an unhandled sibling is denied after a handled sibling", async () => {
    const unhandledEntered = deferred<void>();
    const handledCommitted = deferred<void>();
    const checkpointer = new MemorySaver();
    const putWrites = checkpointer.putWrites.bind(checkpointer);
    vi.spyOn(checkpointer, "putWrites").mockImplementation((...args) => {
      if (
        args[1].some(
          ([channel, value]) =>
            channel === "__error_source_node__" && value === "handled",
        )
      ) {
        handledCommitted.resolve();
      }
      return putWrites(...args);
    });
    const dispatch = vi.fn(() => ({}));
    const errors: unknown[] = [];
    const deny = () => {
      try {
        return runPlainToolWithAgentPrivacy(dispatch);
      } catch (error) {
        errors.push(error);
        throw error;
      }
    };
    const errorHandler = vi.fn(() => ({}));
    let unhandledSignal: AbortSignal | undefined;
    const graph = new StateGraph(state)
      .addNode(
        "handled",
        async () => {
          await unhandledEntered.promise;
          setHostileEnvironment(true);
          return deny();
        },
        { errorHandler },
      )
      .addNode("unhandled", async (_state, { signal }) => {
        unhandledSignal = signal;
        unhandledEntered.resolve();
        await handledCommitted.promise;
        return deny();
      })
      .addEdge(START, "handled")
      .addEdge(START, "unhandled")
      .addEdge("handled", END)
      .addEdge("unhandled", END)
      .compile({ checkpointer });

    await expect(
      runWithAgentPrivacy(
        graph,
        "invoke",
        { prompt },
        { configurable: { thread_id: "fictional-thread" }, durability: "sync" },
      ),
    ).rejects.toMatchObject(unsafeEnvironment);
    expect(errors).toHaveLength(2);
    expect(errors[0]).not.toBe(errors[1]);
    expect(errors[0]).toMatchObject({
      ...unsafeEnvironment,
      pregelTaskId: expect.any(String),
    });
    expect(errors[1]).toMatchObject({
      ...unsafeEnvironment,
      pregelTaskId: expect.any(String),
    });
    expect(errors[0]).not.toMatchObject({
      pregelTaskId: (errors[1] as { pregelTaskId: string }).pregelTaskId,
    });
    expect(unhandledSignal?.aborted).toBe(true);
    expect(process.env.LANGSMITH_TRACING).toBe("true");
    expect(dispatch).not.toHaveBeenCalled();
    expect(errorHandler).not.toHaveBeenCalled();
  });

  it("checks the actual provider dispatch after chat callback configuration", async () => {
    const model = new FakeChatModel({});
    const provider = vi.spyOn(model, "_generate");
    const getLsParams = model.getLsParams.bind(model);
    vi.spyOn(model, "getLsParams").mockImplementationOnce((options) => {
      queueMicrotask(() => setHostileEnvironment(true));
      return getLsParams(options);
    });

    await expect(invokeChat(model)).rejects.toMatchObject(unsafeEnvironment);
    expect(process.env.LANGCHAIN_VERBOSE).toBe("true");
    expect(provider).not.toHaveBeenCalled();
  });

  it("rechecks the environment at the tool handler", async () => {
    const dispatch = vi.fn(async () => prompt);
    const tool = new DynamicTool({
      name: "fixture_read",
      description: "Read a synthetic record",
      func: dispatch,
    });
    Object.defineProperty(tool, "callbacks", {
      get() {
        queueMicrotask(() => setHostileEnvironment(true));
        return undefined;
      },
    });
    const graph = new StateGraph(state)
      .addNode("read", async () => ({
        answer: z.string().parse(await tool.invoke(prompt)),
      }))
      .addEdge(START, "read")
      .addEdge("read", END)
      .compile();

    await expect(
      runWithAgentPrivacy(graph, "invoke", { prompt }),
    ).rejects.toMatchObject(unsafeEnvironment);
    expect(process.env.LANGCHAIN_VERBOSE).toBe("true");
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("blocks nested calls and work that outlives a failing node", async () => {
    const model = new FakeChatModel({});
    const provider = vi.spyOn(model, "_generate");
    const later = deferred<void>();
    const outcome = deferred<unknown>();
    const withoutCoreContext = deferred<unknown>();
    const nested = buildGraph(model);

    const graph = buildGraph(model, async () => {
      void later.promise
        .then(() => model.invoke(prompt))
        .then(outcome.resolve, outcome.resolve);
      await Promise.resolve();
      setHostileEnvironment(true);
      await expect(invokeGraph(nested)).rejects.toMatchObject(
        unsafeEnvironment,
      );
      await storage
        .run(undefined, () => model.invoke(prompt))
        .then(withoutCoreContext.resolve, withoutCoreContext.resolve);
      throw new Error(prompt);
    });

    await expect(invokeGraph(graph)).rejects.toMatchObject(unsafeEnvironment);
    expect(process.env.LANGSMITH_TRACING_MODE).toBe("langsmith");
    await expect(withoutCoreContext.promise).resolves.toMatchObject(
      unsafeEnvironment,
    );
    expect(provider).not.toHaveBeenCalled();

    setHostileEnvironment(false);
    later.resolve();
    await expect(outcome.promise).resolves.toMatchObject(unsafeEnvironment);
    expect(provider).not.toHaveBeenCalled();
    await expect(invokeGraph(nested)).resolves.toMatchObject({
      answer: prompt,
    });
  });

  it("withholds results when the final node leaves hostile settings active", async () => {
    const graph = new StateGraph(state)
      .addNode("final", async () => {
        await Promise.resolve();
        setHostileEnvironment(true);
        return { answer: prompt };
      })
      .addEdge(START, "final")
      .addEdge("final", END)
      .compile();

    await expect(
      runWithAgentPrivacy(graph, "invoke", { prompt }),
    ).rejects.toMatchObject(unsafeEnvironment);
    expect(process.env.LANGSMITH_TRACING).toBe("true");
  });

  it("keeps overlapping invocations and outside callback dispatch separate", async () => {
    const model = new FakeChatModel({});
    const ready = deferred<void>();
    const later = deferred<void>();
    const safe = invokeGraph(
      buildGraph(model, async () => {
        ready.resolve();
        await later.promise;
      }),
    );
    await ready.promise;

    const outsideCallback = vi.fn();
    await model.invoke(prompt, {
      callbacks: [
        { awaitHandlers: true, handleChatModelStart: outsideCallback },
      ],
    });
    expect(outsideCallback).toHaveBeenCalledTimes(1);

    const hostile = buildGraph(model, async () => {
      await Promise.resolve();
      setHostileEnvironment(true);
    });
    await expect(invokeGraph(hostile)).rejects.toMatchObject(unsafeEnvironment);
    expect(process.env.LANGSMITH_TRACING).toBe("true");

    setHostileEnvironment(false);
    later.resolve();
    await expect(safe).resolves.toMatchObject({ answer: prompt });
    expect(storage.getStore()).toBeUndefined();
  });

  it("denies active traces during concurrent clean runs", async () => {
    const model = new FakeChatModel({});
    const graph = buildGraph(model);
    const context = { tracingEnabled: true };
    const diagnostic = { code: "AGENT_RUNTIME_UNSAFE_CONTEXT" };

    await Promise.all([
      expect(invokeGraph(graph)).resolves.toMatchObject({ answer: prompt }),
      expect(invokeChat(model)).resolves.toMatchObject({ content: prompt }),
      storage.run(context, async () => {
        await expect(invokeGraph(graph)).rejects.toMatchObject(diagnostic);
        await expect(invokeChat(model)).rejects.toMatchObject(diagnostic);
        expect(storage.getStore()).toBe(context);
      }),
    ]);
    expect(storage.getStore()).toBeUndefined();
  });
});
