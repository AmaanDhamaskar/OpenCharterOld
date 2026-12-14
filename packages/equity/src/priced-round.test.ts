import { describe, expect, it } from "vitest";
import fixtures from "../test/golden/priced-round.json";
import { ExactValue } from "./exact-value.ts";
import { priceRound } from "./priced-round.ts";

type Input = Parameters<typeof priceRound>[0];
type StringShares = Omit<Input, "pricingShares" | "participation"> & {
  pricingShares: string;
  participation?: {
    mode: NonNullable<Input["participation"]>["mode"];
    capitalization: string;
    holders: { holderId: string; ownershipShares: string }[];
  };
};

const golden = fixtures as {
  rounds: { name: string; input: StringShares; expected: unknown }[];
  invalidRounds: { name: string; input: StringShares; error: string }[];
};

function parseInput({
  pricingShares,
  participation,
  ...terms
}: StringShares): Input {
  return {
    ...terms,
    pricingShares: BigInt(pricingShares),
    participation: participation && {
      ...participation,
      capitalization: BigInt(participation.capitalization),
      holders: participation.holders.map(({ holderId, ownershipShares }) => ({
        holderId,
        ownershipShares: BigInt(ownershipShares),
      })),
    },
  };
}

function text(value: ExactValue): string {
  return `${value.numerator}/${value.denominator}`;
}

describe("priced round golden cases", () => {
  it.each(golden.rounds)("$name", ({ input: fixture, expected }) => {
    const input = parseInput(fixture);
    const result = priceRound(input);
    const { base, extra, classDelta, holderDeltas } = result;
    expect(result.rounding).toBe("floor");
    expect({
      price: text(result.price),
      preMoney: text(result.preMoney),
      basePostMoney: text(result.basePostMoney),
      realizedPostMoney: text(result.realizedPostMoney),
      cashPaid: text(result.cashPaid),
      unspentCash: text(result.unspentCash),
      baseShareTarget: String(base.shareTarget),
      baseShares: String(base.shares),
      unallocatedShares: String(base.unallocatedShares),
      baseCashPaid: text(base.cashPaid),
      baseUnspentCash: text(base.unspentCash),
      extraCashTarget: text(extra.cashTarget),
      extraShares: String(extra.shares),
      extraCashPaid: text(extra.cashPaid),
      extraUnspentCash: text(extra.unspentCash),
      classDelta: { ...classDelta, shares: String(classDelta.shares) },
      holderDeltas: holderDeltas.map(
        ({
          shares,
          targetShares,
          cashPaid,
          unspentCash,
          ownershipFraction,
          ...allocation
        }) => ({
          ...allocation,
          shares: String(shares),
          targetShares: text(targetShares),
          cashPaid: text(cashPaid),
          unspentCash: text(unspentCash),
          ...(ownershipFraction && {
            ownershipFraction: text(ownershipFraction),
          }),
        }),
      ),
    }).toEqual(expected);

    let totalShares = 0n;
    let totalCash = ExactValue.fromInteger(0n);
    for (const {
      shares,
      cashPaid,
      unspentCash,
      targetShares,
    } of holderDeltas) {
      totalShares += shares;
      totalCash = totalCash.add(cashPaid);
      expect(
        cashPaid.compare(result.price.multiply(ExactValue.fromInteger(shares))),
      ).toBe(0);
      expect(
        cashPaid.add(unspentCash).compare(result.price.multiply(targetShares)),
      ).toBe(0);
      expect(unspentCash.numerator).toBeGreaterThanOrEqual(0n);
      expect(unspentCash.compare(result.price)).toBe(-1);
    }
    expect(totalShares).toBe(classDelta.shares);
    expect(totalShares).toBe(base.shares + extra.shares);
    expect(totalCash.compare(result.cashPaid)).toBe(0);
    expect(base.shareTarget).toBe(base.shares + base.unallocatedShares);
    expect(base.cashPaid.add(base.unspentCash).compare(base.cashTarget)).toBe(
      0,
    );
    expect(
      extra.cashPaid.add(extra.unspentCash).compare(extra.cashTarget),
    ).toBe(0);
    expect(
      result.cashPaid
        .add(result.unspentCash)
        .compare(base.cashTarget.add(extra.cashTarget)),
    ).toBe(0);

    const participation = input.participation;
    expect(
      priceRound({
        ...input,
        checks: Object.freeze([...input.checks].reverse()),
        participation: participation && {
          ...participation,
          holders: Object.freeze([...participation.holders].reverse()),
        },
      }),
    ).toEqual(result);
  });

  it.each(golden.invalidRounds)("$name", ({ input, error }) => {
    expect(() => priceRound(parseInput(input))).toThrow(error);
  });
});

const input: Input = {
  classId: "preferred",
  pricingShares: 10n,
  baseCash: "10",
  valuation: { basis: "pre-money", amount: "10" },
  checks: [],
};
const participation = {
  mode: "extra",
  capitalization: 5n,
  holders: [{ holderId: "existing", ownershipShares: 2n }],
} as const;

describe("priced round terms", () => {
  it("calculates extras on placed base shares and keeps zero fills visible", () => {
    const result = priceRound({
      ...input,
      checks: [
        { holderId: "lead", cash: "3" },
        { holderId: "small", cash: "0.5" },
        { holderId: "Alpha", cash: "0.5" },
      ],
      participation,
    });
    expect(result.base.unallocatedShares).toBe(7n);
    expect(result.extra.shares).toBe(2n);
    expect(
      result.holderDeltas.map(({ holderId, shares }) => [holderId, shares]),
    ).toEqual([
      ["Alpha", 0n],
      ["existing", 2n],
      ["lead", 3n],
      ["small", 0n],
    ]);
  });

  it("permits 100 percent participation inside a fixed base", () => {
    const result = priceRound({
      ...input,
      participation: { ...participation, mode: "included", capitalization: 2n },
    });
    expect(result.base.shares).toBe(10n);
    expect(result.extra.shares).toBe(0n);
  });

  const invalidTerms: [string, Partial<Input>, string][] = [
    ["cash syntax", { baseCash: "1e2" }, "Invalid decimal string"],
    [
      "negative valuation",
      { valuation: { basis: "pre-money", amount: "-1" } },
      "positive cash or valuation",
    ],
    [
      "zero capitalization",
      { pricingShares: 0n },
      "positive whole share count",
    ],
    [
      "huge capitalization",
      { pricingShares: 10n ** 128n },
      "positive whole share count",
    ],
    [
      "huge monetary input",
      { baseCash: "9".repeat(129) },
      "digit or scale limit",
    ],
    ["below one share", { baseCash: "0.9" }, "cannot buy a whole share"],
    [
      "missing holder id",
      { remainderHolderId: "" },
      "Invalid round class or holder",
    ],
    [
      "invalid class id",
      { classId: "a".repeat(129) },
      "Invalid round class or holder",
    ],
    [
      "too many holders",
      {
        checks: Array.from({ length: 1_001 }, (_, i) => ({
          holderId: String(i),
          cash: "1",
        })),
      },
      "holder count",
    ],
    [
      "cash target exceeded before rounding",
      { checks: [{ holderId: "lead", cash: "10.1" }] },
      "Cash checks exceed",
    ],
    [
      "duplicate buyer",
      { checks: [{ holderId: "lead", cash: "1" }], remainderHolderId: "lead" },
      "unique holder",
    ],
    [
      "overstated ownership",
      { participation: { ...participation, capitalization: 1n } },
      "exceed pro rata capitalization",
    ],
    [
      "extra participation at 100 percent",
      { participation: { ...participation, capitalization: 2n } },
      "below 100 percent",
    ],
    [
      "unidentified pro rata holders",
      { participation: { ...participation, holders: [] } },
      "requires participating holders",
    ],
    [
      "duplicate holder across methods",
      { checks: [{ holderId: "existing", cash: "1" }], participation },
      "unique holder",
    ],
  ];
  it.each(invalidTerms)("rejects %s", (_, terms, error) => {
    expect(() => priceRound({ ...input, ...terms })).toThrow(error);
  });
});
