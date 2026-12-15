import { spawnSync } from "node:child_process";
import { CallbackManager } from "@langchain/core/callbacks/manager";
import {
  registerConfigureHook,
  setContextVariable,
} from "@langchain/core/context";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { RunnableConfig } from "@langchain/core/runnables";
import { AsyncLocalStorageProviderSingleton } from "@langchain/core/singletons";
import { FakeChatModel } from "@langchain/core/utils/testing";
import { END, START, StateGraph } from "@langchain/langgraph";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { runWithAgentPrivacy } from "./runtime";

const prompt = "Fictional private prompt";
const state = z.object({ prompt: z.string(), answer: z.string().optional() });

async function invokeChat(model: BaseChatModel, options?: RunnableConfig) {
  return runWithAgentPrivacy(model, options, () =>
    model.invoke(prompt, options),
  );
}

function buildGraph(model: BaseChatModel, beforeChat?: () => Promise<void>) {
  return new StateGraph(state)
    .addNode("chat", async () => {
      await beforeChat?.();
      const reply = await invokeChat(model);
      return { answer: z.string().parse(reply.content) };
    })
    .addEdge(START, "chat")
    .addEdge("chat", END)
    .compile();
}

async function invokeGraph(
  graph: ReturnType<typeof buildGraph>,
  options?: RunnableConfig,
) {
  return runWithAgentPrivacy(graph, options, () =>
    graph.invoke({ prompt }, options),
  );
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

  it("loads under Node's native TypeScript execution", () => {
    const moduleUrl = new URL("./runtime.ts", import.meta.url).href;
    const script = `
      globalThis.fetch = () => {
        process.exitCode = 1;
        throw new Error("Unexpected network request");
      };
      const { runWithAgentPrivacy } = await import(process.argv[1]);
      if (runWithAgentPrivacy({}, undefined, () => "ready") !== "ready") {
        process.exitCode = 1;
      }
    `;
    const child = spawnSync(
      process.execPath,
      ["--input-type=module", "--eval", script, moduleUrl],
      { env: {}, stdio: "ignore", timeout: 4_000 },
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
      runWithAgentPrivacy(graph, options, () => graph.invoke({ prompt })),
    ).toThrow("AGENT_RUNTIME_UNSAFE_DIAGNOSTICS");
  });

  it("rechecks the process before a nested model call", async () => {
    const model = new FakeChatModel({});
    const modelInvoke = vi.spyOn(model, "invoke");
    const graph = buildGraph(model, async () => {
      vi.stubEnv("LANGSMITH_TRACING", "true");
    });

    await expect(invokeGraph(graph)).rejects.toMatchObject({
      code: "AGENT_RUNTIME_UNSAFE_ENVIRONMENT",
    });
    expect(modelInvoke).not.toHaveBeenCalled();
    vi.stubEnv("LANGSMITH_TRACING", undefined);
    await expect(invokeGraph(buildGraph(model))).resolves.toMatchObject({
      answer: prompt,
    });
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
