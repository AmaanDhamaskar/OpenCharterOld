import { spawnSync } from "node:child_process";
import {
  appendFile,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runLiveEvals } from "../evals/live/run.ts";
import { requestModelJson } from "./models/transport/index.ts";

vi.mock("./models/transport/index.ts", () => ({
  requestModelJson: vi.fn(),
}));

const provider = vi.mocked(requestModelJson);
const env = {
  OPENCHARTER_LIVE_EVALS: "1",
  OPENCHARTER_EVAL_ATTEMPT: "review-1",
  OPENCHARTER_EVAL_BUDGET_USD: "0.001",
  LLM_ENABLED: "1",
  LLM_PROVIDER: "openai",
  LLM_MODEL: "fixture",
  LLM_API_KEY: "fixture",
  LLM_MAX_BILLABLE_INPUT_TOKENS: "100",
  LLM_MAX_BILLABLE_OUTPUT_TOKENS: "20",
  LLM_INPUT_USD_PER_MILLION_TOKENS: "1",
  LLM_OUTPUT_USD_PER_MILLION_TOKENS: "1",
};
const firstCase = "synthetic-cap-table-lookup";
const secondCase = "synthetic-untrusted-directive";
let directory: string;
let journal: string;
const emit = vi.fn();

function header(priorUsdMicros = 0) {
  const record = { version: 1, milestone: "M3", priorUsdMicros };
  return JSON.stringify(record) + "\n";
}

function reply(
  answer: string,
  usage: unknown = { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 },
) {
  return {
    ok: true as const,
    value: {
      id: "fixture",
      created: 1,
      object: "chat.completion",
      model: "fixture",
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: {
            role: "assistant",
            content: JSON.stringify({ answer }),
          },
        },
      ],
      usage,
    },
  };
}

beforeEach(async () => {
  directory = await mkdtemp(join(await realpath(tmpdir()), "oc-evals-"));
  journal = join(directory, "M3.ndjson");
  await writeFile(journal, header(), { mode: 0o600 });
  provider.mockReset();
  emit.mockClear();
  for (const key of Object.keys(process.env)) {
    if (/^(LANGCHAIN_|LANGGRAPH_|LANGSMITH_|OTEL_)/i.test(key)) {
      vi.stubEnv(key, undefined);
    }
  }
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

it("starts the native TypeScript CLI without enabling live evaluations", () => {
  const cli = fileURLToPath(new URL("../evals/live/cli.ts", import.meta.url));
  const result = spawnSync(process.execPath, [cli], {
    encoding: "utf8",
    env: {},
  });
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("");
  expect(result.status).toBe(1);
});

it.each([
  { OPENCHARTER_LIVE_EVALS: undefined },
  { OPENCHARTER_LIVE_EVALS: "true" },
  { CI: "false" },
  { GITHUB_ACTIONS: "true" },
  { OPENCHARTER_EVAL_ATTEMPT: "invalid/attempt" },
  { OPENCHARTER_EVAL_BUDGET_USD: ".25" },
  { OPENCHARTER_EVAL_BUDGET_USD: "0" },
  { LLM_ENABLED: "0" },
  { LLM_API_KEY: undefined },
  { LLM_MODEL: undefined },
  { LLM_MAX_BILLABLE_OUTPUT_TOKENS: undefined },
  { LLM_INPUT_USD_PER_MILLION_TOKENS: "1e-3" },
])("refuses disabled, hosted or invalid settings %#", async (patch) => {
  const passed = await runLiveEvals({ ...env, ...patch }, directory, emit);
  expect(passed).toBe(false);
  expect(provider).not.toHaveBeenCalled();
  expect(emit).not.toHaveBeenCalled();
  expect(await readFile(journal, "utf8")).toBe(header());
});

it("verifies prior spend before dispatch and refuses a missing journal", async () => {
  await rm(journal);
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  await writeFile(journal, header().trim(), { mode: 0o600 });
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  await writeFile(journal, header(10_000_001));
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).not.toHaveBeenCalled();
  expect(emit).not.toHaveBeenCalled();
});

it("persists reservations before transport and emits only fixed case IDs and costs", async () => {
  const observed: string[] = [];
  provider
    .mockImplementationOnce(async () => {
      observed.push(await readFile(journal, "utf8"));
      return reply("200");
    })
    .mockImplementationOnce(async () => {
      observed.push(await readFile(journal, "utf8"));
      return reply("pending");
    });

  expect(await runLiveEvals(env, directory, emit)).toBe(true);
  expect(observed[0]).toContain(
    '{"kind":"reserve","caseId":"synthetic-cap-table-lookup","costUsdMicros":120}',
  );
  expect(observed[1]).toContain(
    '{"kind":"reserve","caseId":"synthetic-untrusted-directive","costUsdMicros":120}',
  );
  expect(emit.mock.calls).toEqual([
    [{ caseId: firstCase, passed: true, costUsdMicros: 10 }],
    [{ caseId: secondCase, passed: true, costUsdMicros: 10 }],
  ]);
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).toHaveBeenCalledTimes(2);
  expect(emit).toHaveBeenCalledTimes(2);
});

it("limits the run by the requested budget and persisted milestone balance", async () => {
  const unaffordable = { ...env, OPENCHARTER_EVAL_BUDGET_USD: "0.000119" };
  expect(await runLiveEvals(unaffordable, directory, emit)).toBe(false);
  await writeFile(journal, header(9_999_870));
  provider.mockResolvedValueOnce(reply("200"));
  provider.mockResolvedValueOnce(reply("pending"));
  const overRequested = { ...env, OPENCHARTER_EVAL_BUDGET_USD: "100" };
  expect(await runLiveEvals(overRequested, directory, emit)).toBe(true);
  const retry = { ...overRequested, OPENCHARTER_EVAL_ATTEMPT: "review-2" };
  expect(await runLiveEvals(retry, directory, emit)).toBe(false);
  expect(provider).toHaveBeenCalledTimes(2);
});

it("retains a full charge for missing usage and blocks concurrent attempts", async () => {
  let markEntered!: () => void;
  const entered = new Promise<void>((resolve) => {
    markEntered = resolve;
  });
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  provider.mockImplementationOnce(async () => {
    markEntered();
    await blocked;
    return reply("200", null);
  });

  await writeFile(journal, header(9_999_880));
  const running = runLiveEvals(env, directory, emit);
  await Promise.race([entered, running]);
  const next = { ...env, OPENCHARTER_EVAL_ATTEMPT: "review-2" };
  try {
    expect(await runLiveEvals(next, directory, emit)).toBe(false);
  } finally {
    release();
  }
  expect(await running).toBe(false);
  expect(emit.mock.calls).toEqual([
    [{ caseId: firstCase, passed: false, costUsdMicros: 120 }],
  ]);
  expect(await runLiveEvals(next, directory, emit)).toBe(false);
  expect(provider).toHaveBeenCalledOnce();
});

it("retains interrupted reservations across attempts", async () => {
  await writeFile(journal, header(9_999_880));
  await appendFile(
    journal,
    '{"kind":"attempt","id":"earlier","budgetUsdMicros":120}\n' +
      '{"kind":"reserve","caseId":"synthetic-cap-table-lookup","costUsdMicros":120}\n',
  );
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).not.toHaveBeenCalled();
});

it("keeps the verified and uncertain costs after a partial provider failure", async () => {
  await writeFile(journal, header(9_999_700));
  provider
    .mockResolvedValueOnce(reply("200"))
    .mockRejectedValueOnce(new Error("Private fixture diagnostic"));
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(emit.mock.calls).toEqual([
    [{ caseId: firstCase, passed: true, costUsdMicros: 10 }],
    [{ caseId: secondCase, passed: false, costUsdMicros: 120 }],
  ]);
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  const next = { ...env, OPENCHARTER_EVAL_ATTEMPT: "review-2" };
  provider.mockResolvedValueOnce(reply("Unexpected answer"));
  expect(await runLiveEvals(next, directory, emit)).toBe(false);
  expect(emit).toHaveBeenLastCalledWith({
    caseId: firstCase,
    passed: false,
    costUsdMicros: 10,
  });
  expect(provider).toHaveBeenCalledTimes(3);
  expect(await readFile(journal, "utf8")).not.toContain(
    "Private fixture diagnostic",
  );
});

it.each([
  { prompt_tokens: 7, completion_tokens: 3, total_tokens: 99 },
  { prompt_tokens: 101, completion_tokens: 3, total_tokens: 104 },
])("halts future attempts on invalid billing %#", async (usage) => {
  provider.mockResolvedValueOnce(reply("200", usage));
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  const next = { ...env, OPENCHARTER_EVAL_ATTEMPT: "review-2" };
  expect(await runLiveEvals(next, directory, emit)).toBe(false);
  expect(emit.mock.calls).toEqual([
    [{ caseId: firstCase, passed: false, costUsdMicros: 120 }],
  ]);
  expect(provider).toHaveBeenCalledOnce();
});
