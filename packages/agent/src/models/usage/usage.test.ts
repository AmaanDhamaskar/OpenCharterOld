import { describe, expect, it } from "vitest";
import { readModelSettings } from "../settings/index";
import { reserveModelUsage, settleModelUsage } from "./index";

const env = {
  LLM_ENABLED: "1",
  LLM_PROVIDER: "openai",
  LLM_MODEL: "demo-default",
  LLM_API_KEY: "mock-default-credential",
  LLM_MAX_INPUT_TOKENS: "200",
  LLM_MAX_OUTPUT_TOKENS: "40",
  LLM_RUN_BUDGET_USD: "0.001",
  LLM_MONTHLY_BUDGET_USD: "0.002",
  LLM_INPUT_USD_PER_MILLION_TOKENS: "2.500001",
  LLM_OUTPUT_USD_PER_MILLION_TOKENS: "5.000001",
  LLM_PROVIDER_REASONING: "anthropic",
  LLM_MODEL_REASONING: "demo-reasoning",
  LLM_API_KEY_REASONING: "mock-reasoning-credential",
  LLM_INPUT_USD_PER_MILLION_TOKENS_REASONING: "4",
  LLM_OUTPUT_USD_PER_MILLION_TOKENS_REASONING: "8",
};

function modelSettings(overrides: Record<string, string> = {}) {
  const settings = readModelSettings({ ...env, ...overrides });
  if (!settings.enabled) throw new Error("Expected enabled settings.");
  return settings;
}

const settings = modelSettings();
const available = {
  runInputTokens: 200,
  runOutputTokens: 40,
  runUsdMicros: 1000,
  monthlyUsdMicros: 2000,
};
function bounds(input = 100, output = 20) {
  return {
    input: { source: "configured-worst-case", tokens: input },
    output: { source: "provider-enforced", tokens: output },
  };
}
const evidence = { route: settings.routes.default, bounds: bounds() };
const usage = {
  inputTokens: 80,
  outputTokens: 12,
  totalTokens: 92,
  cachedInputTokens: 25,
  reasoningOutputTokens: 4,
};

function requireReservation(
  result = reserveModelUsage(settings, "default", evidence, available),
) {
  if (result.kind !== "reserved") throw new Error("Expected reservation.");
  return result.reservation;
}

describe("reserveModelUsage", () => {
  it("rounds up a fractional USD micro and accepts exact availability", () => {
    const reservation = requireReservation(
      reserveModelUsage(settings, "default", evidence, {
        runInputTokens: 100,
        runOutputTokens: 20,
        runUsdMicros: 351,
        monthlyUsdMicros: 351,
      }),
    );
    expect(reservation.maximum).toEqual({
      inputTokens: 100,
      outputTokens: 20,
      costUsdMicros: 351,
    });
  });

  it("preserves remainders beyond the safe integer range", () => {
    const large = modelSettings({
      LLM_MAX_INPUT_TOKENS: "1000000000",
      LLM_RUN_BUDGET_USD: "1000000",
      LLM_MONTHLY_BUDGET_USD: "1000000",
      LLM_INPUT_USD_PER_MILLION_TOKENS: "999.999999",
      LLM_OUTPUT_USD_PER_MILLION_TOKENS: "0.000001",
    });
    const remaining = {
      runInputTokens: 1_000_000_000,
      runOutputTokens: 1,
      runUsdMicros: 1_000_000_000_000,
      monthlyUsdMicros: 1_000_000_000_000,
    };
    const bound = {
      route: large.routes.default,
      bounds: bounds(999_999_999, 1),
    };
    expect(
      requireReservation(
        reserveModelUsage(large, "default", bound, remaining),
      ).maximum.costUsdMicros,
    ).toBe(999_999_998_001);
    const aboveLimit = modelSettings({
      LLM_MAX_INPUT_TOKENS: "1000000000",
      LLM_RUN_BUDGET_USD: "1000000",
      LLM_MONTHLY_BUDGET_USD: "1000000",
      LLM_INPUT_USD_PER_MILLION_TOKENS: "1000000",
    });
    expect(
      reserveModelUsage(
        aboveLimit,
        "default",
        { ...bound, route: aboveLimit.routes.default },
        remaining,
      ),
    ).toEqual({ kind: "denied", reason: "limit-exceeded" });
  });

  it("enforces independent route rates and bounds", () => {
    const override = { ...evidence, route: settings.routes.reasoning };
    expect(
      requireReservation(
        reserveModelUsage(settings, "reasoning", override, available),
      ).maximum.costUsdMicros,
    ).toBe(560);
    expect(requireReservation().maximum.costUsdMicros).toBe(351);
    expect(
      settleModelUsage(
        requireReservation(
          reserveModelUsage(settings, "reasoning", override, available),
        ),
        { kind: "complete", usage },
      ).charge.costUsdMicros,
    ).toBe(416);
    expect(
      reserveModelUsage(settings, "reasoning", evidence, available),
    ).toEqual({ kind: "denied", reason: "unbounded-call" });
  });

  it("refuses disabled settings", () => {
    expect(
      reserveModelUsage({ enabled: false }, "default", evidence, available),
    ).toEqual({ kind: "denied", reason: "model-disabled" });
  });

  it.each([
    null,
    { input: bounds().input },
    { ...bounds(), output: { source: "requested-only", tokens: 20 } },
    bounds(1.1),
    bounds(-1),
    bounds(Infinity),
    bounds(NaN),
    bounds(1_000_000_001),
    bounds(100, 0),
  ])("refuses missing, unproven or invalid bounds %#", (unbounded) => {
    expect(
      reserveModelUsage(
        settings,
        "default",
        { ...evidence, bounds: unbounded },
        available,
      ),
    ).toEqual({ kind: "denied", reason: "unbounded-call" });
  });

  it.each([
    ["runInputTokens", 99],
    ["runOutputTokens", 19],
    ["runUsdMicros", 350],
    ["monthlyUsdMicros", 350],
  ] as const)("refuses insufficient or zero %s", (field, insufficient) => {
    for (const value of [insufficient, 0]) {
      const remaining = { ...available, [field]: value };
      expect(
        reserveModelUsage(settings, "default", evidence, remaining),
      ).toEqual({ kind: "denied", reason: "limit-exceeded" });
    }
  });

  it.each([-1, 350.5, Infinity, NaN, 1_000_000_000_001])(
    "rejects invalid balances",
    (runUsdMicros) => {
      expect(
        reserveModelUsage(settings, "default", evidence, {
          ...available,
          runUsdMicros,
        }),
      ).toEqual({ kind: "denied", reason: "invalid-availability" });
    },
  );

  it("enforces configured ceilings even with higher remaining balances", () => {
    const low = modelSettings({ LLM_RUN_BUDGET_USD: "0.00035" });
    expect(
      reserveModelUsage(
        low,
        "default",
        { ...evidence, route: low.routes.default },
        available,
      ),
    ).toEqual({ kind: "denied", reason: "limit-exceeded" });
    expect(
      reserveModelUsage(
        settings,
        "default",
        { ...evidence, bounds: bounds(201, 1) },
        { ...available, runInputTokens: 201 },
      ),
    ).toEqual({ kind: "denied", reason: "limit-exceeded" });
  });
});

describe("settleModelUsage", () => {
  it("charges cached input and reasoning output in the totals", () => {
    expect(
      settleModelUsage(requireReservation(), { kind: "complete", usage }),
    ).toEqual({
      kind: "settled",
      charge: { inputTokens: 80, outputTokens: 12, costUsdMicros: 261 },
    });
  });

  it.each([
    [260, 261],
    [300, 300],
    [351, 351],
  ])("takes the greater of computed and reported cost %i", (reported, cost) => {
    expect(
      settleModelUsage(requireReservation(), {
        kind: "complete",
        usage: { ...usage, reportedCostUsdMicros: reported },
      }),
    ).toMatchObject({ kind: "settled", charge: { costUsdMicros: cost } });
  });

  it.each([
    { ...usage, inputTokens: -1 },
    { ...usage, outputTokens: 12.5 },
    { ...usage, totalTokens: 91 },
    { ...usage, cachedInputTokens: 81 },
    { ...usage, reasoningOutputTokens: 13 },
    { ...usage, cachedInputTokens: undefined },
    { ...usage, reasoningOutputTokens: "4" },
    { ...usage, totalTokens: Infinity },
    { ...usage, totalTokens: Number.MAX_SAFE_INTEGER + 1 },
    { ...usage, reportedCostUsdMicros: -1 },
    { ...usage, reportedCostUsdMicros: 260.01 },
    { ...usage, reportedCostUsdMicros: NaN },
    { ...usage, unrecognizedBillableTokens: 12 },
  ])("keeps the full reservation and halts on invalid usage %#", (invalid) => {
    const reservation = requireReservation();
    expect(
      settleModelUsage(reservation, { kind: "complete", usage: invalid }),
    ).toEqual({
      kind: "halt",
      charge: reservation.maximum,
      reason: "invalid-usage",
    });
  });

  it.each([
    { inputTokens: 101, outputTokens: 12, totalTokens: 113 },
    { inputTokens: 80, outputTokens: 21, totalTokens: 101 },
  ])("halts if either token count exceeds its bound", (totals) => {
    const reservation = requireReservation();
    expect(
      settleModelUsage(reservation, {
        kind: "complete",
        usage: { ...usage, ...totals },
      }),
    ).toEqual({
      kind: "halt",
      charge: reservation.maximum,
      reason: "usage-overrun",
    });
  });

  it("halts on a reported cost above the maximum despite valid tokens", () => {
    const reservation = requireReservation();
    expect(
      settleModelUsage(reservation, {
        kind: "complete",
        usage: { ...usage, reportedCostUsdMicros: 352 },
      }),
    ).toEqual({
      kind: "halt",
      charge: reservation.maximum,
      reason: "cost-overrun",
    });
  });

  it.each(["timeout", "ambiguous", "missing-usage"] as const)(
    "keeps the full reservation on %s",
    (kind) => {
      const reservation = requireReservation();
      expect(settleModelUsage(reservation, { kind })).toEqual({
        kind: "retained",
        charge: reservation.maximum,
        reason: kind,
      });
    },
  );

  it.each([undefined, null])("retains missing usage", (missing) => {
    const reservation = requireReservation();
    expect(
      settleModelUsage(reservation, { kind: "complete", usage: missing }),
    ).toEqual({
      kind: "retained",
      charge: reservation.maximum,
      reason: "missing-usage",
    });
  });

  it("bounds the second turn against the remaining balance", () => {
    const first = settleModelUsage(requireReservation(), {
      kind: "complete",
      usage,
    });
    const second = reserveModelUsage(
      settings,
      "default",
      { ...evidence, bounds: bounds(120, 28) },
      {
        runInputTokens: available.runInputTokens - first.charge.inputTokens,
        runOutputTokens: available.runOutputTokens - first.charge.outputTokens,
        runUsdMicros: 702 - first.charge.costUsdMicros,
        monthlyUsdMicros: 702 - first.charge.costUsdMicros,
      },
    );
    expect(requireReservation(second).maximum).toEqual({
      inputTokens: 120,
      outputTokens: 28,
      costUsdMicros: 441,
    });
  });

  it("consumes the full maximum on repeated ambiguous attempts", () => {
    let remaining = { ...available, runUsdMicros: 702, monthlyUsdMicros: 702 };
    for (let attempt = 0; attempt < 2; attempt++) {
      const reservation = requireReservation(
        reserveModelUsage(settings, "default", evidence, remaining),
      );
      const { charge } = settleModelUsage(reservation, { kind: "ambiguous" });
      remaining = {
        runInputTokens: remaining.runInputTokens - charge.inputTokens,
        runOutputTokens: remaining.runOutputTokens - charge.outputTokens,
        runUsdMicros: remaining.runUsdMicros - charge.costUsdMicros,
        monthlyUsdMicros: remaining.monthlyUsdMicros - charge.costUsdMicros,
      };
    }
    expect(remaining).toEqual({
      runInputTokens: 0,
      runOutputTokens: 0,
      runUsdMicros: 0,
      monthlyUsdMicros: 0,
    });
    const third = reserveModelUsage(settings, "default", evidence, remaining);
    expect(third).toEqual({ kind: "denied", reason: "limit-exceeded" });
  });
});
