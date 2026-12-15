import { z } from "zod";
import type {
  EnabledModelSettings,
  ModelSettings,
  ModelTask,
} from "../settings/index.ts";

// These limits match the model settings and agent run registry.
const maxTokens = 1_000_000_000;
const maxUsdMicros = 1_000_000_000_000;
const tokensPerMillion = 1_000_000n;

const nonnegativeInteger = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const tokens = nonnegativeInteger.max(maxTokens);
const usdMicros = nonnegativeInteger.max(maxUsdMicros);

const availability = z.strictObject({
  runInputTokens: tokens,
  runOutputTokens: tokens,
  runUsdMicros: usdMicros,
  monthlyUsdMicros: usdMicros,
});

const tokenBound = z.strictObject({
  source: z.enum(["provider-enforced", "configured-worst-case"]),
  tokens: tokens.min(1),
});

const callBounds = z.strictObject({
  input: tokenBound,
  output: tokenBound,
});

const providerUsage = z.strictObject({
  inputTokens: nonnegativeInteger,
  outputTokens: nonnegativeInteger,
  totalTokens: nonnegativeInteger,
  cachedInputTokens: nonnegativeInteger,
  reasoningOutputTokens: nonnegativeInteger,
  reportedCostUsdMicros: nonnegativeInteger.optional(),
});

type Route = EnabledModelSettings["routes"][ModelTask];
type Rates = Pick<
  Route,
  "inputUsdMicrosPerMillionTokens" | "outputUsdMicrosPerMillionTokens"
>;
type TokenTotals = Readonly<{ inputTokens: number; outputTokens: number }>;
type Charge = TokenTotals & Readonly<{ costUsdMicros: number }>;
type Reservation = Readonly<{ maximum: Charge; rates: Rates }>;
type ReservationResult =
  | { kind: "reserved"; reservation: Reservation }
  | {
      kind: "denied";
      reason:
        | "model-disabled"
        | "unbounded-call"
        | "invalid-availability"
        | "limit-exceeded";
    };

type UncertainReason = "timeout" | "ambiguous" | "missing-usage";
type AttemptOutcome =
  | { kind: "complete"; usage: unknown }
  | { kind: UncertainReason };
type Settlement =
  | { kind: "settled"; charge: Charge }
  | { kind: "retained"; charge: Charge; reason: UncertainReason }
  | {
      kind: "halt";
      charge: Charge;
      reason: "invalid-usage" | "usage-overrun" | "cost-overrun";
    };

function costFor(totals: TokenTotals, rates: Rates): bigint {
  const numerator =
    BigInt(totals.inputTokens) * BigInt(rates.inputUsdMicrosPerMillionTokens) +
    BigInt(totals.outputTokens) * BigInt(rates.outputUsdMicrosPerMillionTokens);
  return (numerator + tokensPerMillion - 1n) / tokensPerMillion;
}

export function reserveModelUsage(
  settings: ModelSettings,
  task: ModelTask,
  evidence: Readonly<{ route: Route; bounds: unknown }>,
  remaining: unknown,
): ReservationResult {
  if (!settings.enabled) return { kind: "denied", reason: "model-disabled" };

  const route = settings.routes[task];
  const bounds = callBounds.safeParse(evidence.bounds);
  if (
    !Object.hasOwn(settings.routes, task) ||
    route !== evidence.route ||
    !bounds.success
  ) {
    return { kind: "denied", reason: "unbounded-call" };
  }

  const available = availability.safeParse(remaining);
  if (!available.success) {
    return { kind: "denied", reason: "invalid-availability" };
  }

  const totals = {
    inputTokens: bounds.data.input.tokens,
    outputTokens: bounds.data.output.tokens,
  };
  const rates = Object.freeze({
    inputUsdMicrosPerMillionTokens: route.inputUsdMicrosPerMillionTokens,
    outputUsdMicrosPerMillionTokens: route.outputUsdMicrosPerMillionTokens,
  });
  const cost = costFor(totals, rates);
  const run = available.data;
  const inputLimit = Math.min(settings.maxInputTokens, run.runInputTokens);
  const outputLimit = Math.min(settings.maxOutputTokens, run.runOutputTokens);
  if (
    totals.inputTokens > inputLimit ||
    totals.outputTokens > outputLimit ||
    cost > BigInt(Math.min(settings.perRunUsdMicros, run.runUsdMicros)) ||
    cost > BigInt(Math.min(settings.monthlyUsdMicros, run.monthlyUsdMicros))
  ) {
    return { kind: "denied", reason: "limit-exceeded" };
  }

  const maximum = Object.freeze({ ...totals, costUsdMicros: Number(cost) });
  return { kind: "reserved", reservation: Object.freeze({ maximum, rates }) };
}

export function settleModelUsage(
  { maximum, rates }: Reservation,
  outcome: AttemptOutcome,
): Settlement {
  if (outcome.kind !== "complete") {
    return { kind: "retained", charge: maximum, reason: outcome.kind };
  }
  if (outcome.usage === undefined || outcome.usage === null) {
    return { kind: "retained", charge: maximum, reason: "missing-usage" };
  }

  const parsed = providerUsage.safeParse(outcome.usage);
  if (!parsed.success) {
    return { kind: "halt", charge: maximum, reason: "invalid-usage" };
  }

  const usage = parsed.data;
  if (
    usage.inputTokens > maximum.inputTokens ||
    usage.outputTokens > maximum.outputTokens
  ) {
    return { kind: "halt", charge: maximum, reason: "usage-overrun" };
  }
  if (
    usage.cachedInputTokens > usage.inputTokens ||
    usage.reasoningOutputTokens > usage.outputTokens ||
    usage.totalTokens !== usage.inputTokens + usage.outputTokens
  ) {
    return { kind: "halt", charge: maximum, reason: "invalid-usage" };
  }

  const cost = costFor(usage, rates);
  const reportedCost = BigInt(usage.reportedCostUsdMicros ?? 0);
  const charge = cost > reportedCost ? cost : reportedCost;
  if (charge > BigInt(maximum.costUsdMicros)) {
    return { kind: "halt", charge: maximum, reason: "cost-overrun" };
  }
  return {
    kind: "settled",
    charge: {
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      costUsdMicros: Number(charge),
    },
  };
}
