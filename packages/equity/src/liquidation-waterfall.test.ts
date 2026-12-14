import { expect, it } from "vitest";
import fixtures from "../test/golden/liquidation-waterfall.json";
import { ExactValue } from "./exact-value.ts";
import { type WaterfallInput, waterfall } from "./liquidation-waterfall.ts";

type StockClass = WaterfallInput["classes"][number];
type WaterfallResult = ReturnType<typeof waterfall>;
type FixtureClass = {
  classId: string;
  outstandingShares: string;
  preferred?: {
    seniority: string;
    issuePrice: WaterfallInput["proceeds"];
    preferenceMultiple: string;
    conversionAllowed: boolean;
    participation: string;
    commonEquivalentShares?: string;
    participationCapMultiple?: string;
  };
};
const zero = ExactValue.fromInteger(0n);
const money = (amount: string) => ({ currency: "USD", amount });
const input = (
  classes: readonly StockClass[],
  proceeds = "650",
): WaterfallInput => ({
  classes,
  proceeds: money(proceeds),
  payoutScale: 2,
});

function classFromFixture(
  row: FixtureClass,
  election: string | null,
): StockClass {
  const { classId, outstandingShares, preferred: terms } = row;
  const base = { classId, outstandingShares: BigInt(outstandingShares) };
  if (!terms) return { ...base, kind: "common" };
  const { commonEquivalentShares, participationCapMultiple } = terms;
  return {
    ...base,
    kind: "preferred",
    preferred: {
      ...terms,
      ...(terms.participation === "participating"
        ? { participation: "participating", participationCapMultiple }
        : { participation: "none", participationCapMultiple: undefined }),
      election: election === classId ? "convert" : "retain",
      commonEquivalentShares:
        commonEquivalentShares === undefined
          ? undefined
          : BigInt(commonEquivalentShares),
    },
  };
}

// Vitest's deep equality cannot see ExactValue's private fields.
function ratio(value: ExactValue) {
  return [value.numerator, value.denominator] as const;
}

function projectPreferenceTier(
  tier: WaterfallResult["preferenceTiers"][number],
) {
  return {
    ...tier,
    seniority: ratio(tier.seniority),
    claim: ratio(tier.claim),
    paid: ratio(tier.paid),
    remaining: ratio(tier.remaining),
  };
}

function projectParticipationBand(
  band: WaterfallResult["participationBands"][number],
) {
  return {
    ...band,
    fromPerShare: ratio(band.fromPerShare),
    toPerShare: ratio(band.toPerShare),
    activeShares: ratio(band.activeShares),
    paid: ratio(band.paid),
  };
}

function projectResult(result: WaterfallResult) {
  return {
    ...result,
    proceeds: ratio(result.proceeds),
    allocations: result.allocations.map((row) => ({
      ...row,
      seniority: ratio(row.seniority),
      preferenceClaim: ratio(row.preferenceClaim),
      participationCap: row.participationCap && ratio(row.participationCap),
      residualShares: ratio(row.residualShares),
      preferencePaid: ratio(row.preferencePaid),
      residualPaid: ratio(row.residualPaid),
      exactPayout: ratio(row.exactPayout),
    })),
    preferenceTiers: result.preferenceTiers.map(projectPreferenceTier),
    participationBands: result.participationBands.map(projectParticipationBand),
    unallocated: ratio(result.unallocated),
    roundingResidual: ratio(result.roundingResidual),
    unspentProceeds: ratio(result.unspentProceeds),
  };
}

for (const fixture of fixtures) {
  for (const test of fixture.cases) {
    it(test.name, () => {
      const classes = fixture.classes.map((row) =>
        classFromFixture(row, test.election),
      );
      const original = structuredClone(classes);
      const result = waterfall(input(classes, test.proceeds));
      expect(classes).toEqual(original);
      expect(projectResult(result)).toEqual(
        projectResult(waterfall(input([...classes].reverse(), test.proceeds))),
      );
      expect(result.allocations.map((row) => row.classId)).toEqual(
        Object.keys(test.allocations),
      );

      for (const row of result.allocations) {
        const [preference, residual, payout] = Object.entries(
          test.allocations,
        ).find(([id]) => id === row.classId)![1];
        const expectedPreference = ExactValue.fromDecimal(String(preference));
        const expectedResidual = ExactValue.fromDecimal(String(residual));
        expect(row.preferencePaid.compare(expectedPreference)).toBe(0);
        expect(row.residualPaid.compare(expectedResidual)).toBe(0);
        expect(
          row.exactPayout.compare(expectedPreference.add(expectedResidual)),
        ).toBe(0);
        expect(row.payoutUnits).toBe(BigInt(payout));
      }
      const expectedProceeds = ExactValue.fromDecimal(test.proceeds);
      const expectedUnallocated = ExactValue.fromDecimal(test.unallocated);
      const expectedRounding = ExactValue.fromDecimal(test.roundingResidual);
      expect(result.proceeds.compare(expectedProceeds)).toBe(0);
      expect(result.unallocated.compare(expectedUnallocated)).toBe(0);
      expect(result.roundingResidual.compare(expectedRounding)).toBe(0);
      expect(
        result.unspentProceeds.compare(
          expectedUnallocated.add(expectedRounding),
        ),
      ).toBe(0);

      const exactPaid = result.allocations.reduce(
        (total, row) => total.add(row.exactPayout),
        zero,
      );
      expect(exactPaid.add(result.unallocated).compare(expectedProceeds)).toBe(
        0,
      );
      const payoutUnits = result.allocations.reduce(
        (total, row) => total + row.payoutUnits,
        0n,
      );
      expect(result.payoutUnits).toBe(payoutUnits);
      expect(
        ExactValue.fromRatio(payoutUnits, 100n)
          .add(result.unspentProceeds)
          .compare(expectedProceeds),
      ).toBe(0);
    });
  }
}

it("traces tied caps, redistribution and final settlement", () => {
  const classes = fixtures[2].classes.map((row) => classFromFixture(row, null));
  const result = waterfall(input(classes));
  const expectedBands = [
    {
      fromPerShare: [0n, 1n],
      toPerShare: [2n, 1n],
      activeShares: [100n, 1n],
      paid: [200n, 1n],
      cappedClassIds: ["series-a", "series-b"],
    },
    {
      fromPerShare: [2n, 1n],
      toPerShare: [4n, 1n],
      activeShares: [50n, 1n],
      paid: [100n, 1n],
      cappedClassIds: ["series-c"],
    },
    {
      fromPerShare: [4n, 1n],
      toPerShare: [6n, 1n],
      activeShares: [25n, 1n],
      paid: [50n, 1n],
      cappedClassIds: [],
    },
  ];
  expect(result.participationBands.map(projectParticipationBand)).toEqual(
    expectedBands,
  );
  const atCap = waterfall(input(classes, "500"));
  expect(atCap.participationBands.map(projectParticipationBand)).toEqual(
    expectedBands.slice(0, 1),
  );
  expect(atCap.unallocated.compare(zero)).toBe(0);
});

it("traces pari passu and fractional seniority before junior claims", () => {
  const classes = fixtures[1].classes.map((row) => classFromFixture(row, null));
  const result = waterfall(input(classes, "420"));
  expect(result.preferenceTiers.map(projectPreferenceTier)).toEqual([
    {
      seniority: [5n, 2n],
      classIds: ["senior-a", "senior-b"],
      claim: [400n, 1n],
      paid: [400n, 1n],
      remaining: [20n, 1n],
    },
    {
      seniority: [7n, 4n],
      classIds: ["junior"],
      claim: [50n, 1n],
      paid: [20n, 1n],
      remaining: [0n, 1n],
    },
  ]);
});

const common = (classId: string, outstandingShares = 1n): StockClass => ({
  classId,
  outstandingShares,
  kind: "common",
});

it("keeps recurring entitlements exact and leaves indivisible payouts in the residual", () => {
  const result = waterfall(input([common("one"), common("two", 2n)], "0.02"));
  expect(result.allocations.map((row) => ratio(row.exactPayout))).toEqual([
    [1n, 150n],
    [1n, 75n],
  ]);
  expect(result.participationBands.map(projectParticipationBand)).toEqual([
    {
      fromPerShare: [0n, 1n],
      toPerShare: [1n, 150n],
      activeShares: [3n, 1n],
      paid: [1n, 50n],
      cappedClassIds: [],
    },
  ]);
  expect(result.allocations.map((row) => row.payoutUnits)).toEqual([0n, 1n]);
  expect(result.roundingResidual.compare(ExactValue.fromDecimal("0.01"))).toBe(
    0,
  );
});

it("keeps large payouts exact and returns all proceeds when no shares are eligible", () => {
  const value = "9007199254740993.75";
  const large = waterfall(input([common("a", 9_007_199_254_740_993n)], value));
  expect(large.payoutUnits).toBe(900_719_925_474_099_375n);
  const empty = waterfall(input([common("empty", 0n)], value));
  expect(empty.unallocated.compare(ExactValue.fromDecimal(value))).toBe(0);
  expect(empty.payoutUnits).toBe(0n);
});

const preferred = classFromFixture(fixtures[0].classes[0], null);
if (preferred.kind !== "preferred")
  throw new TypeError("Missing preferred fixture");

it("uses the captured length and indexed classes instead of the array iterator", () => {
  const rows = [common("indexed")];
  Object.defineProperty(rows, Symbol.iterator, {
    value: function* () {
      for (let index = 0; index < 257; index++) yield common(String(index));
    },
  });
  let lengthReads = 0;
  let indexReads = 0;
  const classes = new Proxy(rows, {
    get(target, property, receiver) {
      if (property === "length") return ++lengthReads === 1 ? 1 : 257;
      if (property === "0") indexReads++;
      return Reflect.get(target, property, receiver);
    },
  });
  const result = waterfall(input(classes));

  expect(result.allocations.map((row) => row.classId)).toEqual(["indexed"]);
  expect(lengthReads).toBe(1);
  expect(indexReads).toBe(1);
});

it("allocates under the same class ID it validates", () => {
  let reads = 0;
  const row: StockClass = {
    ...common("valid"),
    get classId() {
      return ++reads === 1 ? "valid" : "invalid\n";
    },
  };
  const result = waterfall(input([row]));

  expect(result.allocations[0].classId).toBe("valid");
  expect(reads).toBe(1);
});

it("uses the currency and amount from the same proceeds and issue price records", () => {
  let proceedsReads = 0;
  let issuePriceReads = 0;
  const row: StockClass = {
    ...preferred,
    preferred: {
      ...preferred.preferred,
      get issuePrice() {
        return ++issuePriceReads === 1
          ? money("2")
          : { currency: "CAD", amount: "0" };
      },
    },
  };
  const scenario: WaterfallInput = {
    ...input([row]),
    get proceeds() {
      return ++proceedsReads === 1
        ? money("80")
        : { currency: "CAD", amount: "200" };
    },
  };
  const result = waterfall(scenario);

  expect(result.currency).toBe("USD");
  expect(result.proceeds.compare(ExactValue.fromInteger(80n))).toBe(0);
  expect(
    result.allocations[0].preferenceClaim.compare(ExactValue.fromInteger(100n)),
  ).toBe(0);
  expect(result.payoutUnits).toBe(8_000n);
  expect(proceedsReads).toBe(1);
  expect(issuePriceReads).toBe(1);
});

it("pays a large pari passu shortfall without computing unused cap room", () => {
  const large = "9".repeat(64);
  const small = `0.${"0".repeat(62)}1`;
  const largeShares = BigInt(large);
  const capped = (
    classId: string,
    outstandingShares: bigint,
    term: string,
  ): StockClass => ({
    classId,
    kind: "preferred",
    outstandingShares,
    preferred: {
      election: "retain",
      conversionAllowed: false,
      participation: "participating",
      commonEquivalentShares: outstandingShares,
      seniority: "1",
      issuePrice: money(term),
      preferenceMultiple: term,
      participationCapMultiple: term,
    },
  });
  const classes = Array.from({ length: 102 }, (_, index) =>
    capped(`large-${index}`, largeShares, large),
  );
  classes.push(capped("tiny", 1n, small));
  const result = waterfall(input(classes, small));

  // Claims are L^3 and 10^-126 with proceeds of 10^-63. Every class receives
  // its claim divided by their sum times the proceeds.
  const largeClaim = largeShares ** 3n;
  const totalClaimNumerator = 102n * largeClaim * 10n ** 126n + 1n;
  const largePaid = ExactValue.fromRatio(
    largeClaim * 10n ** 63n,
    totalClaimNumerator,
  );
  const tinyPaid = ExactValue.fromRatio(1n, totalClaimNumerator * 10n ** 63n);
  let exactPaid = zero;
  expect(result.allocations).toHaveLength(103);
  for (const row of result.allocations) {
    const expected = row.classId === "tiny" ? tinyPaid : largePaid;
    expect(row.preferencePaid.compare(expected)).toBe(0);
    expect(row.residualPaid.compare(zero)).toBe(0);
    exactPaid = exactPaid.add(row.exactPayout);
  }
  expect(exactPaid.compare(result.proceeds)).toBe(0);
  expect(result.participationBands).toEqual([]);
  expect(result.unallocated.compare(zero)).toBe(0);
  expect(result.roundingResidual.compare(result.proceeds)).toBe(0);
});

it.each([
  ["unknown election", { election: "auto" }],
  ["unknown participation", { participation: "custom" }],
  ["mixed currencies", { issuePrice: { amount: "1", currency: "CAD" } }],
  ["negative issue price", { issuePrice: money("-1") }],
  ["negative preference", { preferenceMultiple: "-1" }],
  ["negative seniority", { seniority: "-1" }],
  [
    "negative cap",
    { participation: "participating", participationCapMultiple: "-1" },
  ],
  [
    "cap below preference",
    { participation: "participating", participationCapMultiple: "1.5" },
  ],
  ["cap without participation", { participationCapMultiple: "3" }],
  ["missing share equivalent", { commonEquivalentShares: undefined }],
  ["zero share equivalent", { commonEquivalentShares: 0n }],
  ["negative share equivalent", { commonEquivalentShares: -1n }],
  [
    "conversion without a right",
    { election: "convert", conversionAllowed: false },
  ],
])("rejects %s", (_name, patch) => {
  const classes = [
    { ...preferred, preferred: { ...preferred.preferred, ...patch } },
  ] as StockClass[];
  expect(() => waterfall(input(classes))).toThrow(
    /Waterfall|waterfall|shares|share terms|Participation cap/,
  );
});

it("rejects malformed, duplicate, negative and oversized inputs", () => {
  const valid = input([common("a")]);
  for (const invalid of [
    { ...valid, proceeds: money("-1") },
    { ...valid, proceeds: money("1e3") },
    { ...valid, proceeds: money("0".repeat(65)) },
    { ...valid, proceeds: { currency: "US\n", amount: "1" } },
    { ...valid, payoutScale: 65 },
    { ...valid, payoutScale: 0.5 },
    input([common("a"), common("a")]),
    input([common("a\n")]),
    input([common("a", -1n)]),
    input([common("a", 10n ** 64n)]),
    input(Array.from({ length: 257 }, (_, index) => common(String(index)))),
  ]) {
    expect(() => waterfall(invalid)).toThrow();
  }
});
