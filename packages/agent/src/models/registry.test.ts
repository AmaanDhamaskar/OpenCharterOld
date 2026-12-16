import { END, MemorySaver, START, StateGraph } from "@langchain/langgraph";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { runWithAgentPrivacy } from "../index.ts";

it("checks privacy before initial and resumed graph dispatch", async () => {
  const fetch = vi.fn(() => Promise.reject(new Error("Unexpected fetch")));
  vi.stubGlobal("fetch", fetch);
  for (const key of Object.keys(process.env)) {
    if (/^(LANGCHAIN_|LANGGRAPH_|LANGSMITH_|OTEL_)/iu.test(key)) {
      vi.stubEnv(key, undefined);
    }
  }

  try {
    const node = vi.fn(() => ({ answer: "Fictional answer" }));
    const state = z.object({
      prompt: z.string(),
      answer: z.string().optional(),
    });
    const graph = new StateGraph(state)
      .addNode("model", node)
      .addEdge(START, "model")
      .addEdge("model", END)
      .compile({
        checkpointer: new MemorySaver(),
        interruptBefore: ["model"],
      });
    const config = { configurable: { thread_id: "fictional-thread" } };

    const input = { prompt: "Fictional prompt" };
    vi.stubEnv("LANGSMITH_TRACING", "true");
    expect(() => runWithAgentPrivacy(graph, "invoke", input, config)).toThrow(
      "AGENT_RUNTIME_UNSAFE_ENVIRONMENT",
    );

    vi.stubEnv("LANGSMITH_TRACING", "false");
    await runWithAgentPrivacy(graph, "invoke", input, config);
    expect(node).not.toHaveBeenCalled();

    vi.stubEnv("LANGSMITH_TRACING", "true");
    expect(() => runWithAgentPrivacy(graph, "invoke", null, config)).toThrow(
      "AGENT_RUNTIME_UNSAFE_ENVIRONMENT",
    );
    expect(node).not.toHaveBeenCalled();

    vi.stubEnv("LANGSMITH_TRACING", "false");
    await expect(
      runWithAgentPrivacy(graph, "invoke", null, config),
    ).resolves.toMatchObject({ answer: "Fictional answer" });
    expect(node).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
