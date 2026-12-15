import { z } from "zod";
import { MAX_DECIMAL_DIGITS, MAX_SCALE } from "./exact-value.ts";
import { inspectOcfJson } from "./ocf/json-input.ts";

export const SCENARIO_ENGINE_VERSION = "m2-scenario-1";

// Only simulator-owned messages cross the JSON boundary.
export class ScenarioTermsError extends RangeError {}

const id = z
  .string()
  .max(128)
  .regex(/\S/u)
  .refine((value) => !/\p{Cc}/u.test(value));
const currency = z.string().regex(/^[A-Z]{3}$/u);
const shares = z
  .string()
  .max(MAX_DECIMAL_DIGITS)
  .regex(/^(0|[1-9][0-9]*)$/u);
const decimal = z
  .string()
  .max(MAX_DECIMAL_DIGITS + 1)
  .regex(/^[0-9]+(?:\.[0-9]+)?$/u)
  .refine((value) => {
    const [whole, fraction = ""] = value.split(".");
    return (
      whole.length + fraction.length <= MAX_DECIMAL_DIGITS &&
      fraction.length <= MAX_SCALE
    );
  });
const date = z.iso.date().refine((value) => !value.startsWith("0000"));
const money = z.strictObject({ currency, amount: decimal });
const timing = z.enum(["pre-money", "post-money"]);

const destination = { holderId: id, classId: id };
const poolChoice = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("plan"), planId: id, ...destination }),
  z.strictObject({ kind: z.literal("existing-class"), ...destination }),
  z.strictObject({ kind: z.literal("new-class"), ...destination }),
]);
const balance = z.strictObject({
  id,
  shares,
  label: z.string().max(256).regex(/\S/u).optional(),
});
const baseline = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("ledger"),
    revision: z
      .string()
      .max(19)
      .regex(/^(0|[1-9][0-9]*)$/u)
      .refine((value) => value.length < 19 || value <= "9223372036854775807"),
    asOf: date,
    pool: poolChoice,
  }),
  z.strictObject({
    kind: z.literal("hypothetical"),
    basisClassId: id,
    fullyDilutedShares: shares,
    holders: z.array(balance).max(10_000),
    classes: z.array(balance).max(10_000),
    availablePool: z.strictObject({ ...destination, shares }),
    grantedShares: shares,
    outstanding: z
      .array(z.strictObject({ classId: id, shares, reportingShares: shares }))
      .max(256),
  }),
]);

const fixedPool = z.strictObject({
  kind: z.literal("fixed"),
  timing,
  increaseShares: shares,
});
const targetPool = z.strictObject({
  kind: z.literal("target"),
  timing,
  targetAvailableFraction: decimal,
});
const cash = {
  classId: id,
  baseCash: decimal,
  valuation: z.strictObject({ basis: timing, amount: decimal }),
  checks: z.array(z.strictObject({ holderId: id, cash: decimal })).max(1_000),
  remainderHolderId: id.optional(),
};
const cashWithParticipation = z.strictObject({
  ...cash,
  participation: z
    .strictObject({
      mode: z.enum(["included", "extra"]),
      holderIds: z.array(id).min(1).max(1_000),
    })
    .optional(),
});

const safeTerms = z.strictObject({
  cap: z
    .strictObject({
      valuation: decimal,
      basis: timing,
      poolIncreaseIncludedShares: shares,
    })
    .nullable(),
  discountRate: decimal.nullable(),
});
const safe = z.strictObject({
  holderId: id,
  currency,
  capClassId: id.optional(),
  discountClassId: id.optional(),
  safe: z.strictObject({
    id,
    purchaseAmount: decimal,
    terms: safeTerms,
    mfn: z
      .discriminatedUnion("decision", [
        z.strictObject({ decision: z.literal("decline") }),
        z.strictObject({ decision: z.literal("adopt"), terms: safeTerms }),
      ])
      .nullable(),
  }),
});

const note = z.strictObject({
  noteId: id,
  ...destination,
  terms: z.strictObject({
    principal: money,
    annualRate: decimal,
    accrualStart: date,
    dayCount: z.discriminatedUnion("convention", [
      z.strictObject({ convention: z.enum(["ACTUAL_365", "ACTUAL_360"]) }),
      z.strictObject({
        convention: z.literal("30_360"),
        variant: z.enum(["30E/360", "30/360 Bond Basis"]),
      }),
    ]),
    accrual: z.discriminatedUnion("method", [
      z.strictObject({ method: z.literal("SIMPLE") }),
      z.strictObject({
        method: z.literal("COMPOUNDING"),
        capitalizationDates: z.array(date).max(120),
      }),
    ]),
    interestTreatment: z.enum(["convert", "exclude"]),
    cap: z
      .strictObject({
        basis: z.literal("fixed"),
        valuation: money,
        capitalizationShares: shares,
      })
      .nullable(),
    discountRate: decimal.nullable(),
    priceChoice: z.enum(["round", "cap", "discount", "lowest"]),
    shareRounding: z.enum([
      "exact",
      "toward-zero",
      "floor",
      "ceil",
      "half-away-from-zero",
      "half-even",
    ]),
  }),
});

const preferred = {
  seniority: decimal,
  preferenceMultiple: decimal,
  election: z.enum(["retain", "convert"]),
  conversionAllowed: z.boolean(),
  issuePrice: money.optional(),
};
const exit = z.strictObject({
  proceeds: money,
  payoutScale: z.number().int().min(0).max(MAX_SCALE),
  classes: z
    .array(
      z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("common"), classId: id }),
        z.strictObject({
          kind: z.literal("preferred"),
          classId: id,
          preferred: z.discriminatedUnion("participation", [
            z.strictObject({ ...preferred, participation: z.literal("none") }),
            z.strictObject({
              ...preferred,
              participation: z.literal("participating"),
              participationCapMultiple: decimal.optional(),
            }),
          ]),
        }),
      ]),
    )
    .max(256),
});

const inputs = z.strictObject({
  baseline,
  currency,
  financing: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("priced"),
      pool: z.discriminatedUnion("kind", [fixedPool, targetPool]),
      round: cashWithParticipation,
    }),
    z.strictObject({
      kind: z.literal("safes"),
      pool: fixedPool.extend({ timing: z.literal("pre-money") }),
      round: cashWithParticipation,
      includeSafeConversions: z.boolean(),
      instruments: z.array(safe).min(1).max(64),
      rounding: z.enum(["floor", "exact"]),
      tieBreak: z.enum(["cap", "financing"]),
    }),
    z.strictObject({
      kind: z.literal("notes"),
      pool: fixedPool,
      round: z.strictObject(cash),
      pricingBasis: z.literal("independent-of-notes"),
      conversionDate: date,
      notes: z.array(note).min(1).max(64),
    }),
  ]),
  exit: exit.optional(),
});

const envelope = z.strictObject({
  version: z.literal(1),
  engine_version: z.literal(SCENARIO_ENGINE_VERSION),
  inputs,
});

export type SimulationInputs = z.infer<typeof inputs>;
export type SimulationEnvelope = z.infer<typeof envelope>;

export function parseSimulationEnvelope(input: unknown) {
  if (!inspectOcfJson(input)) {
    const parsed = envelope.safeParse(input);
    if (parsed.success) return { ok: true, value: parsed.data } as const;
  }
  return {
    ok: false,
    code: "invalid_scenario_input",
    message:
      "Expected a complete versioned scenario with supported JSON terms.",
  } as const;
}
