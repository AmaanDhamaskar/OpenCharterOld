import { describe, expect, it } from "vitest";

import golden from "../test/golden/scenario-ownership.json";
import seriesA from "../test/golden/safe-published-series-a.json";
import seriesSeed from "../test/golden/safe-published-series-seed.json";
import type { ExactValue } from "./exact-value.ts";
import { financeWithSafes } from "./safe-financing.ts";
import {
  applyScenarioOwnershipStage,
  compareScenarioOwnership,
  type ScenarioOwnershipBalances,
  type ScenarioOwnershipStage,
} from "./scenario-ownership.ts";

type Ownership = ReturnType<typeof compareScenarioOwnership>;
type Difference = Ownership["holders"][number];

function expectRatio(value: ExactValue | null, ratio: string) {
  const [numerator, denominator = "1"] = ratio.split("/");
  expect(value).not.toBeNull();
  expect(value!.numerator * BigInt(denominator)).toBe(
    value!.denominator * BigInt(numerator),
  );
}

function aggregate<K extends "holderId" | "classId">(
  key: K,
  rows: readonly (Record<K, string> & { readonly shares: bigint })[],
) {
  const amounts = new Map<string, bigint>();
  for (const row of rows) {
    amounts.set(row[key], (amounts.get(row[key]) ?? 0n) + row.shares);
  }
  return [...amounts].map(([id, shares]) => ({
    ...({ [key]: id } as Record<K, string>),
    shares,
  }));
}

function runPublished(fixture: typeof seriesA) {
  const { capitalization, safes, financing } = fixture.inputs;
  const pool = {
    holderId: "available-options",
    classId: "option-plan",
    shares: BigInt(capitalization.availableOptions),
  };
  const common = BigInt(capitalization.commonShares);
  const granted = BigInt(capitalization.grantedOptions);
  const promised = BigInt(capitalization.promisedOptions);
  const opening = {
    fullyDilutedShares: 10_000_000n,
    holders: [
      { id: "founders", shares: common },
      { id: "granted-options", shares: granted },
      { id: "promised-options", shares: promised },
    ],
    classes: [
      { id: "common", shares: common },
      { id: pool.classId, shares: granted + promised + pool.shares },
    ],
    availablePool: pool,
  };
  const round = financeWithSafes({
    existingFullyDilutedShares: opening.fullyDilutedShares.toString(),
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
    poolDestination: { holderId: pool.holderId, classId: pool.classId },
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

  const grants = round.conversions.map((grant) => ({
    holderId: grant.holderId,
    classId: grant.classId,
    shares: grant.wholeShares,
  }));
  const conversion = applyScenarioOwnershipStage(opening, {
    holderDeltas: aggregate("holderId", grants),
    classDeltas: aggregate("classId", grants),
    closingFullyDilutedShares: round.conversionCapitalizationShares,
  });
  const increase = round.poolIncrease!;
  const topUp = applyScenarioOwnershipStage(conversion.after, {
    holderDeltas: [{ holderId: increase.holderId, shares: increase.shares }],
    classDeltas: [{ classId: increase.classId, shares: increase.shares }],
    closingFullyDilutedShares: round.roundCapitalizationShares,
    poolIncrease: increase,
  });
  const cash = applyScenarioOwnershipStage(topUp.after, {
    holderDeltas: aggregate("holderId", round.financing.holderDeltas),
    classDeltas: [round.financing.classDelta],
    closingFullyDilutedShares: round.closingFullyDilutedShares,
  });
  const combined = applyScenarioOwnershipStage(opening, round);
  return { round, conversion, topUp, cash, combined };
}

function expectDifferences(
  rows: Difference[],
  before: Record<string, string>,
  after: Record<string, string>,
) {
  const openingTotal = BigInt(Object.values(before)[0].split("/")[1]);
  const closingTotal = BigInt(Object.values(after)[0].split("/")[1]);
  const ids = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const id of ids) {
    const start = BigInt(before[id]?.split("/")[0] ?? "0");
    const end = BigInt(after[id]?.split("/")[0] ?? "0");
    const row = rows.find((candidate) => candidate.id === id);
    if (row === undefined) {
      expect(start).toBe(0n);
      expect(end).toBe(0n);
      continue;
    }
    expect(row.before.shares).toBe(start);
    expect(row.after.shares).toBe(end);
    expectRatio(row.before.percentage, `${100n * start}/${openingTotal}`);
    expectRatio(row.after.percentage, `${100n * end}/${closingTotal}`);
    expect(row.shareChange).toBe(end - start);
    const points = 100n * (end * openingTotal - start * closingTotal);
    const pointDenominator = openingTotal * closingTotal;
    expectRatio(row.percentagePointChange, `${points}/${pointDenominator}`);
  }
  expect(rows.every(({ id }) => id in before || id in after)).toBe(true);
}

function expectAxes(
  result: Ownership,
  before: typeof seriesA.expected.ownership.before,
  after: typeof seriesA.expected.ownership.before,
) {
  expectDifferences(
    [...result.holders, result.availablePool],
    before.byParticipant,
    after.byParticipant,
  );
  expectDifferences(result.classes, before.byClass, after.byClass);
}

describe.each([seriesA, seriesSeed])("$id", (fixture) => {
  it("reconciles conversion, pool expansion and cash issuance", () => {
    const { round, conversion, topUp, cash, combined } = runPublished(fixture);
    const { ownership, safes, financing } = fixture.expected;
    const { before, afterConversion, afterFinancing } = ownership;
    expectAxes(conversion, before, afterConversion);
    expectAxes(combined, before, afterFinancing);
    expect(cash.after).toEqual(combined.after);
    const increase = BigInt(fixture.inputs.financing.poolIncreaseShares);
    expect(topUp.availablePool.shareChange).toBe(increase);
    const options = topUp.classes.find(({ id }) => id === "option-plan");
    expect(options?.shareChange).toBe(increase);
    const holderChanges = topUp.holders.map(({ shareChange }) => shareChange);
    expect(holderChanges).toEqual([0n, 0n, 0n, 0n, 0n]);
    expect(cash.availablePool.shareChange).toBe(0n);
    const safeB = cash.holders.find(({ id }) => id === "safe-b");
    const cashResults = round.financing;
    expect(safeB?.shareChange).toBe(BigInt(financing.proRataShares));
    expect(cashResults.base.unallocatedShares).toBe(0n);
    expectRatio(
      cashResults.unissuedFractionalBaseShares,
      financing.unissuedFractionalShares,
    );
    expectRatio(cashResults.unspentCash, financing.unacceptedCashUsd);
    for (const entry of round.conversions) {
      const expected = safes[entry.id as keyof typeof safes];
      expectRatio(
        entry.unissuedFractionalShares,
        expected.unissuedFractionalShares,
      );
    }
  });
});

it("matches independent differences between published closings", () => {
  const left = runPublished(seriesA).combined.after;
  const right = runPublished(seriesSeed).combined.after;
  const result = compareScenarioOwnership(left, right);
  const expected = golden.publishedComparison;
  for (const [actual, fixtures] of [
    [result.holders, expected.holders],
    [result.classes, expected.classes],
    [[result.availablePool], [expected.availablePool]],
  ] as const) {
    for (const fixture of fixtures) {
      const row = actual.find(({ id }) => id === fixture.id)!;
      expect(row.shareChange).toBe(BigInt(fixture.shareChange));
      expectRatio(row.percentagePointChange, fixture.percentagePointChange);
    }
  }
  const absent = result.classes.find(({ id }) => id === "safe-b-preferred")!;
  expect(absent.before.present).toBe(true);
  expect(absent.after.present).toBe(false);
  expect(absent.after.display.percentage).toBe("0.0000%");
});

const empty: ScenarioOwnershipBalances = {
  fullyDilutedShares: 0n,
  holders: [],
  classes: [],
  availablePool: { holderId: "available", classId: "pool", shares: 0n },
};

function oneHolder(shares: bigint): ScenarioOwnershipBalances {
  return {
    ...empty,
    fullyDilutedShares: shares,
    holders: [{ id: "existing", shares }],
    classes: [{ id: "common", shares }],
  };
}

it("excludes unallocated shares, fractions and cash residuals", () => {
  const expected = golden.unallocatedRound;
  const round = financeWithSafes({
    existingFullyDilutedShares: expected.openingShares,
    round: {
      preMoneyValuation: expected.preMoneyValuation,
      poolIncreaseShares: "0",
      includeSafeConversions: true,
    },
    instruments: [],
    rounding: "floor",
    tieBreak: "cap",
    financing: {
      classId: "preferred",
      baseCash: expected.baseCash,
      checks: expected.checks,
    },
  });
  const opening = oneHolder(BigInt(expected.openingShares));
  const closing = applyScenarioOwnershipStage(opening, round);
  expect(closing.after.fullyDilutedShares).toBe(BigInt(expected.closingShares));
  const cash = round.financing;
  expect(cash.classDelta.shares).toBe(BigInt(expected.wholeSharesIssued));
  expect(cash.base.unallocatedShares).toBe(
    BigInt(expected.unallocatedWholeShares),
  );
  expectRatio(
    cash.unissuedFractionalBaseShares,
    expected.unissuedFractionalShares,
  );
  expectRatio(cash.unspentCash, expected.unspentCash);
  const existing = closing.holders.find(({ id }) => id === "existing")!;
  expectRatio(
    existing.percentagePointChange,
    expected.existingHolderPercentagePointChange,
  );
  expect(() =>
    applyScenarioOwnershipStage(opening, {
      ...round,
      closingFullyDilutedShares:
        round.closingFullyDilutedShares + cash.base.unallocatedShares,
    }),
  ).toThrow("fully diluted total");
});

it("distinguishes missing rows, zero shares and undefined ownership", () => {
  const zero = compareScenarioOwnership(empty, oneHolder(0n));
  expect(zero.holders[0].before.present).toBe(false);
  expect(zero.holders[0].after.present).toBe(true);
  expect(zero.holders[0].after.percentage).toBeNull();
  expect(zero.availablePool.before.display.percentage).toBeNull();
  const issued = compareScenarioOwnership(empty, oneHolder(1n));
  expect(issued.holders[0].before.display.percentage).toBeNull();
  expect(issued.holders[0].after.display.percentage).toBe("100.0000%");
  expect(issued.holders[0].percentagePointChange).toBeNull();
  expect(issued.availablePool.after.display.percentage).toBe("0.0000%");
  expect(issued.holders[0].display.shareChange).toBe("+1");
  const emptied = compareScenarioOwnership(oneHolder(1n), empty);
  expect(emptied.holders[0].after.present).toBe(false);
  expect(emptied.holders[0].display.shareChange).toBe("-1");
  expect(emptied.holders[0].display.percentagePointChange).toBeNull();
});

it("aligns stable IDs and formats ownership with half-even rounding", () => {
  const baseline = {
    ...oneHolder(32n),
    holders: [
      Object.freeze({ id: "z", label: "Same name", shares: 3n }),
      Object.freeze({ id: "a", label: "Same name", shares: 1n }),
      Object.freeze({ id: "m", shares: 28n }),
    ],
  };
  Object.freeze(baseline.holders);
  Object.freeze(baseline);
  const result = compareScenarioOwnership(baseline, oneHolder(32n), 2);
  const reordered = { ...baseline, holders: [...baseline.holders].reverse() };
  const compared = compareScenarioOwnership(reordered, oneHolder(32n), 2);
  expect(compared).toEqual(result);
  const ids = result.holders.map(({ id }) => id);
  expect(ids).toEqual(["a", "existing", "m", "z"]);
  const labels = result.holders.map(({ before }) => before.label);
  expect(labels).toEqual(["Same name", null, null, "Same name"]);
  const rows = result.holders;
  const percentages = rows.map((row) => row.before.display.percentage);
  expect(percentages).toEqual(["3.12%", "0.00%", "87.50%", "9.38%"]);
  const points = rows.map((row) => row.display.percentagePointChange);
  expect(points).toEqual(["-3.12 pp", "+100.00 pp", "-87.50 pp", "-9.38 pp"]);
  expect(baseline.holders.map(({ id }) => id)).toEqual(["z", "a", "m"]);
  expect(result.before.holders[0]).not.toBe(baseline.holders[1]);
  expect(Object.isFrozen(result.before.holders[0])).toBe(true);
});

it("preserves exact changes beyond display precision", () => {
  const large = 10n ** 127n;
  const base = {
    ...oneHolder(large),
    holders: [
      { id: "small", shares: 1n },
      { id: "large", shares: large - 1n },
    ],
  };
  const stage = {
    holderDeltas: [{ holderId: "large", shares: 1n }],
    classDeltas: [{ classId: "common", shares: 1n }],
    closingFullyDilutedShares: large + 1n,
  };
  const result = applyScenarioOwnershipStage(base, stage, 0);
  const small = result.holders.find(({ id }) => id === "small")!;
  expectRatio(small.percentagePointChange, `-100/${large * (large + 1n)}`);
  expect(small.display.percentagePointChange).toBe("0 pp");
  expect(result.after.fullyDilutedShares).toBe(large + 1n);
});

const unchanged: ScenarioOwnershipStage = {
  holderDeltas: [],
  classDeltas: [],
  closingFullyDilutedShares: 10n,
};

it("checks independently supplied opening and closing totals", () => {
  const base = oneHolder(10n);
  for (const invalid of [
    { ...base, fullyDilutedShares: 11n },
    { ...base, holders: [{ id: "existing", shares: 9n }] },
    { ...base, classes: [{ id: "common", shares: 9n }] },
  ]) {
    const apply = () => applyScenarioOwnershipStage(invalid, unchanged);
    expect(apply).toThrow("fully diluted total");
    const compare = () => compareScenarioOwnership(base, invalid);
    expect(compare).toThrow("fully diluted total");
  }
  for (const invalid of [
    { ...unchanged, closingFullyDilutedShares: 11n },
    { ...unchanged, holderDeltas: [{ holderId: "new", shares: 1n }] },
    { ...unchanged, classDeltas: [{ classId: "preferred", shares: 1n }] },
  ]) {
    const apply = () => applyScenarioOwnershipStage(base, invalid);
    expect(apply).toThrow("fully diluted total");
  }
});

it("reconciles pool increases within a class with other balances", () => {
  const base = {
    fullyDilutedShares: 10n,
    holders: [{ id: "holder", shares: 8n }],
    classes: [{ id: "pool", shares: 10n }],
    availablePool: { ...empty.availablePool, shares: 2n },
  };
  const stage = {
    holderDeltas: [
      { holderId: "available", shares: 2n },
      { holderId: "holder", shares: 1n },
    ],
    classDeltas: [{ classId: "pool", shares: 3n }],
    closingFullyDilutedShares: 13n,
    poolIncrease: { ...empty.availablePool, shares: 2n },
  };
  const result = applyScenarioOwnershipStage(base, stage);
  expect(result.availablePool.after.shares).toBe(4n);
  expect(result.classes[0].after.shares).toBe(13n);
  expect(result.holders[0].after.shares).toBe(9n);
  expect(result.after.holders).toHaveLength(1);
  for (const invalid of [
    { ...stage, poolIncrease: undefined },
    { ...stage, poolIncrease: { ...stage.poolIncrease, holderId: "holder" } },
    { ...stage, poolIncrease: { ...stage.poolIncrease, classId: "common" } },
    { ...stage, classDeltas: [{ classId: "common", shares: 3n }] },
  ]) {
    const apply = () => applyScenarioOwnershipStage(base, invalid);
    expect(apply).toThrow("pool increase");
  }
  expect(() =>
    compareScenarioOwnership(base, {
      ...base,
      holders: [{ id: "available", shares: 8n }],
    }),
  ).toThrow("pool must be separate");
  expect(() =>
    compareScenarioOwnership(base, {
      ...base,
      classes: [{ id: "common", shares: 10n }],
    }),
  ).toThrow("pool exceeds its class balance");
  expect(() =>
    compareScenarioOwnership(base, {
      ...base,
      availablePool: { ...base.availablePool, holderId: "different" },
    }),
  ).toThrow("same available pool identifier");
});

it("rejects duplicates, invalid shares, size and precision", () => {
  const base = oneHolder(10n);
  for (const invalid of [
    { ...base, holders: [base.holders[0], base.holders[0]] },
    { ...base, classes: [base.classes[0], base.classes[0]] },
  ]) {
    expect(() => compareScenarioOwnership(base, invalid)).toThrow("Duplicate");
  }
  for (const invalid of [
    {
      ...unchanged,
      holderDeltas: Array(2).fill({ holderId: "existing", shares: 0n }),
    },
    {
      ...unchanged,
      classDeltas: Array(2).fill({ classId: "common", shares: 0n }),
    },
  ]) {
    const apply = () => applyScenarioOwnershipStage(base, invalid);
    expect(apply).toThrow("Duplicate");
  }
  const compare = (shares: bigint) =>
    compareScenarioOwnership(empty, oneHolder(shares));
  expect(() => compare(10n ** 128n)).toThrow(RangeError);
  expect(() => compare(-1n)).toThrow(RangeError);
  expect(() => compare(0.5 as unknown as bigint)).toThrow(TypeError);
  expect(() =>
    applyScenarioOwnershipStage(base, {
      ...unchanged,
      holderDeltas: [{ holderId: "missing", shares: -1n }],
    }),
  ).toThrow(RangeError);
  const oversizedBalances = { ...empty, classes: Array(10_001) };
  const oversizedStage = { ...unchanged, holderDeltas: Array(10_001) };
  const compareOversized = () =>
    compareScenarioOwnership(base, oversizedBalances);
  const applyLarge = () => applyScenarioOwnershipStage(base, oversizedStage);
  expect(compareOversized).toThrow("size limit");
  expect(applyLarge).toThrow("size limit");
  for (const precision of [-1, 0.5, 65, Number.NaN]) {
    const comparePair = () => compareScenarioOwnership(empty, empty, precision);
    expect(comparePair).toThrow("precision");
  }
});

it("applies signed movements without changing the input", () => {
  const base = oneHolder(10n);
  const transfer = Object.freeze([
    Object.freeze({ holderId: "existing", shares: -10n }),
    Object.freeze({ holderId: "new", shares: 10n }),
  ]);
  const stage = { ...unchanged, holderDeltas: transfer };
  const result = applyScenarioOwnershipStage(base, stage);
  const changes = result.holders.map(({ shareChange }) => shareChange);
  expect(changes).toEqual([-10n, 10n]);
  expect(result.after.holders[0].shares).toBe(0n);
  expect(base.holders[0].shares).toBe(10n);
  expect(transfer[0].shares).toBe(-10n);
});

it("rejects sparse arrays and accessor properties", () => {
  const base = oneHolder(10n);
  const missing: ScenarioOwnershipBalances["holders"] = Array(1);
  const sparse = { ...base, holders: missing };
  expect(() => compareScenarioOwnership(base, sparse)).toThrow(TypeError);
  const changing = Object.defineProperty({ ...base.classes[0] }, "shares", {
    get() {
      throw new Error("Accessor must stay unread");
    },
  });
  const accessors = { ...base, classes: [changing] };
  expect(() => compareScenarioOwnership(base, accessors)).toThrow(TypeError);
});
