import { expect, it } from "vitest";
import fixtures from "../test/golden/liquidation-waterfall.json";
import { ExactValue } from "./exact-value.ts";
import { type WaterfallInput, waterfall } from "./liquidation-waterfall.ts";

type StockClass = WaterfallInput["classes"][number];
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

for (const fixture of fixtures) {
  for (const test of fixture.cases) {
    it(test.name, () => {
      const classes = fixture.classes.map((row) =>
        classFromFixture(row, test.election),
      );
      const original = structuredClone(classes);
      const result = waterfall(input(classes, test.proceeds));
      expect(classes).toEqual(original);
      expect(result).toEqual(
        waterfall(input([...classes].reverse(), test.proceeds)),
      );
      expect(result.allocations.map((row) => row.classId)).toEqual(
        Object.keys(test.allocations),
      );

      for (const row of result.allocations) {
        const [preference, residual, payout] = Object.entries(
          test.allocations,
        ).find(([id]) => id === row.classId)![1];
        expect(row.preferencePaid).toEqual(
          ExactValue.fromDecimal(String(preference)),
        );
        expect(row.residualPaid).toEqual(
          ExactValue.fromDecimal(String(residual)),
        );
        expect(row.payoutUnits).toBe(BigInt(payout));
      }
      const exactPaid = result.allocations.reduce(
        (total, row) => total.add(row.exactPayout),
        zero,
      );
      expect(exactPaid.add(result.unallocated)).toEqual(result.proceeds);
      expect(result.unallocated).toEqual(
        ExactValue.fromDecimal(test.unallocated),
      );
      expect(result.roundingResidual).toEqual(
        ExactValue.fromDecimal(test.roundingResidual),
      );
      expect(
        ExactValue.fromRatio(result.payoutUnits, 100n).add(
          result.unspentProceeds,
        ),
      ).toEqual(result.proceeds);
    });
  }
}

it("traces tied caps, redistribution and final settlement", () => {
  const classes = fixtures[2].classes.map((row) => classFromFixture(row, null));
  const result = waterfall(input(classes));
  expect(
    result.participationBands.map((band) => [
      band.fromPerShare.numerator,
      band.toPerShare.numerator,
      band.activeShares.numerator,
      band.paid.numerator,
      band.cappedClassIds,
    ]),
  ).toEqual([
    [0n, 2n, 100n, 200n, ["series-a", "series-b"]],
    [2n, 4n, 50n, 100n, ["series-c"]],
    [4n, 6n, 25n, 50n, []],
  ]);
  const atCap = waterfall(input(classes, "500"));
  expect(atCap.participationBands).toEqual(
    result.participationBands.slice(0, 1),
  );
  expect(atCap.unallocated).toEqual(zero);
});

it("traces pari passu and fractional seniority before junior claims", () => {
  const classes = fixtures[1].classes.map((row) => classFromFixture(row, null));
  const result = waterfall(input(classes, "420"));
  expect(
    result.preferenceTiers.map((tier) => [
      tier.seniority.format(2, "exact"),
      tier.classIds,
      tier.claim.numerator,
      tier.paid.numerator,
      tier.remaining.numerator,
    ]),
  ).toEqual([
    ["2.50", ["senior-a", "senior-b"], 400n, 400n, 20n],
    ["1.75", ["junior"], 50n, 20n, 0n],
  ]);
});

const common = (classId: string, outstandingShares = 1n): StockClass => ({
  classId,
  outstandingShares,
  kind: "common",
});

it("keeps recurring entitlements exact and leaves indivisible payouts in the residual", () => {
  const result = waterfall(input([common("one"), common("two", 2n)], "0.02"));
  expect(result.allocations.map((row) => row.exactPayout)).toEqual([
    ExactValue.fromRatio(1n, 150n),
    ExactValue.fromRatio(1n, 75n),
  ]);
  expect(result.allocations.map((row) => row.payoutUnits)).toEqual([0n, 1n]);
  expect(result.roundingResidual).toEqual(ExactValue.fromDecimal("0.01"));
});

it("keeps large payouts exact and returns all proceeds when no shares are eligible", () => {
  const value = "9007199254740993.75";
  const large = waterfall(input([common("a", 9_007_199_254_740_993n)], value));
  expect(large.payoutUnits).toBe(900_719_925_474_099_375n);
  const empty = waterfall(input([common("empty", 0n)], value));
  expect(empty.unallocated).toEqual(ExactValue.fromDecimal(value));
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
  expect(result.proceeds.numerator).toBe(80n);
  expect(result.allocations[0].preferenceClaim.numerator).toBe(100n);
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
    expect(row.residualPaid.numerator).toBe(0n);
    exactPaid = exactPaid.add(row.exactPayout);
  }
  expect(exactPaid.compare(result.proceeds)).toBe(0);
  expect(result.participationBands).toEqual([]);
  expect(result.unallocated.numerator).toBe(0n);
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
