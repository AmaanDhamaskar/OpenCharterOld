import { describe, expect, it } from "vitest";

import seriesA from "../test/golden/safe-published-series-a.json";
import seriesSeed from "../test/golden/safe-published-series-seed.json";
import { ExactValue } from "./exact-value.ts";
import { financeWithSafes, type SafeFinancingInput } from "./safe-financing.ts";

const integer = ExactValue.fromInteger;
const decimal = ExactValue.fromDecimal;

function exact(actual: ExactValue, expected: string) {
  const [numerator, denominator = "1"] = expected.split("/");
  expect(
    actual.compare(
      ExactValue.fromRatio(BigInt(numerator), BigInt(denominator)),
    ),
  ).toBe(0);
}

function deepFreeze<T>(input: T): T {
  if (input !== null && typeof input === "object") {
    for (const value of Object.values(input)) deepFreeze(value);
    Object.freeze(input);
  }
  return input;
}

function ratios(value: unknown): unknown {
  if (value instanceof ExactValue) return [value.numerator, value.denominator];
  if (Array.isArray(value)) return value.map(ratios);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, ratios(child)]),
    );
  }
  return value;
}

function total(counts: Record<string, bigint>) {
  return Object.values(counts).reduce((sum, value) => sum + value, 0n);
}

function add(counts: Record<string, bigint>, id: string, shares: bigint) {
  counts[id] = (counts[id] ?? 0n) + shares;
}

function ownership(counts: Record<string, bigint>, denominator: bigint) {
  expect(total(counts)).toBe(denominator);
  return Object.fromEntries(
    Object.entries(counts).map(([id, shares]) => [
      id,
      `${shares}/${denominator}`,
    ]),
  );
}

describe.each([seriesA, seriesSeed])("$id", ({ inputs, expected }) => {
  const { capitalization, financing, safes } = inputs;
  const opening = {
    founders: BigInt(capitalization.commonShares),
    "safe-a": 0n,
    "safe-b": 0n,
    lead: 0n,
    "other-new": 0n,
    "granted-options": BigInt(capitalization.grantedOptions),
    "promised-options": BigInt(capitalization.promisedOptions),
    "available-options": BigInt(capitalization.availableOptions),
  };
  const openingShares = total(opening);
  const openingClasses = {
    common: opening.founders,
    "safe-a-preferred": 0n,
    "safe-b-preferred": 0n,
    "round-preferred": 0n,
    "option-plan": openingShares - opening.founders,
  };
  const terms: SafeFinancingInput = deepFreeze({
    existingFullyDilutedShares: openingShares.toString(),
    round: {
      preMoneyValuation: financing.preMoneyValuationUsd,
      poolIncreaseShares: financing.poolIncreaseShares,
      includeSafeConversions: true,
    },
    instruments: Object.entries(safes).map(([id, safe]) => ({
      holderId: id,
      capClassId: `${id}-preferred`,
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
    poolDestination: { holderId: "available-options", classId: "option-plan" },
    financing: {
      classId: "round-preferred",
      baseCash: financing.newCashTargetUsd,
      checks: [{ holderId: "lead", cash: financing.leadCashTargetUsd }],
      participation: {
        mode: "included",
        holders: [
          {
            holderId: financing.proRataParticipant,
            existingOwnershipShares: 0n,
          },
        ],
      },
      remainderHolderId: "other-new",
    },
  });

  it("matches independent exact conversion, cash allocation and ownership results", () => {
    const result = financeWithSafes(terms);
    const cash = result.financing;
    exact(result.roundPrice, expected.financing.roundPriceUsd);
    exact(cash.price, expected.financing.roundPriceUsd);
    exact(
      result.fractionalConversionCapitalizationShares,
      expected.fractionalConversionCapitalizationShares,
    );

    const converted = { ...opening };
    const convertedClasses = { ...openingClasses };
    expect(result.conversions.map(({ id }) => id)).toEqual(
      Object.keys(expected.safes),
    );
    for (const conversion of result.conversions) {
      const fixture =
        expected.safes[conversion.id as keyof typeof expected.safes];
      expect(conversion.reason).toBe(fixture.conversionBasis);
      expect(conversion.classId).toBe(fixture.stockClass);
      expect(conversion.mfnElection).toBeNull();
      expect(conversion.wholeShares).toBe(BigInt(fixture.wholeShares));
      exact(conversion.capPrice!, fixture.capPriceUsd);
      exact(
        conversion.price,
        fixture.conversionBasis === "cap"
          ? fixture.capPriceUsd
          : expected.financing.roundPriceUsd,
      );
      exact(
        conversion.unissuedFractionalShares,
        fixture.unissuedFractionalShares,
      );
      add(converted, conversion.holderId, conversion.wholeShares);
      add(convertedClasses, conversion.classId, conversion.wholeShares);
    }
    const pool = BigInt(financing.poolIncreaseShares);
    expect(result.roundCapitalizationShares).toBe(total(converted) + pool);
    expect(result.poolIncrease).toEqual({
      holderId: "available-options",
      classId: "option-plan",
      shares: pool,
    });

    expect(cash.classDelta).toEqual({
      classId: "round-preferred",
      shares: BigInt(expected.financing.wholeNewShares),
    });
    expect(cash.base.shareTarget).toBe(cash.classDelta.shares);
    expect(cash.base.unallocatedShares).toBe(0n);
    expect(cash.extra.shares).toBe(0n);
    exact(
      cash.unissuedFractionalBaseShares,
      expected.financing.unissuedFractionalShares,
    );
    exact(cash.unissuedFractionalExtraShares, "0");
    exact(cash.unspentCash, expected.financing.unacceptedCashUsd);
    exact(cash.base.unspentCash, expected.financing.unacceptedCashUsd);
    const { leadShares, proRataShares, otherNewShares } = expected.financing;
    expect(
      cash.holderDeltas.map(({ holderId, source, shares }) => ({
        holderId,
        source,
        shares,
      })),
    ).toEqual([
      { holderId: "lead", source: "check", shares: BigInt(leadShares) },
      {
        holderId: "other-new",
        source: "remainder",
        shares: BigInt(otherNewShares),
      },
      { holderId: "safe-b", source: "included", shares: BigInt(proRataShares) },
    ]);
    const [lead, other, proRata] = cash.holderDeltas;
    const proRataFraction = ExactValue.fromRatio(
      converted["safe-b"],
      result.conversionCapitalizationShares,
    );
    exact(
      proRata.ownershipFraction!,
      expected.ownership.afterConversion.byParticipant["safe-b"],
    );
    expect(
      lead.targetShares.compare(
        decimal(financing.leadCashTargetUsd).divide(cash.price),
      ),
    ).toBe(0);
    expect(
      proRata.targetShares.compare(
        integer(cash.base.shareTarget).multiply(proRataFraction),
      ),
    ).toBe(0);
    expect(other.targetShares.compare(integer(BigInt(otherNewShares)))).toBe(0);
    for (const allocation of cash.holderDeltas) {
      expect(
        allocation.cashPaid.compare(
          cash.price.multiply(integer(allocation.shares)),
        ),
      ).toBe(0);
      expect(
        allocation.cashPaid
          .add(allocation.unspentCash)
          .compare(allocation.targetShares.multiply(cash.price)),
      ).toBe(0);
    }
    const paid = cash.holderDeltas.reduce(
      (sum, allocation) => sum.add(allocation.cashPaid),
      integer(0n),
    );
    expect(cash.cashPaid.compare(paid)).toBe(0);
    expect(
      paid.add(cash.unspentCash).compare(decimal(financing.newCashTargetUsd)),
    ).toBe(0);

    const closed = { ...opening };
    const closedClasses = { ...openingClasses };
    for (const { holderId, shares } of result.holderDeltas)
      add(closed, holderId, shares);
    for (const { classId, shares } of result.classDeltas)
      add(closedClasses, classId, shares);
    expect(ownership(opening, openingShares)).toEqual(
      expected.ownership.before.byParticipant,
    );
    expect(ownership(openingClasses, openingShares)).toEqual(
      expected.ownership.before.byClass,
    );
    expect(ownership(converted, result.conversionCapitalizationShares)).toEqual(
      expected.ownership.afterConversion.byParticipant,
    );
    expect(
      ownership(convertedClasses, result.conversionCapitalizationShares),
    ).toEqual(expected.ownership.afterConversion.byClass);
    expect(ownership(closed, result.closingFullyDilutedShares)).toEqual(
      expected.ownership.afterFinancing.byParticipant,
    );
    expect(ownership(closedClasses, result.closingFullyDilutedShares)).toEqual(
      expected.ownership.afterFinancing.byClass,
    );
  });

  it("produces identical exact results for immutable reordered terms", () => {
    const result = financeWithSafes(terms);
    const reordered = deepFreeze({
      ...terms,
      instruments: [...terms.instruments].reverse(),
    });
    expect(ratios(financeWithSafes(reordered))).toEqual(ratios(result));
    expect(terms.instruments.map(({ safe }) => safe.id)).toEqual([
      "safe-a",
      "safe-b",
    ]);
  });
});

const altered: SafeFinancingInput = {
  existingFullyDilutedShares: "100",
  round: {
    preMoneyValuation: "240",
    poolIncreaseShares: "20",
    includeSafeConversions: false,
  },
  rounding: "floor",
  tieBreak: "financing",
  instruments: [
    {
      holderId: "investor",
      discountClassId: "discount-class",
      safe: {
        id: "original",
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
        mfn: null,
      },
    },
  ],
  poolDestination: { holderId: "available", classId: "pool" },
  financing: {
    classId: "preferred",
    baseCash: "20",
    checks: [
      { holderId: "lead", cash: "8" },
      { holderId: "check", cash: "4" },
    ],
    participation: {
      mode: "extra",
      holders: [{ holderId: "investor", existingOwnershipShares: 1n }],
    },
    remainderHolderId: "other",
  },
};

it("prices an MFN discount and aggregates multiple SAFEs and existing ownership for extra participation", () => {
  const result = financeWithSafes(deepFreeze(altered));
  const cash = result.financing;
  expect(result.conversionCapitalizationShares).toBe(110n);
  expect(result.roundCapitalizationShares).toBe(120n);
  expect(result.closingFullyDilutedShares).toBe(141n);
  expect(
    result.conversions.map(({ classId, reason, wholeShares, mfnElection }) => ({
      classId,
      reason,
      wholeShares,
      mfnElection,
    })),
  ).toEqual([
    {
      classId: "discount-class",
      reason: "discount",
      wholeShares: 6n,
      mfnElection: "adopt",
    },
    {
      classId: "preferred",
      reason: "round",
      wholeShares: 4n,
      mfnElection: null,
    },
  ]);
  exact(result.conversions[0].price, "1");
  exact(result.conversions[1].price, "2");
  const investor = cash.holderDeltas.find(
    ({ holderId }) => holderId === "investor",
  )!;
  exact(investor.ownershipFraction!, "1/10");
  exact(investor.targetShares, "10/9");
  expect(investor.shares).toBe(1n);
  exact(cash.cashPaid, "22");
  exact(cash.unspentCash, "2/9");
  exact(cash.unissuedFractionalBaseShares, "0");
  exact(cash.unissuedFractionalExtraShares, "1/9");
  expect(result.holderDeltas).toEqual([
    { holderId: "available", shares: 20n },
    { holderId: "check", shares: 2n },
    { holderId: "investor", shares: 11n },
    { holderId: "lead", shares: 4n },
    { holderId: "other", shares: 4n },
  ]);
  expect(result.classDeltas).toEqual([
    { classId: "discount-class", shares: 6n },
    { classId: "pool", shares: 20n },
    { classId: "preferred", shares: 15n },
  ]);
  const reordered = {
    ...altered,
    financing: {
      ...altered.financing,
      checks: [...altered.financing.checks].reverse(),
    },
    instruments: [...altered.instruments].reverse(),
  };
  expect(ratios(financeWithSafes(reordered))).toEqual(ratios(result));
});

it("recomputes prices and participation from a changed fixed pool increase", () => {
  const result = financeWithSafes({
    ...altered,
    round: { ...altered.round, poolIncreaseShares: "60" },
  });
  expect(result.roundCapitalizationShares).toBe(160n);
  expect(result.conversionCapitalizationShares).toBe(113n);
  exact(result.roundPrice, "3/2");
  expect(result.conversions.map(({ wholeShares }) => wholeShares)).toEqual([
    8n,
    5n,
  ]);
  exact(result.conversions[1].unissuedFractionalShares, "1/3");
  const investor = result.financing.holderDeltas.find(
    ({ holderId }) => holderId === "investor",
  )!;
  exact(investor.ownershipFraction!, "14/113");
  exact(result.financing.unissuedFractionalBaseShares, "1/3");
  exact(result.financing.unissuedFractionalExtraShares, "83/99");
  exact(result.financing.unspentCash, "58/33");
});

it("allows a cash round with zero SAFEs and leaves unplaced whole shares available", () => {
  const result = financeWithSafes({
    ...altered,
    instruments: [],
    round: { ...altered.round, poolIncreaseShares: "0" },
    poolDestination: undefined,
    financing: {
      ...altered.financing,
      participation: undefined,
      remainderHolderId: undefined,
    },
  });
  expect(result.conversions).toEqual([]);
  expect(result.poolIncrease).toBeUndefined();
  expect(result.closingFullyDilutedShares).toBe(104n);
  expect(result.financing.base.unallocatedShares).toBe(4n);
  exact(result.financing.price, "12/5");
  exact(result.financing.unspentCash, "52/5");
  exact(result.financing.unissuedFractionalBaseShares, "1/3");
});

it("rejects existing participation that exceeds the pre-conversion total", () => {
  expect(() =>
    financeWithSafes({
      ...altered,
      financing: {
        ...altered.financing,
        participation: {
          mode: "extra",
          holders: [
            { holderId: "investor", existingOwnershipShares: 99n },
            { holderId: "existing", existingOwnershipShares: 2n },
          ],
        },
      },
    }),
  ).toThrow("existing holdings exceed existing capitalization");
});

it("rejects missing destinations, inconsistent cap terms and oversubscribed cash", () => {
  const [first, second] = altered.instruments;
  expect(() =>
    financeWithSafes({ ...altered, poolDestination: undefined }),
  ).toThrow("pool increase requires");
  expect(() =>
    financeWithSafes({
      ...altered,
      instruments: [{ ...first, discountClassId: undefined }, second],
    }),
  ).toThrow("conversion requires a class destination");
  expect(() =>
    financeWithSafes({
      ...altered,
      instruments: [
        first,
        {
          ...second,
          safe: {
            ...second.safe,
            terms: {
              cap: {
                valuation: "200",
                basis: "post-money",
                poolIncreaseIncludedShares: "21",
              },
              discountRate: null,
            },
          },
        },
      ],
    }),
  ).toThrow("cap pool inclusion exceeds");
  expect(() =>
    financeWithSafes({
      ...altered,
      financing: { ...altered.financing, baseCash: "10" },
    }),
  ).toThrow("checks exceed the base cash target");
});

it("rejects caller-supplied price bases and non-dense lists", () => {
  const financingWithOtherCap = { ...altered.financing, pricingShares: 999n };
  expect(() =>
    financeWithSafes({ ...altered, financing: financingWithOtherCap }),
  ).toThrow(TypeError);
  const roundWithSelectiveConverters = {
    ...altered.round,
    includedConverters: ["original"],
  };
  expect(() =>
    financeWithSafes({ ...altered, round: roundWithSelectiveConverters }),
  ).toThrow(TypeError);
  const malformed: SafeFinancingInput["instruments"][number][] = [];
  malformed.length = 1;
  Object.assign(malformed, { unrelated: altered.instruments[0] });
  expect(() =>
    financeWithSafes({ ...altered, instruments: malformed }),
  ).toThrow(TypeError);
});

it("captures own data terms without invoking accessors or re-reading live values", () => {
  let reads = 0;
  const changing = Object.defineProperty(
    { ...altered.round },
    "preMoneyValuation",
    {
      get() {
        reads += 1;
        return "240";
      },
    },
  );
  expect(() => financeWithSafes({ ...altered, round: changing })).toThrow(
    TypeError,
  );
  expect(reads).toBe(0);

  const snapshotted = new Proxy(altered.round, {
    getOwnPropertyDescriptor(target, key) {
      const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
      if (key === "preMoneyValuation") reads += 1;
      return descriptor;
    },
    get() {
      throw new Error("Unexpected property read");
    },
  });
  exact(financeWithSafes({ ...altered, round: snapshotted }).roundPrice, "2");
  expect(reads).toBe(1);
});
