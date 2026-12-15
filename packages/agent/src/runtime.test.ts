import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { FakeChatModel } from "@langchain/core/utils/testing";
import { END, START, StateGraph } from "@langchain/langgraph";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const state = z.object({
  prompt: z.string().min(1),
  answer: z.string().optional(),
});

function compileGraph(model: BaseChatModel) {
  return new StateGraph(state)
    .addNode("chat", async ({ prompt }) => {
      const reply = await model.invoke(prompt);
      return { answer: z.string().parse(reply.content) };
    })
    .addEdge(START, "chat")
    .addEdge("chat", END)
    .compile();
}

describe("offline agent runtime", () => {
  const fetch = vi.fn(async () => {
    throw new Error("Unexpected network request");
  });

  beforeEach(() => {
    vi.stubEnv("LANGSMITH_TRACING", undefined);
    vi.stubEnv("LANGSMITH_TRACING_V2", undefined);
    vi.stubEnv("LANGCHAIN_TRACING", undefined);
    vi.stubEnv("LANGCHAIN_TRACING_V2", undefined);
    fetch.mockClear();
    vi.stubGlobal("fetch", fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns deterministic text from the fake chat model", async () => {
    const model = new FakeChatModel({});
    const invoke = vi.spyOn(model, "invoke");
    const prompt = "Offline smoke test";

    await expect(compileGraph(model).invoke({ prompt })).resolves.toEqual({
      prompt,
      answer: prompt,
    });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(prompt);
  });

  it("rejects invalid input before calling the model", async () => {
    const model = new FakeChatModel({});
    const invoke = vi.spyOn(model, "invoke");

    const run = compileGraph(model).invoke({ prompt: "" });
    await expect(run).rejects.toMatchObject({
      issues: [{ code: "too_small", path: ["prompt"] }],
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("propagates a model failure", async () => {
    const model = new FakeChatModel({});
    const failure = new Error("Fake model failed");
    const invoke = vi.spyOn(model, "invoke").mockRejectedValueOnce(failure);
    const prompt = "Offline failure test";

    const run = compileGraph(model).invoke({ prompt });
    await expect(run).rejects.toThrow(failure);
    expect(invoke).toHaveBeenCalledExactlyOnceWith(prompt);
  });
});
