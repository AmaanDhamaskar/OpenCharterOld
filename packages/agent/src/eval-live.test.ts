import { hasUnsafeAgentNetworkDiagnostics } from "@opencharter/core/server/agent-network-diagnostics";
import { spawnSync } from "node:child_process";
import {
  appendFile,
  chmod,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  describeLiveBilling,
  readLiveEvalSettings,
} from "../evals/live/billing.ts";
import { prepareLiveCases } from "../evals/live/cases.ts";
import { runLiveEvals } from "../evals/live/run.ts";
import { requestModelJson } from "./models/transport/index.ts";

type FileSystem = typeof import("node:fs/promises");

vi.mock("@opencharter/core/server/agent-network-diagnostics", async () => {
  const { hasUnsafeAgentNetworkDiagnostics } =
    await import("../../core/src/agent-startup.fixture.ts");
  return {
    hasUnsafeAgentNetworkDiagnostics: vi.fn(hasUnsafeAgentNetworkDiagnostics),
  };
});

vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<FileSystem>();
  return { ...original, open: vi.fn(original.open) };
});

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
let billing: string;
let profile: Awaited<ReturnType<typeof verifiedBilling>>;
const emit = vi.fn();

function header(priorUsdMicros = 0) {
  const record = { version: 1, milestone: "M3", priorUsdMicros };
  return JSON.stringify(record) + "\n";
}

async function verifiedBilling() {
  const settings = readLiveEvalSettings(env);
  if (!settings.enabled) throw new Error("Fixture settings are disabled.");
  const identity = await describeLiveBilling(
    settings,
    prepareLiveCases(settings),
  );
  return {
    version: 1,
    route: identity.route,
    pricingEvidence: "fixture rate card",
    cases: identity.cases.map((item) => ({
      ...item,
      inputTokens: 100,
      outputTokens: 20,
      tokenEvidence: "fixture token bound",
    })),
  };
}

async function writeBilling(value: unknown) {
  await writeFile(billing, JSON.stringify(value), { mode: 0o600 });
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
  billing = join(directory, "M3-billing.json");
  profile = await verifiedBilling();
  await writeBilling(profile);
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
  { NODE_DEBUG: "http" },
  { NODE_DEBUG: "fs,HTTPS" },
  { NODE_DEBUG: "ht*" },
  { NODE_DEBUG_NATIVE: "http2" },
  { SSLKEYLOGFILE: "fixture.keys" },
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

it("refuses active Node HTTP diagnostics even when the setting was cleared", () => {
  const runner = new URL("../evals/live/run.ts", import.meta.url);
  const script = `
    import { runLiveEvals } from ${JSON.stringify(runner.href)};
    delete process.env.NODE_DEBUG;
    const passed = await runLiveEvals({
      OPENCHARTER_LIVE_EVALS: "1",
      get OPENCHARTER_EVAL_ATTEMPT() {
        throw new Error("Diagnostics were not rejected before reading settings.");
      },
    }, "", () => {});
    if (passed) process.exitCode = 1;
  `;
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    { encoding: "utf8", env: { NODE_DEBUG: "fs,Ht*" } },
  );
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("");
  expect(result.status).toBe(0);
});

it.each([
  {
    source: "a direct option",
    args: ["--tls-keylog=fixture.keys"],
    startupEnv: {},
  },
  {
    source: "a direct underscore option",
    args: ["--tls_keylog", "fixture.keys"],
    startupEnv: {},
  },
  {
    source: "an inherited option",
    args: [],
    startupEnv: { NODE_OPTIONS: "--tls-keylog=fixture.keys" },
  },
  {
    source: "an inherited quoted option",
    args: [],
    startupEnv: { NODE_OPTIONS: String.raw`"--tls\_keylog" "fixture keys"` },
  },
  {
    source: "a Node config file",
    args: ["--config-file=node.config.json"],
    startupEnv: {},
  },
  {
    source: "a Node environment file",
    args: ["--env-file=launch.env"],
    startupEnv: {},
  },
])("refuses TLS key logging from $source", async ({ args, startupEnv }) => {
  await writeFile(
    join(directory, "node.config.json"),
    JSON.stringify({ nodeOptions: { "tls-keylog": "fixture.keys" } }),
  );
  await writeFile(
    join(directory, "launch.env"),
    "NODE_OPTIONS=--tls-keylog=fixture.keys\n",
  );
  const files = (await readdir(directory)).sort();
  const runner = new URL("../evals/live/run.ts", import.meta.url);
  const script = `
    import { runLiveEvals } from ${JSON.stringify(runner.href)};
    const passed = await runLiveEvals({
      OPENCHARTER_LIVE_EVALS: "1",
      get OPENCHARTER_EVAL_ATTEMPT() {
        throw new Error("TLS logging was not rejected before reading settings.");
      },
    }, "", () => {});
    if (passed) process.exitCode = 1;
  `;
  const result = spawnSync(
    process.execPath,
    [...args, "--input-type=module", "-e", script],
    { cwd: directory, encoding: "utf8", env: startupEnv },
  );
  expect(result.status).toBe(0);
  expect(result.stderr.length).toBe(0);
  expect(result.stdout.length).toBe(0);
  expect((await readdir(directory)).sort()).toEqual(files);
});

it("refuses a well-formed configuration without local billing evidence", async () => {
  await rm(billing);
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).not.toHaveBeenCalled();
  expect(emit).not.toHaveBeenCalled();
  expect(await readFile(journal, "utf8")).toBe(header());
});

it.each([
  { LLM_MAX_BILLABLE_INPUT_TOKENS: "1" },
  { LLM_MAX_BILLABLE_INPUT_TOKENS: "82" },
  { LLM_MAX_BILLABLE_OUTPUT_TOKENS: "19" },
  { LLM_INPUT_USD_PER_MILLION_TOKENS: "0.9" },
  { LLM_OUTPUT_USD_PER_MILLION_TOKENS: "0.9" },
  { LLM_MODEL: "other-fixture" },
  { LLM_API_KEY: "other-fixture" },
  {
    LLM_PROVIDER: "openai-compatible",
    LLM_BASE_URL: "https://fixture.example.invalid/v1",
  },
])("refuses settings outside verified bounds %#", async (patch) => {
  expect(await runLiveEvals({ ...env, ...patch }, directory, emit)).toBe(false);
  expect(provider).not.toHaveBeenCalled();
  expect(await readFile(journal, "utf8")).toBe(header());
});

it("refuses unsafe billing evidence and evidence for a different prepared case", async () => {
  await chmod(billing, 0o644);
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  await chmod(billing, 0o600);

  const [first, second] = profile.cases;
  await writeBilling({
    ...profile,
    cases: [first, { ...second, requestSha256: first.requestSha256 }],
  });
  expect(await runLiveEvals(env, directory, emit)).toBe(false);

  await writeBilling({ ...profile, cases: [first, first] });
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  await writeBilling({
    ...profile,
    cases: [first, { ...second, outputTokens: 21 }],
  });
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  await writeBilling({
    ...profile,
    cases: [first, { ...second, outputTokens: 19 }],
  });
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  await writeBilling({
    ...profile,
    cases: [first, { ...second, inputTokens: 101 }],
  });
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).not.toHaveBeenCalled();
  expect(await readFile(journal, "utf8")).toBe(header());
});

it.each([
  [
    "a duplicate case field",
    '"inputTokens":100',
    '"inputTokens":100,"inputTokens":80',
  ],
  [
    "a duplicate case field with an escaped name",
    '"inputTokens":100',
    String.raw`"inputTokens":100,"\u0069nputTokens":80`,
  ],
  [
    "a duplicate pricing field",
    '"inputUsdMicrosPerMillionTokens":1000000',
    '"inputUsdMicrosPerMillionTokens":2000000,"inputUsdMicrosPerMillionTokens":1000000',
  ],
  ["a duplicate version", '"version":1', '"version":2,"version":1'],
  [
    "a token count that rounds to an integer",
    '"inputTokens":100',
    '"inputTokens":100.000000000000001',
  ],
  [
    "a price that rounds to an integer",
    '"inputUsdMicrosPerMillionTokens":1000000',
    '"inputUsdMicrosPerMillionTokens":1000000.00000000001',
  ],
  ["an exponent", '"outputTokens":20', '"outputTokens":2e1'],
])("refuses %s in billing evidence", async (_name, from, to) => {
  const original = JSON.stringify(profile);
  const ambiguous = original.replace(from, () => to);
  expect(ambiguous).not.toBe(original);
  await writeFile(billing, ambiguous);
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).not.toHaveBeenCalled();
  expect(emit).not.toHaveBeenCalled();
  expect(await readFile(journal, "utf8")).toBe(header());
});

it("halts when usage exceeds the verified bound", async () => {
  const [first, second] = profile.cases;
  await writeBilling({
    ...profile,
    cases: [{ ...first, inputTokens: 80 }, second],
  });
  provider.mockResolvedValueOnce(
    reply("200", {
      prompt_tokens: 90,
      completion_tokens: 3,
      total_tokens: 93,
    }),
  );
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(emit).toHaveBeenCalledWith({
    caseId: firstCase,
    passed: false,
    costUsdMicros: 100,
  });
  expect(await readFile(journal, "utf8")).toContain('"status":"halted"');
  const next = { ...env, OPENCHARTER_EVAL_ATTEMPT: "review-2" };
  expect(await runLiveEvals(next, directory, emit)).toBe(false);
  expect(provider).toHaveBeenCalledOnce();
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

it("refuses unverifiable startup diagnostics without recording an attempt or reservation", async () => {
  vi.mocked(hasUnsafeAgentNetworkDiagnostics).mockReturnValueOnce(true);
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).not.toHaveBeenCalled();
  expect(emit).not.toHaveBeenCalled();
  expect(await readFile(journal, "utf8")).toBe(header());
});

it("rechecks diagnostics after recording an attempt and before reserving", async () => {
  const realFs = await vi.importActual<FileSystem>("node:fs/promises");
  vi.mocked(open).mockImplementationOnce(async (...args) => {
    const file = await realFs.open(...args);
    const sync = file.sync.bind(file);
    vi.spyOn(file, "sync").mockImplementationOnce(async () => {
      await sync();
      vi.stubEnv("NODE_DEBUG", "http");
    });
    return file;
  });

  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).not.toHaveBeenCalled();
  expect(emit).not.toHaveBeenCalled();
  expect(await readFile(journal, "utf8")).toBe(
    header() + '{"kind":"attempt","id":"review-1","budgetUsdMicros":1000}\n',
  );
});

it("rechecks diagnostics before reserving for the next case", async () => {
  provider.mockImplementationOnce(async () => {
    vi.stubEnv("NODE_DEBUG", "http");
    return reply("200");
  });

  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).toHaveBeenCalledOnce();
  expect(emit.mock.calls).toEqual([
    [{ caseId: firstCase, passed: true, costUsdMicros: 10 }],
  ]);
  expect(await readFile(journal, "utf8")).not.toContain(secondCase);
});

it("persists reservations before transport and emits only fixed case IDs and costs", async () => {
  const formatted = JSON.stringify(profile, null, 2).replaceAll(
    '"inputTokens"',
    String.raw`"\u0069nputTokens"`,
  );
  await writeFile(billing, formatted + "\n");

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

const interruptedAttempt =
  '{"kind":"attempt","id":"earlier","budgetUsdMicros":120}\n' +
  '{"kind":"reserve","caseId":"synthetic-cap-table-lookup","costUsdMicros":120}\n';

it("does not skip an interrupted reservation when there is ample budget", async () => {
  await appendFile(journal, interruptedAttempt);
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).not.toHaveBeenCalled();

  await appendFile(
    journal,
    '{"kind":"attempt","id":"later","budgetUsdMicros":120}\n',
  );
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).not.toHaveBeenCalled();
});

it("blocks after lock recovery if writing a usage overrun result failed", async () => {
  const realFs = await vi.importActual<FileSystem>("node:fs/promises");
  vi.mocked(open).mockImplementationOnce(async (...args) => {
    const file = await realFs.open(...args);
    const append = file.appendFile.bind(file);
    vi.spyOn(file, "appendFile").mockImplementation(async (line, options) => {
      if (typeof line === "string" && line.includes('"kind":"result"')) {
        throw new Error("Fixture settlement write failure");
      }
      await append(line, options);
    });
    return file;
  });
  provider.mockResolvedValueOnce(
    reply("200", {
      prompt_tokens: 101,
      completion_tokens: 3,
      total_tokens: 104,
    }),
  );

  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).toHaveBeenCalledOnce();
  expect(emit).not.toHaveBeenCalled();
  await rmdir(join(directory, "M3.lock"));
  const unresolved = await readFile(journal, "utf8");
  expect(unresolved).toContain('"kind":"reserve"');
  expect(unresolved).not.toContain('"kind":"result"');

  const next = { ...env, OPENCHARTER_EVAL_ATTEMPT: "review-2" };
  expect(await runLiveEvals(next, directory, emit)).toBe(false);
  expect(await readFile(journal, "utf8")).toBe(unresolved);
  expect(provider).toHaveBeenCalledOnce();
});

it("requires refreshed billing evidence after accounting for an interrupted call", async () => {
  await writeFile(journal, header(9_999_729) + interruptedAttempt);
  const evidence = "fixture final bill and bounds review";
  const reconciliation = {
    kind: "reconcile",
    caseId: firstCase,
    costUsdMicros: 119,
    billingEvidence: evidence,
  };
  await appendFile(journal, JSON.stringify(reconciliation) + "\n");
  expect(await runLiveEvals(env, directory, emit)).toBe(false);

  await writeFile(journal, header(9_999_729) + interruptedAttempt);
  await appendFile(
    journal,
    JSON.stringify({ ...reconciliation, costUsdMicros: 150 }) + "\n",
  );
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).not.toHaveBeenCalled();

  await writeBilling({ ...profile, recoveryEvidence: evidence });
  provider.mockResolvedValueOnce(reply("200"));
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(provider).toHaveBeenCalledOnce();
  expect(emit.mock.calls).toEqual([
    [{ caseId: firstCase, passed: true, costUsdMicros: 10 }],
  ]);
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

it("retains the reservation when the transport rejects malformed wire JSON", async () => {
  provider.mockResolvedValueOnce({ ok: false, code: "invalid_json" });
  expect(await runLiveEvals(env, directory, emit)).toBe(false);
  expect(await readFile(journal, "utf8")).toContain('"status":"retained"');
  expect(emit).toHaveBeenCalledWith({
    caseId: firstCase,
    passed: false,
    costUsdMicros: 120,
  });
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
