import {
  readModelBillingEvidence,
  readModelSettings,
} from "@opencharter/agent";
import { expect, it, vi } from "vitest";
import { createGuardedModelCall } from "./index.ts";
import type { BudgetDatabase } from "./rpc.ts";

vi.mock(
  "@opencharter/core/server/agent-network-diagnostics",
  () => import("../../../../../packages/core/src/agent-startup.fixture.ts"),
);

const companyId = "00000000-0000-4000-8000-000000000000";
const userId = "00000000-0000-4000-8000-000000000001";
const membershipId = "00000000-0000-4000-8000-000000000002";
const sessionId = "00000000-0000-4000-8000-000000000003";
const runId = "00000000-0000-4000-8000-000000000004";
const callId = "00000000-0000-4000-8000-000000000005";
const otherCallId = "00000000-0000-4000-8000-000000000006";
const scope = {
  run: {
    kind: "interactive",
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt: "2026-12-01T00:00:00.123456Z",
    workspace: "equity",
    task: "equity_cap_table",
  },
  runId,
  claims: {
    sub: userId,
    role: "authenticated",
    is_anonymous: false,
    session_id: sessionId,
  },
};
const env = {
  LLM_ENABLED: "1",
  LLM_PROVIDER: "openai",
  LLM_MODEL: "fixture",
  LLM_API_KEY: "fixture-credential",
  LLM_INPUT_USD_PER_MILLION_TOKENS: "2.500001",
  LLM_OUTPUT_USD_PER_MILLION_TOKENS: "5.000001",
  LLM_MAX_BILLABLE_INPUT_TOKENS: "100",
  LLM_MAX_BILLABLE_OUTPUT_TOKENS: "20",
  LLM_MAX_INPUT_TOKENS: "100",
  LLM_MAX_OUTPUT_TOKENS: "20",
  LLM_RUN_BUDGET_USD: "0.000351",
  LLM_MONTHLY_BUDGET_USD: "0.000351",
};
const settings = readModelSettings(env);
const evidence = readModelBillingEvidence(settings, "default")!;
const usage = {
  inputTokens: 80,
  outputTokens: 12,
  totalTokens: 92,
  cachedInputTokens: 25,
  reasoningOutputTokens: 4,
};
const output = { ok: true, value: "synthetic answer" } as const;
const receipt = {
  company_id: companyId,
  run_id: runId,
  call_id: callId,
  month_start: "2026-12-01",
  reserved_at: "2026-12-01T00:00:00.123456+00:00",
  reserved_input_tokens: 100,
  reserved_output_tokens: 20,
  reserved_cost_usd_micros: 351,
  state: "reserved",
  created: true,
};
const settled = {
  company_id: companyId,
  run_id: runId,
  call_id: callId,
  month_start: receipt.month_start,
  settled_at: "2027-01-01T00:00:00.000001+00:00",
  charged_input_tokens: 80,
  charged_output_tokens: 12,
  charged_cost_usd_micros: 261,
  state: "settled",
};

function fixture(
  handler: BudgetDatabase["rpc"] = async (...[method]) =>
    method === "reserve_agent_model_call" ? [receipt] : [settled],
  timeoutMs?: number,
) {
  const rpc = vi.fn(handler);
  const call = createGuardedModelCall({
    database: { rpc, confirm: async () => {}, checkSession: () => {} },
    scope,
    settings,
    task: "default",
    timeoutMs,
  });
  if (!call) throw new Error("Missing guard");
  return { rpc, call };
}

function attempt() {
  return {
    kind: "prepared",
    evidence,
    invoke: vi.fn(async () => ({ kind: "complete", usage, output }) as const),
  } as const;
}

it("reserves exact limits and verifies settlement across UTC month rollover", async () => {
  const { rpc, call } = fixture();
  const prepared = attempt();
  expect(await call(callId, prepared)).toEqual(output);
  expect(prepared.invoke).toHaveBeenCalledOnce();
  expect(rpc.mock.calls.map(([method]) => method)).toEqual([
    "reserve_agent_model_call",
    "settle_agent_model_call",
  ]);
  expect(rpc.mock.calls[0][1]).toEqual({
    p_company_id: companyId,
    p_actor_id: userId,
    p_membership_id: membershipId,
    p_membership_updated_at: scope.run.membershipUpdatedAt,
    p_workspace_scope: "equity",
    p_task: "equity_cap_table",
    p_run_id: runId,
    p_verified_claims: scope.claims,
    p_call_id: callId,
    p_input_tokens: 100,
    p_output_tokens: 20,
    p_cost_usd_micros: 351,
    p_input_token_limit: 100,
    p_output_token_limit: 20,
    p_run_cost_limit_usd_micros: 351,
    p_monthly_ceiling_usd_micros: 351,
  });
});

it("denies disabled, copied, unbounded and over-budget settings before RPC", () => {
  const { rpc } = fixture();
  for (const model of [
    readModelSettings({}),
    { ...settings },
    readModelSettings({
      ...env,
      LLM_MAX_BILLABLE_INPUT_TOKENS: "",
      LLM_MAX_BILLABLE_OUTPUT_TOKENS: "",
    }),
    readModelSettings({ ...env, LLM_RUN_BUDGET_USD: "0.000350" }),
  ]) {
    expect(
      createGuardedModelCall({
        database: { rpc, confirm: async () => {}, checkSession: () => {} },
        scope,
        settings: model,
        task: "default",
      }),
    ).toBeUndefined();
  }
  expect(rpc).not.toHaveBeenCalled();
});

it("denies forged or replayed reservations", async () => {
  const forged = [
    [],
    [receipt, receipt],
    [{ ...receipt, company_id: userId }],
    [{ ...receipt, run_id: otherCallId }],
    [{ ...receipt, call_id: otherCallId }],
    [{ ...receipt, state: "settled" }],
    [{ ...receipt, created: false }],
    [{ ...receipt, reserved_output_tokens: 20.000001 }],
    [{ ...receipt, reserved_cost_usd_micros: "351" }],
    [{ ...receipt, month_start: "2026-11-01" }],
    [{ ...receipt, reserved_at: "2026-12-01T00:00:00+99:99" }],
    [{ ...receipt, unexpected: true }],
  ];
  for (const rows of forged) {
    const { call } = fixture(async () => rows);
    const prepared = attempt();
    expect(await call(callId, prepared)).toEqual({ ok: false });
    expect(prepared.invoke).not.toHaveBeenCalled();
  }
});

it.each(["insufficient ceiling", "terminal run", "revoked grant"])(
  "does not dispatch when the scoped RPC denies a %s",
  async (reason) => {
    const { call } = fixture(async () => {
      throw new Error(reason);
    });
    const prepared = attempt();
    expect(await call(callId, prepared)).toEqual({ ok: false });
    expect(prepared.invoke).not.toHaveBeenCalled();
  },
);

it("allows one concurrent attempt and denies replays after exhaustion", async () => {
  let reserved = false;
  const { call } = fixture(async (...[method, args]) => {
    if (method === "settle_agent_model_call") return [settled];
    if (args.p_call_id !== callId) throw new Error("Exceeded");
    const created = !reserved;
    reserved = true;
    return [{ ...receipt, created }];
  });
  const first = attempt();
  const replay = attempt();
  const results = await Promise.all([
    call(callId, first),
    call(callId, replay),
  ]);
  expect(results).toEqual([output, { ok: false }]);
  expect(await call(otherCallId, replay)).toEqual({ ok: false });
  expect(first.invoke).toHaveBeenCalledOnce();
  expect(replay.invoke).not.toHaveBeenCalled();
});

it("does not dispatch for an inherited route prepared for a different task", async () => {
  const { rpc, call } = fixture();
  const other = readModelBillingEvidence(settings, "drafting")!;
  expect(await call(callId, { ...attempt(), evidence: other })).toEqual({
    ok: false,
  });
  expect(rpc).not.toHaveBeenCalled();
});

it.each([
  ["uncertain", { kind: "missing-usage" }, null, null],
  ["uncertain", { kind: "ambiguous" }, null, null],
  ["invalid", { kind: "invalid-usage" }, null, null],
  [
    "invalid",
    { kind: "complete", usage: { ...usage, totalTokens: 93 }, output },
    null,
    null,
  ],
  [
    "reported",
    {
      kind: "complete",
      usage: { ...usage, inputTokens: 101, totalTokens: 113 },
      output: { ok: false },
    },
    101,
    313,
  ],
  [
    "reported",
    {
      kind: "complete",
      usage: { ...usage, reportedCostUsdMicros: 352 },
      output,
    },
    80,
    352,
  ],
  ["reported", { kind: "complete", usage, output: { ok: false } }, 80, 261],
] as const)(
  "sends %s even when output is denied %#",
  async (outcome, result, input, cost) => {
    const { rpc, call } = fixture();
    const invoke = vi.fn(async () => result);
    expect(await call(callId, { ...attempt(), invoke })).toEqual({ ok: false });
    expect(rpc.mock.calls[1][1]).toMatchObject({
      p_outcome: outcome,
      p_reported_input_tokens: input,
      p_reported_output_tokens: input === null ? null : 12,
      p_reported_cost_usd_micros: cost,
    });
  },
);

it.each(["report", "field"])(
  "settles an unreadable usage %s as invalid and halts further calls",
  async (unreadable) => {
    const { rpc, call } = fixture(async (...[method]) =>
      method === "reserve_agent_model_call"
        ? [receipt]
        : [
            {
              ...settled,
              state: "halted",
              charged_input_tokens: 100,
              charged_output_tokens: 20,
              charged_cost_usd_micros: 351,
            },
          ],
    );
    const invoke = vi.fn(async () => ({
      kind: "complete" as const,
      get usage() {
        if (unreadable === "report") throw new Error("Unreadable usage");
        return {
          ...usage,
          get totalTokens(): number {
            throw new Error("Unreadable token count");
          },
        };
      },
      output,
    }));

    expect(await call(callId, { ...attempt(), invoke })).toEqual({ ok: false });
    expect(rpc.mock.calls[1][1]).toMatchObject({
      p_outcome: "invalid",
      p_reported_input_tokens: null,
      p_reported_output_tokens: null,
      p_reported_cost_usd_micros: null,
    });
    expect(await call(otherCallId, { ...attempt(), invoke })).toEqual({
      ok: false,
    });
    expect(invoke).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledTimes(2);
  },
);

it("denies unreadable output after settling verified usage", async () => {
  const { rpc, call } = fixture();
  const invoke = async () =>
    ({
      kind: "complete",
      usage,
      get output(): typeof output {
        throw new Error("Unreadable output");
      },
    }) as const;

  expect(await call(callId, { ...attempt(), invoke })).toEqual({ ok: false });
  expect(rpc.mock.calls[1][1]).toMatchObject({
    p_outcome: "reported",
    p_reported_input_tokens: 80,
    p_reported_output_tokens: 12,
    p_reported_cost_usd_micros: 261,
  });
});

it("denies output when reading its success flag cancels the call", async () => {
  const { call } = fixture();
  const controller = new AbortController();
  const invoke = async () =>
    ({
      kind: "complete",
      usage,
      output: {
        get ok(): true {
          controller.abort();
          return true;
        },
        value: output.value,
      },
    }) as const;

  expect(
    await call(callId, { ...attempt(), invoke }, controller.signal),
  ).toEqual({ ok: false });
  expect(controller.signal.aborted).toBe(true);
});

it("denies output when reading its value reaches the deadline", async () => {
  const timeoutMs = 1_000;
  const { call } = fixture(undefined, timeoutMs);
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const invoke = async () =>
    ({
      kind: "complete",
      usage,
      output: {
        ok: true,
        get value() {
          now = timeoutMs;
          return output.value;
        },
      },
    }) as const;

  try {
    expect(await call(callId, { ...attempt(), invoke })).toEqual({ ok: false });
    expect(now).toBe(timeoutMs);
  } finally {
    clock.mockRestore();
  }
});

it("retains the charge after an exception or a provider ignoring its deadline", async () => {
  for (const hangs of [false, true]) {
    const { call, rpc } = fixture(undefined, 50);
    let signal: AbortSignal | undefined;
    const invoke = vi.fn(async (current: AbortSignal) => {
      signal = current;
      if (hangs) return new Promise<never>(() => {});
      throw new Error("synthetic private response");
    });
    expect(await call(callId, { ...attempt(), invoke })).toEqual({ ok: false });
    if (hangs) expect(signal?.aborted).toBe(true);
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_outcome: "uncertain" });
  }
});

it("prevents dispatch if cancelled during reservation", async () => {
  const controller = new AbortController();
  const { call, rpc } = fixture(async () => {
    controller.abort();
    return [receipt];
  });
  const prepared = attempt();
  const result = await call(callId, prepared, controller.signal);
  expect(result).toEqual({ ok: false });
  expect(prepared.invoke).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledOnce();
});

it("retries a lost settlement exactly and rejects an earlier settlement timestamp", async () => {
  let settlements = 0;
  const { call, rpc } = fixture(async (...[method]) => {
    if (method === "reserve_agent_model_call") return [receipt];
    if (++settlements === 1) throw new Error("Lost settlement response");
    return [settled];
  });
  expect(await call(callId, attempt())).toEqual(output);
  expect(rpc.mock.calls[2][1]).toBe(rpc.mock.calls[1][1]);

  const forged = fixture(async (...[method]) =>
    method === "reserve_agent_model_call"
      ? [receipt]
      : [{ ...settled, settled_at: "2026-12-01T00:00:00.123455Z" }],
  );
  expect(await forged.call(callId, attempt())).toEqual({ ok: false });
});

it("never sends after a reservation commits with a lost response", async () => {
  let calls = 0;
  const { call } = fixture(async () => {
    if (++calls === 1) throw new Error("Lost reservation response");
    return [{ ...receipt, created: false }];
  });
  const prepared = attempt();
  expect(await call(callId, prepared)).toEqual({ ok: false });
  expect(await call(callId, prepared)).toEqual({ ok: false });
  expect(prepared.invoke).not.toHaveBeenCalled();
});

it("halts the guard immediately when invalid usage cannot be settled", async () => {
  const { call, rpc } = fixture(async (...[method]) => {
    if (method === "reserve_agent_model_call") return [receipt];
    throw new Error("Settlement unavailable");
  });
  const invoke = vi.fn(async () => ({ kind: "invalid-usage" }) as const);
  expect(await call(callId, { ...attempt(), invoke })).toEqual({ ok: false });
  expect(await call(otherCallId, attempt())).toEqual({ ok: false });
  expect(rpc).toHaveBeenCalledTimes(3);
});
