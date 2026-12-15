import { expect, it } from "vitest";
import seriesA from "../test/golden/safe-published-series-a.json";
import seriesSeed from "../test/golden/safe-published-series-seed.json";
import {
  SCENARIO_ENGINE_VERSION,
  type SimulationEnvelope,
} from "./scenario-input.ts";
import { simulateScenario, type SimulationResult } from "./simulation.ts";

function published({ inputs }: typeof seriesA): SimulationEnvelope {
  const { capitalization: cap, financing, currency } = inputs;
  return {
    version: 1,
    engine_version: SCENARIO_ENGINE_VERSION,
    inputs: {
      currency,
      baseline: {
        kind: "hypothetical",
        basisClassId: "common",
        fullyDilutedShares: "10000000",
        holders: [
          { id: "founders", shares: cap.commonShares },
          { id: "granted-options", shares: cap.grantedOptions },
          { id: "promised-options", shares: cap.promisedOptions },
        ],
        classes: [
          { id: "common", shares: cap.commonShares },
          { id: "option-plan", shares: "750000" },
        ],
        availablePool: {
          holderId: "available-options",
          classId: "option-plan",
          shares: cap.availableOptions,
        },
        grantedShares: cap.grantedOptions,
        outstanding: [
          {
            classId: "common",
            shares: cap.commonShares,
            reportingShares: cap.commonShares,
          },
        ],
      },
      financing: {
        kind: "safes",
        includeSafeConversions: true,
        pool: {
          kind: "fixed",
          timing: "pre-money",
          increaseShares: financing.poolIncreaseShares,
        },
        round: {
          valuation: {
            basis: "pre-money",
            amount: financing.preMoneyValuationUsd,
          },
          baseCash: financing.newCashTargetUsd,
          checks: [{ holderId: "lead", cash: financing.leadCashTargetUsd }],
          participation: {
            mode: "included",
            holderIds: [financing.proRataParticipant],
          },
          remainderHolderId: "other-new",
          classId: "round-preferred",
        },
        rounding: "floor",
        tieBreak: "cap",
        instruments: Object.entries(inputs.safes).map(([id, safe]) => ({
          currency,
          holderId: id,
          capClassId: id + "-preferred",
          safe: {
            id,
            purchaseAmount: safe.purchaseUsd,
            terms: {
              cap: {
                basis: "post-money",
                valuation: safe.postMoneyCapUsd,
                poolIncreaseIncludedShares: "0",
              },
              discountRate: null,
            },
            mfn: null,
          },
        })),
      },
    },
  };
}

function verifySnapshot(
  actual: SimulationResult["ownership"]["before"],
  expected: typeof seriesA.expected.ownership.before,
) {
  const holders = new Map(actual.holders.map((row) => [row.id, row.shares]));
  holders.set(actual.availablePool.holderId, actual.availablePool.shares);
  const classes = new Map(actual.classes.map((row) => [row.id, row.shares]));
  for (const [axis, values] of [
    [holders, expected.byParticipant],
    [classes, expected.byClass],
  ] as const) {
    for (const [id, fraction] of Object.entries(values)) {
      expect((axis.get(id) ?? "0") + "/" + actual.fullyDilutedShares).toBe(
        fraction,
      );
    }
    const sum = [...axis.values()].reduce(
      (total, value) => total + BigInt(value),
      0n,
    );
    expect(sum).toBe(BigInt(actual.fullyDilutedShares));
  }
}

it.each([seriesA, seriesSeed])("reproduces published $id", (fixture) => {
  const request = published(fixture);
  const original = JSON.stringify(request);
  const outcome = simulateScenario(request);
  if (!outcome.ok || outcome.value.financing.kind !== "safes") {
    throw new Error("Expected a published SAFE result");
  }
  const result = outcome.value;
  const { round, conversion } = outcome.value.financing;
  const { expected } = fixture;
  expect(conversion.fractionalConversionCapitalizationShares).toBe(
    expected.fractionalConversionCapitalizationShares,
  );
  expect(conversion.conversions).toHaveLength(2);
  for (const [id, row] of Object.entries(expected.safes)) {
    const actual = conversion.conversions.find((entry) => entry.id === id);
    expect(actual).toMatchObject({
      reason: row.conversionBasis,
      classId: row.stockClass,
      wholeShares: row.wholeShares,
      price:
        row.conversionBasis === "cap"
          ? row.capPriceUsd
          : expected.financing.roundPriceUsd,
      capPrice: row.capPriceUsd,
      unissuedFractionalShares: row.unissuedFractionalShares,
    });
  }

  expect(round).toMatchObject({
    price: expected.financing.roundPriceUsd,
    classDelta: { shares: expected.financing.wholeNewShares },
    unissuedFractionalBaseShares: expected.financing.unissuedFractionalShares,
    unspentCash: expected.financing.unacceptedCashUsd,
    holderDeltas: [
      { holderId: "lead", shares: expected.financing.leadShares },
      { holderId: "other-new", shares: expected.financing.otherNewShares },
      { holderId: "safe-b", shares: expected.financing.proRataShares },
    ],
  });
  const [converted, pooled, financed] = result.stages;
  expect([converted.kind, pooled.kind, financed.kind]).toEqual([
    "conversion",
    "pool",
    "cash",
  ]);
  verifySnapshot(result.ownership.before, expected.ownership.before);
  verifySnapshot(converted.ownership.after, expected.ownership.afterConversion);
  expect(pooled.ownership.before).toEqual(converted.ownership.after);
  expect(pooled.ownership.after.fullyDilutedShares).toBe(
    result.assumptions.pricingShares,
  );
  expect(financed.ownership.before).toEqual(pooled.ownership.after);
  verifySnapshot(financed.ownership.after, expected.ownership.afterFinancing);
  expect(result.ownership.after).toEqual(financed.ownership.after);
  expect(result.outstanding.map(({ classId }) => classId)).not.toContain(
    "option-plan",
  );
  const founder = result.ownership.holders.find(({ id }) => id === "founders");
  expect(founder?.before.display.percentage).toBe("92.5000%");
  expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  expect(Object.isFrozen(result.ownership.after.holders[0])).toBe(true);
  expect(JSON.stringify(request)).toBe(original);
  const { financing, baseline } = request.inputs;
  if (financing.kind !== "safes" || baseline.kind !== "hypothetical") {
    throw new Error("Expected a hypothetical SAFE scenario");
  }
  financing.instruments.reverse();
  baseline.holders.reverse();
  expect(simulateScenario(request)).toEqual(outcome);
});

it("uses exact Series A financing prices at exit", () => {
  const request = published(seriesA);
  const preferred = {
    seniority: "1",
    preferenceMultiple: "1",
    election: "retain",
    participation: "none",
    conversionAllowed: true,
  } as const;
  request.inputs.exit = {
    proceeds: { currency: "USD", amount: "10000000" },
    payoutScale: 2,
    classes: [
      { classId: "common", kind: "common" },
      ...["round-preferred", "safe-b-preferred", "safe-a-preferred"].map(
        (classId) => ({ classId, kind: "preferred" as const, preferred }),
      ),
    ],
  };
  const outcome = simulateScenario(request);
  if (!outcome.ok || !outcome.value.waterfall) {
    throw new Error("Expected a Series A exit");
  }
  // Cash paid falls short of $5M by 1,000,000/2,691,941. The SAFE
  // claims also exclude the cost of their unissued quarter and half shares.
  const payouts = outcome.value.waterfall.allocations.map(
    ({ classId, payoutDisplay }) => ({ classId, payoutDisplay }),
  );
  expect(payouts).toEqual([
    { classId: "common", payoutDisplay: "4000000.79" },
    { classId: "round-preferred", payoutDisplay: "4999999.62" },
    { classId: "safe-a-preferred", payoutDisplay: "199999.91" },
    { classId: "safe-b-preferred", payoutDisplay: "799999.65" },
  ]);
  expect(outcome.value.waterfall.unspentProceeds).toBe("3/100");
});

it("reprices the allocations for a larger published Series A cash target", () => {
  const request = published(seriesA);
  const { financing } = request.inputs;
  if (financing.kind !== "safes") throw new Error("Expected SAFE terms");
  financing.round.baseCash = "5500000";
  const result = simulateScenario(request);
  if (!result.ok || result.value.financing.kind !== "safes")
    throw new Error("Expected a Series A financing");
  expect(result.value.financing.round).toMatchObject({
    price: seriesA.expected.financing.roundPriceUsd,
    classDelta: { shares: "4935225" },
    unissuedFractionalBaseShares: "1/6",
    unspentCash: "500000/2691941",
    holderDeltas: [
      { holderId: "lead", shares: seriesA.expected.financing.leadShares },
      { holderId: "other-new", shares: "852449" },
      { holderId: "safe-b", shares: "493522" },
    ],
  });
  expect(result.value.ownership.after.fullyDilutedShares).toBe("18394930");
  financing.instruments.reverse();
  expect(simulateScenario(request)).toEqual(result);
});
