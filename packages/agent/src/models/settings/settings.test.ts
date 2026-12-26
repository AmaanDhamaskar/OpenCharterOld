import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { reserveModelUsage } from "../usage/index.ts";
import {
  readModelBillingEvidence,
  readModelCredential,
  readModelSettings,
  type ModelTask,
} from "./index.ts";

const demoEnv = {
  LLM_ENABLED: "1",
  LLM_PROVIDER: "openai",
  LLM_MODEL: "demo-default",
  LLM_API_KEY: "mock-default-credential",
  LLM_MAX_INPUT_TOKENS: "15000",
  LLM_MAX_OUTPUT_TOKENS: "2000",
  LLM_RUN_BUDGET_USD: "0.075001",
  LLM_MONTHLY_BUDGET_USD: "12.000003",
  LLM_INPUT_USD_PER_MILLION_TOKENS: "0.000001",
  LLM_OUTPUT_USD_PER_MILLION_TOKENS: "44.100005",
};

describe("readModelSettings", () => {
  it.each([undefined, "", "0"])("stays disabled with flag %s", (flag) => {
    expect(readModelSettings({ LLM_ENABLED: flag }).enabled).toBe(false);
    expect(readModelSettings({ ...demoEnv, LLM_ENABLED: flag })).toEqual({
      enabled: false,
    });
  });

  it.each(["true", "2", " 1", "1\n"])("rejects other enable flags", (flag) => {
    expect(() => readModelSettings({ LLM_ENABLED: flag })).toThrow(
      "Invalid model configuration for LLM_ENABLED.",
    );
  });

  it("resolves exact limits and inherits the complete default route", () => {
    const settings = readModelSettings({ ...demoEnv, LLM_MODEL_DRAFTING: "" });
    if (!settings.enabled) throw new Error("Expected enabled settings.");
    expect(settings).toMatchObject({
      maxInputTokens: 15000,
      maxOutputTokens: 2000,
      perRunUsdMicros: 75001,
      monthlyUsdMicros: 12000003,
    });
    expect(settings.routes.default).toEqual({
      provider: "openai",
      model: "demo-default",
      inputUsdMicrosPerMillionTokens: 1,
      outputUsdMicrosPerMillionTokens: 44100005,
    });
    for (const task of ["extraction", "drafting", "reasoning"] as const) {
      expect(settings.routes[task]).toBe(settings.routes.default);
      expect(readModelCredential(settings, task)).toBe(demoEnv.LLM_API_KEY);
    }
  });

  it("routes every explicit override with its own settings", () => {
    const env = {
      ...demoEnv,
      LLM_PROVIDER_EXTRACTION: "anthropic",
      LLM_MODEL_EXTRACTION: "demo-extraction",
      LLM_API_KEY_EXTRACTION: "mock-extraction-credential",
      LLM_INPUT_USD_PER_MILLION_TOKENS_EXTRACTION: "2.02",
      LLM_OUTPUT_USD_PER_MILLION_TOKENS_EXTRACTION: "5",
      LLM_PROVIDER_DRAFTING: "google",
      LLM_MODEL_DRAFTING: "models/demo-drafting",
      LLM_API_KEY_DRAFTING: "mock-drafting-credential",
      LLM_INPUT_USD_PER_MILLION_TOKENS_DRAFTING: "4",
      LLM_OUTPUT_USD_PER_MILLION_TOKENS_DRAFTING: "8",
      LLM_PROVIDER_REASONING: "openai-compatible",
      LLM_MODEL_REASONING: "demo/reasoning",
      LLM_API_KEY_REASONING: "mock-reasoning-credential",
      LLM_BASE_URL_REASONING: "https://models.example.invalid/v1",
      LLM_INPUT_USD_PER_MILLION_TOKENS_REASONING: "3",
      LLM_OUTPUT_USD_PER_MILLION_TOKENS_REASONING: "9",
    };
    const settings = readModelSettings(env);
    if (!settings.enabled) throw new Error("Expected enabled settings.");
    expect(settings.routes.extraction).toEqual({
      provider: "anthropic",
      model: "demo-extraction",
      inputUsdMicrosPerMillionTokens: 2020000,
      outputUsdMicrosPerMillionTokens: 5000000,
    });
    expect(settings.routes.drafting).toEqual({
      provider: "google",
      model: "models/demo-drafting",
      inputUsdMicrosPerMillionTokens: 4000000,
      outputUsdMicrosPerMillionTokens: 8000000,
    });
    expect(settings.routes.reasoning).toEqual({
      provider: "openai-compatible",
      model: "demo/reasoning",
      baseUrl: "https://models.example.invalid/v1",
      inputUsdMicrosPerMillionTokens: 3000000,
      outputUsdMicrosPerMillionTokens: 9000000,
    });
    expect(readModelCredential(settings, "default")).toBe(env.LLM_API_KEY);
    expect(readModelCredential(settings, "extraction")).toBe(
      env.LLM_API_KEY_EXTRACTION,
    );
    expect(readModelCredential(settings, "drafting")).toBe(
      env.LLM_API_KEY_DRAFTING,
    );
    expect(readModelCredential(settings, "reasoning")).toBe(
      env.LLM_API_KEY_REASONING,
    );

    for (const snapshot of [
      JSON.stringify(settings),
      inspect(settings, { showHidden: true, depth: null }),
    ]) {
      expect(snapshot).not.toContain("mock-");
    }
    expect(Object.isFrozen(settings)).toBe(true);
    expect(Object.isFrozen(settings.routes)).toBe(true);
    expect(Object.isFrozen(settings.routes.reasoning)).toBe(true);
    expect(() => readModelCredential({ ...settings }, "reasoning")).toThrow(
      "Model credential is unavailable.",
    );
    env.LLM_API_KEY_REASONING = "mock-replacement";
    expect(readModelCredential(settings, "reasoning")).toBe(
      "mock-reasoning-credential",
    );
  });

  it.each(Object.keys(demoEnv).filter((key) => key !== "LLM_ENABLED"))(
    "requires %s when enabled",
    (key) => {
      expect(() => readModelSettings({ ...demoEnv, [key]: "" })).toThrow(
        "Invalid model configuration for " + key + ".",
      );
    },
  );

  it.each([
    ["LLM_MODEL_EXTRACTION", "demo-extraction"],
    ["LLM_PROVIDER_EXTRACTION", "anthropic"],
    ["LLM_API_KEY_EXTRACTION", "mock-extraction-credential"],
    ["LLM_BASE_URL_EXTRACTION", "https://models.example.invalid"],
    ["LLM_INPUT_USD_PER_MILLION_TOKENS_EXTRACTION", "2"],
    ["LLM_OUTPUT_USD_PER_MILLION_TOKENS_EXTRACTION", "2"],
  ])("requires a complete override when %s is set", (key, value) => {
    expect(() => readModelSettings({ ...demoEnv, [key]: value })).toThrow(
      /Invalid model configuration for LLM_.*_EXTRACTION\./,
    );
  });

  it("requires an override key even on the default provider", () => {
    expect(() =>
      readModelSettings({
        ...demoEnv,
        LLM_PROVIDER_EXTRACTION: "openai",
        LLM_MODEL_EXTRACTION: "demo-extraction",
        LLM_INPUT_USD_PER_MILLION_TOKENS_EXTRACTION: "2",
        LLM_OUTPUT_USD_PER_MILLION_TOKENS_EXTRACTION: "5",
        OPENAI_API_KEY: "mock-ambient-credential",
      }),
    ).toThrow("Invalid model configuration for LLM_API_KEY_EXTRACTION.");
  });

  it("ignores SDK keys and refuses a missing explicit credential", () => {
    expect(() =>
      readModelSettings({
        ...demoEnv,
        LLM_API_KEY: undefined,
        OPENAI_API_KEY: "mock-ambient-credential",
      }),
    ).toThrow("Invalid model configuration for LLM_API_KEY.");
  });

  it("reports unknown model variables without echoing names or values", () => {
    expect(() =>
      readModelSettings({ ...demoEnv, LLM_MOCK_PRIVATE: "mock-value" }),
    ).toThrow(/^Unknown model configuration variable\.$/);
  });

  it.each([
    ["LLM_PROVIDER", "unsupported"],
    ["LLM_MODEL", "../invalid"],
    ["LLM_MODEL", "https://models.example.invalid"],
    ["LLM_API_KEY", "mock-private-value\n"],
    ["LLM_BASE_URL", "https://models.example.invalid/v1"],
    ["LLM_MAX_INPUT_TOKENS", "1000000001"],
    ["LLM_MAX_INPUT_TOKENS", "01"],
    ["LLM_MAX_INPUT_TOKENS", "+1"],
    ["LLM_MAX_INPUT_TOKENS", "Infinity"],
    ["LLM_MAX_OUTPUT_TOKENS", "0"],
    ["LLM_MAX_OUTPUT_TOKENS", "1.0"],
    ["LLM_MAX_OUTPUT_TOKENS", "1e3"],
    ["LLM_RUN_BUDGET_USD", "12.000004"],
    ["LLM_RUN_BUDGET_USD", "1e-6"],
    ["LLM_RUN_BUDGET_USD", "0.0000001"],
    ["LLM_MONTHLY_BUDGET_USD", "1000000.000001"],
    ["LLM_MONTHLY_BUDGET_USD", "0.00"],
    ["LLM_MONTHLY_BUDGET_USD", "9999999999999999999"],
    ["LLM_INPUT_USD_PER_MILLION_TOKENS", "0"],
    ["LLM_OUTPUT_USD_PER_MILLION_TOKENS", "-1"],
  ])("rejects invalid values for %s without revealing them", (key, value) => {
    expect(() => readModelSettings({ ...demoEnv, [key]: value })).toThrow(
      new Error("Invalid model configuration for " + key + "."),
    );
  });

  it("accepts registry maxima and equal run and monthly limits", () => {
    expect(
      readModelSettings({
        ...demoEnv,
        LLM_MAX_INPUT_TOKENS: "1000000000",
        LLM_MAX_OUTPUT_TOKENS: "1000000000",
        LLM_RUN_BUDGET_USD: "1000000",
        LLM_MONTHLY_BUDGET_USD: "1000000.000000",
      }),
    ).toMatchObject({
      maxInputTokens: 1000000000,
      maxOutputTokens: 1000000000,
      perRunUsdMicros: 1000000000000,
      monthlyUsdMicros: 1000000000000,
    });
  });

  it.each([
    undefined,
    "http://models.example.invalid",
    "//models.example.invalid",
    "https://mock-username:mock-password@models.example.invalid",
    "https://models.example.invalid?",
    "https://models.example.invalid#",
    "https://models.example.invalid/v1?secret=mock-private",
    "https://models.example.invalid/v1/../other",
    "https://models.example.invalid/%2e%2e",
    "https://models.example.invalid\\v1",
    "https://models.example.invalid:65536",
    "https://models.example.invalid/v1\n",
  ])("rejects invalid custom endpoints without exposing their value", (url) => {
    expect(() =>
      readModelSettings({
        ...demoEnv,
        LLM_PROVIDER: "openai-compatible",
        LLM_BASE_URL: url,
      }),
    ).toThrow(/^Invalid model configuration for LLM_BASE_URL\.$/);
  });
});

describe("readModelBillingEvidence", () => {
  const billable = {
    LLM_MAX_BILLABLE_INPUT_TOKENS: "100",
    LLM_MAX_BILLABLE_OUTPUT_TOKENS: "20",
  };
  const reasoningRoute = {
    LLM_PROVIDER_REASONING: demoEnv.LLM_PROVIDER,
    LLM_MODEL_REASONING: demoEnv.LLM_MODEL,
    LLM_API_KEY_REASONING: "mock-reasoning-credential",
    LLM_INPUT_USD_PER_MILLION_TOKENS_REASONING: "4",
    LLM_OUTPUT_USD_PER_MILLION_TOKENS_REASONING: "8",
  };

  it("provides no evidence for disabled settings or an absent pair", () => {
    const disabled = readModelSettings({ ...billable, LLM_ENABLED: "0" });
    const absent = readModelSettings(demoEnv);
    const blank = readModelSettings({
      ...demoEnv,
      LLM_MAX_BILLABLE_INPUT_TOKENS: "",
      LLM_MAX_BILLABLE_OUTPUT_TOKENS: "",
    });
    expect(absent.enabled).toBe(true);
    expect(blank.enabled).toBe(true);
    for (const settings of [disabled, absent, blank]) {
      expect(readModelBillingEvidence(settings, "default")).toBeUndefined();
    }
  });

  it.each(["INPUT", "OUTPUT"])("requires a pair when %s is set", (side) => {
    const missing = side === "INPUT" ? "OUTPUT" : "INPUT";
    expect(() =>
      readModelSettings({
        ...demoEnv,
        ["LLM_MAX_BILLABLE_" + side + "_TOKENS"]: "42",
      }),
    ).toThrow(
      `Invalid model configuration for LLM_MAX_BILLABLE_${missing}_TOKENS.`,
    );
  });

  it.each(["0", "01", "1.0", "1e3", "+1", "-1", "1\n", " ", "1000000001"])(
    "rejects malformed and out-of-range route ceilings",
    (value) => {
      expect(() =>
        readModelSettings({
          ...demoEnv,
          ...billable,
          LLM_MAX_BILLABLE_INPUT_TOKENS: value,
        }),
      ).toThrow(
        "Invalid model configuration for LLM_MAX_BILLABLE_INPUT_TOKENS.",
      );
      expect(() =>
        readModelSettings({
          ...demoEnv,
          ...reasoningRoute,
          LLM_MAX_BILLABLE_INPUT_TOKENS_REASONING: "1",
          LLM_MAX_BILLABLE_OUTPUT_TOKENS_REASONING: value,
        }),
      ).toThrow(
        "Invalid model configuration for LLM_MAX_BILLABLE_OUTPUT_TOKENS_REASONING.",
      );
    },
  );

  it("requires independent bounds for a fully configured override", () => {
    const settings = readModelSettings({
      ...demoEnv,
      ...billable,
      ...reasoningRoute,
    });
    expect(readModelBillingEvidence(settings, "default")).toBeDefined();
    expect(readModelBillingEvidence(settings, "reasoning")).toBeUndefined();

    expect(() =>
      readModelSettings({
        ...demoEnv,
        ...reasoningRoute,
        LLM_MAX_BILLABLE_INPUT_TOKENS_REASONING: "120",
      }),
    ).toThrow(
      "Invalid model configuration for LLM_MAX_BILLABLE_OUTPUT_TOKENS_REASONING.",
    );
    expect(() =>
      readModelSettings({
        ...demoEnv,
        LLM_MAX_BILLABLE_INPUT_TOKENS_REASONING: "120",
        LLM_MAX_BILLABLE_OUTPUT_TOKENS_REASONING: "25",
      }),
    ).toThrow("Invalid model configuration for LLM_PROVIDER_REASONING.");
  });

  it("binds frozen evidence to each original task and route", () => {
    const settings = readModelSettings({
      ...demoEnv,
      LLM_MAX_BILLABLE_INPUT_TOKENS: "1000000000",
      LLM_MAX_BILLABLE_OUTPUT_TOKENS: "1",
      LLM_MAX_BILLABLE_INPUT_TOKENS_DRAFTING: "",
      LLM_MAX_BILLABLE_OUTPUT_TOKENS_DRAFTING: "",
    });
    if (!settings.enabled) throw new Error("Expected enabled settings.");

    const tasks = ["default", "extraction", "drafting", "reasoning"] as const;
    for (const task of tasks) {
      const evidence = readModelBillingEvidence(settings, task);
      if (!evidence) throw new Error("Expected billing evidence.");
      expect(evidence.task).toBe(task);
      expect(evidence.route).toBe(settings.routes[task]);
      expect(evidence.route).toBe(settings.routes.default);
      expect(evidence.bounds).toEqual({
        input: { source: "configured-worst-case", tokens: 1_000_000_000 },
        output: { source: "configured-worst-case", tokens: 1 },
      });
      for (const part of [
        evidence,
        evidence.route,
        evidence.bounds,
        evidence.bounds.input,
        evidence.bounds.output,
      ]) {
        expect(Object.isFrozen(part)).toBe(true);
      }
    }
    const copy = { ...settings };
    expect(readModelBillingEvidence(copy, "default")).toBeUndefined();
    expect(
      readModelBillingEvidence(structuredClone(settings), "default"),
    ).toBeUndefined();
    expect(
      readModelBillingEvidence(settings, "toString" as ModelTask),
    ).toBeUndefined();
  });

  it("reserves each configured ceiling within the remaining budget", () => {
    const settings = readModelSettings({
      ...demoEnv,
      ...billable,
      ...reasoningRoute,
      LLM_INPUT_USD_PER_MILLION_TOKENS: "2",
      LLM_OUTPUT_USD_PER_MILLION_TOKENS: "5",
      LLM_RUN_BUDGET_USD: "0.00068",
      LLM_MAX_BILLABLE_INPUT_TOKENS_REASONING: "120",
      LLM_MAX_BILLABLE_OUTPUT_TOKENS_REASONING: "25",
    });
    const remaining = {
      runInputTokens: 200,
      runOutputTokens: 40,
      runUsdMicros: 680,
      monthlyUsdMicros: 700,
    };
    const inherited = readModelBillingEvidence(settings, "extraction");
    const override = readModelBillingEvidence(settings, "reasoning");
    if (!inherited || !override) throw new Error("Expected billing evidence.");
    expect(
      reserveModelUsage(settings, "extraction", inherited, remaining),
    ).toMatchObject({
      kind: "reserved",
      reservation: {
        maximum: { inputTokens: 100, outputTokens: 20, costUsdMicros: 300 },
      },
    });
    expect(
      reserveModelUsage(settings, "reasoning", override, remaining),
    ).toMatchObject({
      kind: "reserved",
      reservation: {
        maximum: { inputTokens: 120, outputTokens: 25, costUsdMicros: 680 },
      },
    });
    expect(
      reserveModelUsage(settings, "reasoning", override, {
        ...remaining,
        runUsdMicros: 679,
      }),
    ).toEqual({ kind: "denied", reason: "limit-exceeded" });
    expect(
      reserveModelUsage(settings, "reasoning", inherited, remaining),
    ).toEqual({ kind: "denied", reason: "unbounded-call" });
  });
});
