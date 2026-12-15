import { describe, expect, it } from "vitest";

import seriesA from "../test/golden/safe-published-series-a.json";
import seriesSeed from "../test/golden/safe-published-series-seed.json";
import { ExactValue } from "./exact-value.ts";
import {
  simulateSafeOwnership,
  type SafeOwnershipInput,
} from "./safe-ownership.ts";
import type { ScenarioOwnershipBalances } from "./scenario-ownership.ts";

function expectRatio(actual: ExactValue | null, expected: string) {
  const [numerator, denominator = "1"] = expected.split("/");
  expect(actual).not.toBeNull();
  expect(actual!.numerator * BigInt(denominator)).toBe(
    BigInt(numerator) * actual!.denominator,
  );
}

function deepFreeze<T>(input: T): T {
  if (input !== null && typeof input === "object") {
    for (const value of Object.values(input)) deepFreeze(value);
    Object.freeze(input);
  }
  return input;
}

function exactValues(value: unknown): unknown {
  if (value instanceof ExactValue) return [value.numerator, value.denominator];
  if (Array.isArray(value)) return value.map(exactValues);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, exactValues(child)]),
    );
  }
  return value;
}

function expectBalances(
  balance: ScenarioOwnershipBalances,
  expected: typeof seriesA.expected.ownership.before,
  poolIncrease = 0n,
) {
  function expectAxis(
    rows: ScenarioOwnershipBalances["holders"],
    ownership: Record<string, string>,
  ) {
    const actual = new Map(rows.map(({ id, shares }) => [id, shares]));
    for (const [id, fraction] of Object.entries(ownership)) {
      const [shares, total] = fraction.split("/").map(BigInt);
      const increase =
        id === balance.availablePool.holderId ||
        id === balance.availablePool.classId
          ? poolIncrease
          : 0n;
      expect(actual.get(id) ?? 0n).toBe(shares + increase);
      expect(balance.fullyDilutedShares).toBe(total + poolIncrease);
      actual.delete(id);
    }
    expect(actual.size).toBe(0);
  }
  expectAxis(
    [
      ...balance.holders,
      {
        id: balance.availablePool.holderId,
        shares: balance.availablePool.shares,
      },
    ],
    expected.byParticipant,
  );
  expectAxis(balance.classes, expected.byClass);
}

describe.each([seriesA, seriesSeed])("$id", ({ inputs, expected }) => {
  it("reproduces published ownership and financing values", () => {
    const { capitalization, financing, safes } = inputs;
    const available = BigInt(capitalization.availableOptions);
    const granted = BigInt(capitalization.grantedOptions);
    const promised = BigInt(capitalization.promisedOptions);
    const common = BigInt(capitalization.commonShares);
    const input: SafeOwnershipInput = deepFreeze({
      currency: inputs.currency,
      opening: {
        fullyDilutedShares: 10_000_000n,
        holders: [
          { id: "founders", shares: common },
          { id: "granted-options", shares: granted },
          { id: "promised-options", shares: promised },
        ],
        classes: [
          { id: "common", shares: common },
          { id: "option-plan", shares: available + granted + promised },
        ],
        availablePool: {
          holderId: "available-options",
          classId: "option-plan",
          shares: available,
        },
      },
      round: {
        valuation: {
          basis: "pre-money",
          amount: financing.preMoneyValuationUsd,
        },
        poolIncreaseShares: BigInt(financing.poolIncreaseShares),
        includeSafeConversions: true,
      },
      instruments: Object.entries(safes).map(([id, safe]) => ({
        holderId: id,
        capClassId: id + "-preferred",
        safe: {
          id,
          purchaseAmount: safe.purchaseUsd,
          terms: {
            cap: {
              valuation: safe.postMoneyCapUsd,
              basis: "post-money",
              poolIncreaseIncludedShares: "0",
            },
            discountRate: null,
          },
          mfn: null,
        },
      })),
      rounding: "floor",
      tieBreak: "cap",
      financing: {
        classId: "round-preferred",
        baseCash: financing.newCashTargetUsd,
        checks: [{ holderId: "lead", cash: financing.leadCashTargetUsd }],
        participation: {
          mode: "included",
          holderIds: [financing.proRataParticipant],
        },
        remainderHolderId: "other-new",
      },
    });

    const scenario = simulateSafeOwnership(input);
    const { currency, stages, ownership } = scenario;
    const result = scenario.financing;
    expect(currency).toBe(inputs.currency);
    expectBalances(stages.conversion.before, expected.ownership.before);
    expectBalances(stages.conversion.after, expected.ownership.afterConversion);
    expectBalances(
      stages.pool.after,
      expected.ownership.afterConversion,
      input.round.poolIncreaseShares,
    );
    expectBalances(stages.cash.after, expected.ownership.afterFinancing);
    expect(stages.pool.before).toEqual(stages.conversion.after);
    expect(stages.cash.before).toEqual(stages.pool.after);
    expect(ownership.after).toEqual(stages.cash.after);
    expect(Object.isFrozen(stages.cash.after)).toBe(true);
    expect(Object.isFrozen(stages.cash.after.holders)).toBe(true);
    expect(stages.pool.after.fullyDilutedShares).toBe(
      result.roundCapitalizationShares,
    );

    expectRatio(result.roundPrice, expected.financing.roundPriceUsd);
    expectRatio(result.financing.price, expected.financing.roundPriceUsd);
    expectRatio(
      result.fractionalConversionCapitalizationShares,
      expected.fractionalConversionCapitalizationShares,
    );
    expect(result.conversions).toHaveLength(Object.keys(safes).length);
    for (const conversion of result.conversions) {
      const fixture = expected.safes[conversion.id as keyof typeof safes];
      expect(conversion.reason).toBe(fixture.conversionBasis);
      expect(conversion.classId).toBe(fixture.stockClass);
      expect(conversion.wholeShares).toBe(BigInt(fixture.wholeShares));
      expectRatio(conversion.capPrice, fixture.capPriceUsd);
      expectRatio(
        conversion.price,
        conversion.reason === "cap"
          ? fixture.capPriceUsd
          : expected.financing.roundPriceUsd,
      );
      expectRatio(
        conversion.unissuedFractionalShares,
        fixture.unissuedFractionalShares,
      );
    }

    const cash = result.financing;
    const expectedCash = expected.financing;
    expect(cash.classDelta.shares).toBe(BigInt(expectedCash.wholeNewShares));
    expect(cash.base.unallocatedShares).toBe(0n);
    expectRatio(cash.unspentCash, expectedCash.unacceptedCashUsd);
    expectRatio(
      cash.unissuedFractionalBaseShares,
      expectedCash.unissuedFractionalShares,
    );
    const allocations = cash.holderDeltas.map(({ holderId, shares }) => [
      holderId,
      shares,
    ]);
    expect(allocations).toEqual([
      ["lead", BigInt(expectedCash.leadShares)],
      ["other-new", BigInt(expectedCash.otherNewShares)],
      [financing.proRataParticipant, BigInt(expectedCash.proRataShares)],
    ]);
    const participant = cash.holderDeltas.find(
      ({ holderId }) => holderId === financing.proRataParticipant,
    )!;
    const balances: Record<string, string> =
      expected.ownership.afterConversion.byParticipant;
    expectRatio(participant.ownershipFraction!, balances[participant.holderId]);

    const baseCash = BigInt(financing.newCashTargetUsd);
    const postMoney = BigInt(financing.preMoneyValuationUsd) + baseCash;
    const reordered = deepFreeze({
      ...input,
      opening: {
        ...input.opening,
        holders: [...input.opening.holders].reverse(),
        classes: [...input.opening.classes].reverse(),
      },
      instruments: [...input.instruments].reverse(),
      round: {
        ...input.round,
        valuation: {
          basis: "post-money" as const,
          amount: postMoney.toString(),
        },
      },
    });
    expect(exactValues(simulateSafeOwnership(reordered))).toEqual(
      exactValues({ currency, financing: result, stages, ownership }),
    );
  });
});

const synthetic: SafeOwnershipInput = deepFreeze({
  currency: "USD",
  opening: {
    fullyDilutedShares: 100n,
    holders: [
      { id: "founder", shares: 90n },
      { id: "investor", shares: 10n, label: "Investor" },
    ],
    classes: [{ id: "common", shares: 100n }],
    availablePool: { holderId: "pool", classId: "option", shares: 0n },
  },
  round: {
    valuation: { basis: "post-money", amount: "253.125" },
    includeSafeConversions: false,
    poolIncreaseShares: 20n,
  },
  instruments: [
    {
      holderId: "investor",
      discountClassId: "preferred",
      safe: {
        id: "first",
        purchaseAmount: "6",
        terms: { cap: null, discountRate: null },
        mfn: { decision: "adopt", terms: { cap: null, discountRate: "0.5" } },
      },
    },
    {
      holderId: "investor",
      safe: {
        id: "second",
        purchaseAmount: "8",
        terms: { cap: null, discountRate: null },
        mfn: { decision: "decline" },
      },
    },
    {
      holderId: "small-safe",
      safe: {
        id: "third",
        purchaseAmount: "0.5",
        terms: { cap: null, discountRate: null },
        mfn: null,
      },
    },
  ],
  rounding: "floor",
  tieBreak: "financing",
  financing: {
    classId: "preferred",
    baseCash: "13.125",
    checks: [
      { holderId: "buyer", cash: "5" },
      { holderId: "small-buyer", cash: "0.5" },
    ],
    participation: { mode: "included", holderIds: ["investor"] },
  },
});

it("derives participation from opening and conversion shares", () => {
  const { financing, stages, ownership } = simulateSafeOwnership(synthetic);
  expectRatio(financing.financing.preMoney, "240");
  expectRatio(financing.roundPrice, "2");
  expect(financing.roundCapitalizationShares).toBe(120n);
  expect(stages.conversion.after.fullyDilutedShares).toBe(110n);
  expect(stages.pool.after.fullyDilutedShares).toBe(130n);
  expect(stages.cash.after.fullyDilutedShares).toBe(133n);
  const grants = financing.conversions.map(({ mfnElection, wholeShares }) => [
    mfnElection,
    wholeShares,
  ]);
  expect(grants).toEqual([
    ["adopt", 6n],
    ["decline", 4n],
    [null, 0n],
  ]);
  expectRatio(financing.conversions[2].unissuedFractionalShares, "1/4");
  const preferred = stages.conversion.classes.find(
    ({ id }) => id === "preferred",
  );
  expect(preferred?.shareChange).toBe(10n);
  expect(stages.pool.availablePool.shareChange).toBe(20n);
  expect(stages.cash.availablePool.shareChange).toBe(0n);
  const carried = stages.cash.holders.find(({ id }) => id === "investor")!;
  expect(carried.before.shares).toBe(20n);
  expect(carried.after.shares).toBe(21n);
  expect(carried.after.label).toBe("Investor");
  const cash = financing.financing;
  const allocation = cash.holderDeltas.find(
    ({ holderId }) => holderId === "investor",
  )!;
  expectRatio(allocation.ownershipFraction!, "2/11");
  expect(cash.base.unallocatedShares).toBe(3n);
  expectRatio(cash.unissuedFractionalBaseShares, "9/16");
  expectRatio(cash.unspentCash, "57/8");
  const closingHolders = ownership.after.holders;
  expect(closingHolders).toContainEqual({ id: "small-safe", shares: 0n });
  expect(closingHolders).toContainEqual({ id: "small-buyer", shares: 0n });
  const reordered = simulateSafeOwnership({
    ...synthetic,
    financing: {
      ...synthetic.financing,
      checks: [...synthetic.financing.checks].reverse(),
    },
  });
  expect(exactValues(reordered)).toEqual(
    exactValues(simulateSafeOwnership(synthetic)),
  );
});

it("supports zero pool growth and extra participation", () => {
  const result = simulateSafeOwnership({
    ...synthetic,
    instruments: [],
    round: {
      valuation: { basis: "post-money", amount: "360.125" },
      includeSafeConversions: true,
      poolIncreaseShares: 0n,
    },
    financing: {
      classId: "preferred",
      baseCash: "120.125",
      checks: [{ holderId: "buyer", cash: "120" }],
      participation: { mode: "extra", holderIds: ["investor"] },
    },
  });
  const { stages, ownership, financing } = result;
  expectRatio(financing.roundPrice, "12/5");
  expectRatio(financing.financing.basePostMoney, "2881/8");
  expect(financing.financing.base.shares).toBe(50n);
  expect(financing.financing.extra.shares).toBe(5n);
  expectRatio(financing.financing.unissuedFractionalExtraShares, "5/9");
  expect(stages.conversion.after.fullyDilutedShares).toBe(100n);
  expect(stages.pool.after.fullyDilutedShares).toBe(100n);
  expect(stages.cash.after.fullyDilutedShares).toBe(155n);
  expect(stages.pool.availablePool.shareChange).toBe(0n);
  expect(ownership.after).toEqual(stages.cash.after);
});

it("rejects inconsistent balances, valuation, quantities and terms", () => {
  expect(() =>
    simulateSafeOwnership({
      ...synthetic,
      opening: { ...synthetic.opening, fullyDilutedShares: 101n },
    }),
  ).toThrow(/axes/);
  expect(() =>
    simulateSafeOwnership({
      ...synthetic,
      round: {
        ...synthetic.round,
        valuation: { basis: "post-money", amount: "13.125" },
      },
    }),
  ).toThrow(/Post-money valuation/);
  expect(() =>
    simulateSafeOwnership({
      ...synthetic,
      round: { ...synthetic.round, poolIncreaseShares: -1n },
    }),
  ).toThrow(/nonnegative whole shares/);
  expect(() =>
    simulateSafeOwnership({ ...synthetic, currency: "USD/EUR" }),
  ).toThrow(/one confirmed/);
  const unsupported = { ...synthetic, existingFullyDilutedShares: "100" };
  expect(() => simulateSafeOwnership(unsupported)).toThrow(/unsupported/);
  const badParticipation = {
    mode: "included" as const,
    holderIds: ["investor"],
    existingOwnershipShares: 50n,
  };
  expect(() =>
    simulateSafeOwnership({
      ...synthetic,
      financing: { ...synthetic.financing, participation: badParticipation },
    }),
  ).toThrow(/unsupported/);
  for (const holderIds of [["absent"], ["investor", "investor"]]) {
    expect(() =>
      simulateSafeOwnership({
        ...synthetic,
        financing: {
          ...synthetic.financing,
          participation: { mode: "included", holderIds },
        },
      }),
    ).toThrow();
  }
  const holderIds = ["investor"];
  let accessed = false;
  Object.defineProperty(holderIds, "0", {
    get() {
      accessed = true;
      return "investor";
    },
  });
  expect(() =>
    simulateSafeOwnership({
      ...synthetic,
      financing: {
        ...synthetic.financing,
        participation: { mode: "included", holderIds },
      },
    }),
  ).toThrow(/unsupported/);
  expect(accessed).toBe(false);
});

it("rejects pool identities in conversion and cash destinations", () => {
  const [{ safe }] = synthetic.instruments;
  for (const instrument of [
    { safe, holderId: "pool", discountClassId: "preferred" },
    { safe, holderId: "investor", discountClassId: "option" },
  ]) {
    expect(() =>
      simulateSafeOwnership({
        ...synthetic,
        instruments: [instrument],
      }),
    ).toThrow(/pool identities/);
  }
  for (const financing of [
    { ...synthetic.financing, classId: "option" },
    { ...synthetic.financing, remainderHolderId: "pool" },
    { ...synthetic.financing, checks: [{ holderId: "pool", cash: "0.5" }] },
  ]) {
    const terms = { ...synthetic, financing };
    expect(() => simulateSafeOwnership(terms)).toThrow(/pool identities/);
  }
});
