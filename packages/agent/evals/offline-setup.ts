import { Socket } from "node:net";
import process from "node:process";
import { afterEach, beforeEach, expect, vi } from "vitest";

let attempts = 0;

function unexpectedNetwork(): never {
  attempts++;
  throw new Error("Offline evaluation attempted network access");
}

beforeEach(() => {
  attempts = 0;
  for (const name of Object.keys(process.env)) {
    if (/^(LLM_|LANGCHAIN_|LANGGRAPH_|LANGSMITH_|OTEL_)/iu.test(name)) {
      vi.stubEnv(name, undefined);
    }
  }
  vi.stubGlobal("fetch", unexpectedNetwork);
  vi.spyOn(Socket.prototype, "connect").mockImplementation(unexpectedNetwork);
});

afterEach(() => {
  try {
    expect(attempts).toBe(0);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
