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

function projectExactValues(value: unknown): unknown {
  if (value instanceof ExactValue) {
    return text(value);
  }
  if (Array.isArray(value)) {
    return value.map(projectExactValues);
  }
  if (value !== null && typeof value === "object") {
    if (Object.getPrototypeOf(value) !== Object.prototype) {
      throw new TypeError("Expected a plain priced-round result record");
    }
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        projectExactValues(entry),
      ]),
    );
  }
  return value;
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
    const reordered = priceRound({
      ...input,
      checks: Object.freeze([...input.checks].reverse()),
      participation: participation && {
        ...participation,
        holders: Object.freeze([...participation.holders].reverse()),
      },
    });
    expect(projectExactValues(reordered)).toStrictEqual(
      projectExactValues(result),
    );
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
  it("detects a changed check amount with the same whole shares", () => {
    const lead = { holderId: "lead", cash: "3" };
    const small = { holderId: "small", cash: "0.5" };
    const result = priceRound({ ...input, checks: [lead, small] });
    const reordered = priceRound({ ...input, checks: [small, lead] });
    const changed = priceRound({
      ...input,
      checks: [{ ...small, cash: "0.6" }, lead],
    });

    expect(projectExactValues(reordered)).toStrictEqual(
      projectExactValues(result),
    );
    expect(changed.classDelta).toStrictEqual(result.classDelta);
    expect(changed.holderDeltas.map(({ shares }) => shares)).toStrictEqual(
      result.holderDeltas.map(({ shares }) => shares),
    );
    expect(projectExactValues(changed)).not.toStrictEqual(
      projectExactValues(result),
    );
  });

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

describe("priced round input snapshot", () => {
  const includedRound = {
    classId: "A",
    pricingShares: 100n,
    baseCash: "50",
    valuation: { basis: "pre-money", amount: "100" },
    checks: [],
    participation: {
      mode: "included",
      capitalization: 100n,
      holders: [{ holderId: "existing", ownershipShares: 50n }],
    },
    remainderHolderId: "remainder",
  } as const satisfies Input;

  it("denies the changing class ID and participation mode", () => {
    let classReads = 0;
    let modeReads = 0;
    const terms: Input = {
      ...includedRound,
      get classId() {
        return ++classReads === 1 ? "A" : "";
      },
      participation: {
        ...includedRound.participation,
        get mode() {
          return ++modeReads <= 2 ? "included" : ("unknown" as "included");
        },
      },
    };
    expect(() => priceRound(terms)).toThrow("requires own data properties");
    expect(() =>
      priceRound({ ...includedRound, participation: terms.participation }),
    ).toThrow("requires own data properties");
    expect(classReads).toBe(0);
    expect(modeReads).toBe(0);
  });

  it("captures a single set of checked nested values and list entries", () => {
    const reads: PropertyKey[] = [];
    let liveReads = 0;
    const holder = new Proxy(includedRound.participation.holders[0], {
      getOwnPropertyDescriptor(target, key) {
        const property = Reflect.getOwnPropertyDescriptor(target, key);
        const seen = reads.includes(key);
        reads.push(key);
        if (seen && key === "ownershipShares" && property) {
          return { ...property, value: 1n };
        }
        return property;
      },
      get() {
        liveReads++;
        throw new Error("Do not read the live record");
      },
    });
    const holders = new Proxy([holder], {
      get() {
        liveReads++;
        throw new Error("Do not use the live list");
      },
    });

    const result = priceRound({
      ...includedRound,
      participation: { ...includedRound.participation, holders },
    });
    expect(reads).toEqual(["holderId", "ownershipShares"]);
    expect(liveReads).toBe(0);
    expect(result.classDelta).toEqual({ classId: "A", shares: 50n });
    expect(result.base.shares).toBe(50n);
    expect(result.extra.shares).toBe(0n);
    expect(
      result.holderDeltas.map(({ holderId, source, shares }) => [
        holderId,
        source,
        shares,
      ]),
    ).toEqual([
      ["existing", "included", 25n],
      ["remainder", "remainder", 25n],
    ]);
  });

  it("supports frozen ordinary records and lists", () => {
    const terms = Object.freeze({
      ...includedRound,
      valuation: Object.freeze({ ...includedRound.valuation }),
      checks: Object.freeze([Object.freeze({ holderId: "lead", cash: "5" })]),
      participation: Object.freeze({
        ...includedRound.participation,
        holders: Object.freeze([
          Object.freeze({ ...includedRound.participation.holders[0] }),
        ]),
      }),
    });
    const result = priceRound(terms);
    expect(result.classDelta).toEqual({ classId: "A", shares: 50n });
    expect(
      result.holderDeltas.map(({ holderId, shares }) => [holderId, shares]),
    ).toEqual([
      ["existing", 25n],
      ["lead", 5n],
      ["remainder", 20n],
    ]);
  });

  it("rejects nested accessors without invoking them", () => {
    let reads = 0;
    const valuation = {
      get basis(): "pre-money" | "post-money" {
        return ++reads === 1 ? "pre-money" : "post-money";
      },
      amount: "100",
    } as const;
    const check = {
      holderId: "lead",
      get cash() {
        return ++reads === 1 ? "5" : "50";
      },
    };
    expect(() => priceRound({ ...includedRound, valuation })).toThrow(
      "requires own data properties",
    );
    expect(() => priceRound({ ...includedRound, checks: [check] })).toThrow(
      "requires own data properties",
    );
    expect(reads).toBe(0);
  });

  it.each<[string, unknown]>([
    ["a second valuation", { ...includedRound, postMoney: "150" }],
    [
      "a conflicting valuation basis",
      {
        ...includedRound,
        valuation: { ...includedRound.valuation, postMoney: "150" },
      },
    ],
    [
      "an unknown valuation basis",
      {
        ...includedRound,
        valuation: { ...includedRound.valuation, basis: "unknown" },
      },
    ],
    [
      "a conflicting participation term",
      {
        ...includedRound,
        participation: { ...includedRound.participation, extra: true },
      },
    ],
    [
      "an unknown participation mode",
      {
        ...includedRound,
        participation: { ...includedRound.participation, mode: "unknown" },
      },
    ],
    ["a missing valuation record", { ...includedRound, valuation: null }],
    [
      "a missing participation record",
      { ...includedRound, participation: null },
    ],
    ["a malformed check", { ...includedRound, checks: [null] }],
    [
      "a malformed holder",
      {
        ...includedRound,
        participation: { ...includedRound.participation, holders: [null] },
      },
    ],
    [
      "an inherited optional term",
      Object.assign(Object.create({ remainderHolderId: "inherited" }), input),
    ],
    [
      "an inherited required term",
      {
        ...includedRound,
        valuation: Object.assign(Object.create({ basis: "pre-money" }), {
          amount: "100",
        }),
      },
    ],
    [
      "a hidden unsupported term",
      Object.defineProperty({ ...includedRound }, "postMoney", {
        value: "150",
      }),
    ],
  ])("rejects %s", (_, terms) => {
    expect(() => priceRound(terms as Input)).toThrow(TypeError);
  });

  it("rejects sparse, accessor, and decorated lists", () => {
    const sparse: Input["checks"] = new Array(1);
    let reads = 0;
    const accessor = Object.defineProperty([], "0", {
      get() {
        reads++;
        return { holderId: "lead", cash: "5" };
      },
    });
    const decorated = Object.assign([], {
      [Symbol.iterator]: () => [{ holderId: "lead", cash: "5" }].values(),
    });
    const inherited = Object.setPrototypeOf(new Array(1), [
      { holderId: "lead", cash: "5" },
    ]);
    expect(() => priceRound({ ...includedRound, checks: sparse })).toThrow(
      "Expected dense round allocation lists",
    );
    expect(() => priceRound({ ...includedRound, checks: accessor })).toThrow(
      "requires own data properties",
    );
    expect(() => priceRound({ ...includedRound, checks: decorated })).toThrow(
      "Expected dense round allocation lists",
    );
    expect(() => priceRound({ ...includedRound, checks: inherited })).toThrow(
      "Invalid round allocation lists",
    );
    expect(reads).toBe(0);
  });

  it("enforces one buyer limit across both lists and the remainder", () => {
    const checks = Array.from({ length: 998 }, (_, i) => ({
      holderId: `check-${i}`,
      cash: "0.01",
    }));
    const result = priceRound({ ...includedRound, checks });
    expect(result.holderDeltas).toHaveLength(1_000);
    expect(result.classDelta).toEqual({ classId: "A", shares: 50n });
    expect(() =>
      priceRound({
        ...includedRound,
        checks: [...checks, { holderId: "lead", cash: "5" }],
      }),
    ).toThrow("holder count");
  });

  it("keeps errors from collection inspection out of diagnostics", () => {
    const checks = new Proxy([], {
      ownKeys() {
        throw new Error("synthetic private input");
      },
    });
    expect(() => priceRound({ ...includedRound, checks })).toThrow(
      /^Could not inspect priced round input$/,
    );
  });
});
