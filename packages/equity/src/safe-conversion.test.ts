import { describe, expect, it } from "vitest";

import type { ExactValue } from "./exact-value.ts";
import { convertSafes } from "./safe-conversion.ts";
import type { SafeConversionInput } from "./safe-conversion.ts";
import synthetic from "../test/golden/safe-conversion-synthetic.json";
import seriesA from "../test/golden/safe-published-series-a.json";
import seriesSeed from "../test/golden/safe-published-series-seed.json";

const scenario = {
  existingFullyDilutedShares: "100",
  round: {
    preMoneyValuation: "1000",
    poolIncreaseShares: "0",
    includeSafeConversions: false,
  },
  instruments: [],
  rounding: "floor",
  tieBreak: "cap",
} satisfies SafeConversionInput;

const instrument = {
  id: "first",
  purchaseAmount: "100",
  terms: { cap: null, discountRate: null },
  mfn: null,
} satisfies SafeConversionInput["instruments"][number];

const preMoney = {
  valuation: "1000",
  basis: "pre-money",
  poolIncreaseIncludedShares: "0",
} as const;
const postMoney = { ...preMoney, basis: "post-money" } as const;

function ratio(value: ExactValue) {
  return `${value.numerator}/${value.denominator}`;
}

function comparableResult(result: ReturnType<typeof convertSafes>) {
  return {
    ...result,
    fractionalConversionCapitalizationShares: ratio(
      result.fractionalConversionCapitalizationShares,
    ),
    roundPrice: ratio(result.roundPrice),
    conversions: result.conversions.map((grant) => ({
      ...grant,
      price: ratio(grant.price),
      capPrice: grant.capPrice === null ? null : ratio(grant.capPrice),
      unissuedFractionalShares: ratio(grant.unissuedFractionalShares),
    })),
  };
}

describe("published SAFE conversions", () => {
  it.each([seriesA, seriesSeed])(
    "reproduces $id from terms alone",
    ({ inputs, expected }) => {
      const existing = Object.values(inputs.capitalization).reduce(
        (sum, value) => sum + BigInt(value),
        0n,
      );
      const result = convertSafes({
        ...scenario,
        existingFullyDilutedShares: existing.toString(),
        round: {
          preMoneyValuation: inputs.financing.preMoneyValuationUsd,
          poolIncreaseShares: inputs.financing.poolIncreaseShares,
          includeSafeConversions: true,
        },
        instruments: Object.entries(inputs.safes).map(([id, terms]) => ({
          id,
          purchaseAmount: terms.purchaseUsd,
          terms: {
            cap: { ...postMoney, valuation: terms.postMoneyCapUsd },
            discountRate: null,
          },
          mfn: null,
        })),
      });

      const wholeCap = BigInt(
        expected.ownership.afterConversion.byParticipant.founders.split("/")[1],
      );
      expect(result.conversionCapitalizationShares).toBe(wholeCap);
      expect(result.roundCapitalizationShares).toBe(
        wholeCap + BigInt(inputs.financing.poolIncreaseShares),
      );
      expect(ratio(result.fractionalConversionCapitalizationShares)).toBe(
        expected.fractionalConversionCapitalizationShares,
      );
      expect(ratio(result.roundPrice)).toBe(expected.financing.roundPriceUsd);
      expect(result.conversions).toHaveLength(
        Object.keys(expected.safes).length,
      );
      for (const conversion of result.conversions) {
        const safe =
          expected.safes[conversion.id as keyof typeof expected.safes];
        expect(conversion.reason).toBe(safe.conversionBasis);
        expect(ratio(conversion.capPrice!)).toBe(safe.capPriceUsd);
        expect(ratio(conversion.price)).toBe(
          safe.conversionBasis === "cap"
            ? safe.capPriceUsd
            : expected.financing.roundPriceUsd,
        );
        expect(conversion.wholeShares.toString()).toBe(safe.wholeShares);
        expect(ratio(conversion.unissuedFractionalShares)).toBe(
          safe.unissuedFractionalShares,
        );
      }
    },
  );
});

describe("synthetic SAFE conversions", () => {
  it.each(synthetic)(
    "matches $id with unchanged inputs and stable ordering",
    ({ input, expected }) => {
      const typed = input as SafeConversionInput;
      const snapshot = structuredClone(input);
      const result = convertSafes(typed);
      expect(input).toEqual(snapshot);
      const reordered = convertSafes({
        ...typed,
        instruments: [...typed.instruments].reverse(),
      });
      expect(comparableResult(reordered)).toEqual(comparableResult(result));
      expect({
        fractionalConversionCapitalizationShares: ratio(
          result.fractionalConversionCapitalizationShares,
        ),
        conversionCapitalizationShares:
          result.conversionCapitalizationShares.toString(),
        roundCapitalizationShares: result.roundCapitalizationShares.toString(),
        roundPrice: ratio(result.roundPrice),
        conversions: result.conversions.map(
          ({ id, reason, price, wholeShares, unissuedFractionalShares }) => ({
            id,
            reason,
            price: ratio(price),
            wholeShares: wholeShares.toString(),
            unissuedFractionalShares: ratio(unissuedFractionalShares),
          }),
        ),
      }).toEqual(expected);
    },
  );
});

it("uses a discount over a higher cap, or a cheaper cap over the discount", () => {
  // A 20% discount on 10 gives 8. A cap of 600 gives 6 and a cap of 900 gives 9.
  const result = convertSafes({
    ...scenario,
    instruments: ["900", "600"].map((valuation) => ({
      ...instrument,
      id: valuation,
      terms: { cap: { ...preMoney, valuation }, discountRate: "0.20" },
    })),
  });
  expect(
    result.conversions.map((grant) => [
      grant.reason,
      ratio(grant.price),
      grant.wholeShares,
      ratio(grant.unissuedFractionalShares),
    ]),
  ).toEqual([
    ["cap", "6/1", 16n, "2/3"],
    ["discount", "8/1", 12n, "1/2"],
  ]);
});

it("replaces the original terms only when the MFN election adopts confirmed terms", () => {
  const terms = { cap: { ...preMoney, valuation: "400" }, discountRate: null };
  const result = convertSafes({
    ...scenario,
    rounding: "exact",
    instruments: [
      { ...instrument, id: "decline", mfn: { decision: "decline" } },
      { ...instrument, id: "adopt", mfn: { decision: "adopt", terms } },
    ],
  });
  expect(
    result.conversions.map((grant) => [
      grant.id,
      grant.mfnElection,
      grant.reason,
      grant.wholeShares,
    ]),
  ).toEqual([
    ["adopt", "adopt", "cap", 25n],
    ["decline", "decline", "round", 10n],
  ]);
});

it.each(["cap", "financing"] as const)(
  "applies the %s tie preference",
  (tieBreak) => {
    const result = convertSafes({
      ...scenario,
      tieBreak,
      instruments: [
        { ...instrument, terms: { cap: preMoney, discountRate: null } },
      ],
    });
    expect(result.conversions[0].reason).toBe(
      tieBreak === "cap" ? "cap" : "round",
    );
    expect(result.conversions[0].wholeShares).toBe(10n);
  },
);

it("prices an empty conversion at the fixed pool-adjusted capitalization", () => {
  const result = convertSafes({
    ...scenario,
    round: {
      ...scenario.round,
      poolIncreaseShares: "25",
      includeSafeConversions: true,
    },
  });
  expect(result.conversions).toEqual([]);
  expect(result.roundCapitalizationShares).toBe(125n);
  expect(ratio(result.roundPrice)).toBe("8/1");
});

it.each([
  {
    instrument: { ...instrument, purchaseAmount: "0" },
    message: "must be positive",
  },
  {
    instrument: { ...instrument, purchaseAmount: "1".repeat(129) },
    message: "digit or scale limit",
  },
  {
    instrument: { ...instrument, terms: { cap: null, discountRate: "1" } },
    message: "less than one",
  },
  {
    instrument: { ...instrument, terms: { cap: null, discountRate: "-0.20" } },
    message: "greater than zero",
  },
  {
    instrument: {
      ...instrument,
      terms: {
        cap: { ...preMoney, poolIncreaseIncludedShares: "1" },
        discountRate: null,
      },
    },
    message: "exceeds",
  },
  {
    instrument: {
      ...instrument,
      terms: { cap: { ...postMoney, valuation: "100" }, discountRate: null },
    },
    message: "infeasible ownership",
  },
])(
  "rejects invalid or infeasible instrument terms ($message)",
  ({ instrument, message }) => {
    expect(() =>
      convertSafes({ ...scenario, instruments: [instrument] }),
    ).toThrow(message);
  },
);

it("revisits the winning price as conversions increase the post-money cap basis", () => {
  // The initial round price of 10 beats 1100/100. The cap wins once
  // shares are added, at 220 * (100 + 25) / 1100 = 25 shares.
  const {
    conversions: [grant],
  } = convertSafes({
    ...scenario,
    rounding: "exact",
    instruments: [
      {
        ...instrument,
        purchaseAmount: "220",
        terms: { cap: { ...postMoney, valuation: "1100" }, discountRate: null },
      },
    ],
  });
  expect(grant.reason).toBe("cap");
  expect(ratio(grant.price)).toBe("44/5");
  expect(grant.wholeShares).toBe(25n);
});

it("rejects a collectively infeasible post-money conversion", () => {
  const instruments = ["first", "second"].map((id) => ({
    ...instrument,
    id,
    purchaseAmount: "600",
    terms: { cap: postMoney, discountRate: null },
  }));
  expect(() => convertSafes({ ...scenario, instruments })).toThrow(
    "infeasible ownership",
  );
});

it("rejects duplicate instruments and over-limit input", () => {
  expect(() =>
    convertSafes({ ...scenario, instruments: [instrument, instrument] }),
  ).toThrow("duplicate");
  expect(() =>
    convertSafes({
      ...scenario,
      instruments: Array.from({ length: 65 }, () => instrument),
    }),
  ).toThrow("scenario options");
});

it("uses the round, rounding and tie options captured before pricing", () => {
  let roundReads = 0;
  let roundingReads = 0;
  let tieBreakReads = 0;
  const input = {
    ...scenario,
    get round() {
      return {
        ...scenario.round,
        includeSafeConversions: roundReads++ !== 0,
      };
    },
    get rounding() {
      return roundingReads++ === 0 ? "floor" : "ceil";
    },
    get tieBreak() {
      return tieBreakReads++ === 0 ? "cap" : "financing";
    },
    instruments: [
      {
        ...instrument,
        purchaseAmount: "11",
        terms: { cap: preMoney, discountRate: null },
      },
    ],
  } as SafeConversionInput;
  const result = convertSafes(input);
  expect(result.roundCapitalizationShares).toBe(100n);
  expect(result.conversions[0].reason).toBe("cap");
  expect(result.conversions[0].wholeShares).toBe(1n);
  expect(ratio(result.conversions[0].unissuedFractionalShares)).toBe("1/10");
  expect([roundReads, roundingReads, tieBreakReads]).toEqual([1, 1, 1]);
});

it("captures the bounded list and each identifier once", () => {
  let listReads = 0;
  let idReads = 0;
  const initial = [
    { ...instrument, id: "second" },
    {
      ...instrument,
      get id() {
        return idReads++ === 0 ? "first" : (undefined as unknown as string);
      },
    },
  ];
  initial[Symbol.iterator] = () => {
    throw new Error("Unexpected iteration of the input array");
  };
  const result = convertSafes({
    ...scenario,
    get instruments() {
      return listReads++ === 0
        ? initial
        : Array.from({ length: 65 }, (_, index) => ({
            ...instrument,
            id: `extra-${index}`,
          }));
    },
  });
  expect(result.conversions.map((grant) => grant.id)).toEqual([
    "first",
    "second",
  ]);
  expect([listReads, idReads]).toEqual([1, 1]);
});

it("rejects a selective financing basis in an otherwise valid round", () => {
  const instruments = [instrument, { ...instrument, id: "second" }];
  const round = { ...scenario.round, includeSafeConversions: true };
  const input = { ...scenario, round, instruments };
  expect(
    convertSafes(input).conversions.map(({ wholeShares }) => wholeShares),
  ).toEqual([12n, 12n]);

  const selectiveRound = { ...round, conversionIds: ["first"] };
  expect(() => convertSafes({ ...input, round: selectiveRound })).toThrow(
    "Unsupported or missing SAFE round fields",
  );
});

it.each([
  {
    input: { ...scenario, financingConversionIds: ["first"] },
    message: "Unsupported or missing SAFE scenario fields",
  },
  {
    input: {
      ...scenario,
      instruments: [{ ...instrument, financingConversionExcluded: true }],
    },
    message: "Unsupported or missing SAFE instrument fields",
  },
])(
  "rejects extra scenario and instrument keys ($message)",
  ({ input, message }) => {
    expect(() => convertSafes(input)).toThrow(message);
  },
);

it("rejects inherited scenario, financing and instrument fields", () => {
  const input = {
    ...scenario,
    round: { ...scenario.round },
    instruments: [{ ...instrument }],
  };
  for (const [record, field, message] of [
    [input, "tieBreak", "SAFE scenario fields"],
    [input.round, "includeSafeConversions", "SAFE round fields"],
    [input.instruments[0], "id", "SAFE instrument fields"],
  ] as const) {
    const property = Object.getOwnPropertyDescriptor(record, field)!;
    Reflect.deleteProperty(record, field);
    Object.setPrototypeOf(record, Object.defineProperty({}, field, property));
    expect(() => convertSafes(input)).toThrow(message);
    Object.setPrototypeOf(record, Object.prototype);
    Object.defineProperty(record, field, property);
  }
});

it("rejects sparse and inherited instrument entries", () => {
  const instruments: SafeConversionInput["instruments"][number][] = [
    instrument,
  ];
  instruments.length = 2;
  expect(() => convertSafes({ ...scenario, instruments })).toThrow("own entry");

  Object.setPrototypeOf(instruments, { 1: { ...instrument, id: "second" } });
  expect(() => convertSafes({ ...scenario, instruments })).toThrow("own entry");
});

it("uses the captured MFN decision, cap basis and discount for adopted terms", () => {
  let decisionReads = 0;
  let basisReads = 0;
  let discountReads = 0;
  const mfn = {
    get decision() {
      return decisionReads++ === 0 ? "adopt" : "decline";
    },
    terms: {
      cap: {
        ...preMoney,
        valuation: "500",
        get basis() {
          return basisReads++ === 0 ? "pre-money" : "post-money";
        },
      },
      get discountRate() {
        return discountReads++ === 0 ? null : "0.9";
      },
    },
  } as SafeConversionInput["instruments"][number]["mfn"];
  const { conversions } = convertSafes({
    ...scenario,
    instruments: [{ ...instrument, mfn }],
  });
  expect(conversions[0].mfnElection).toBe("adopt");
  expect(conversions[0].reason).toBe("cap");
  expect(ratio(conversions[0].price)).toBe("5/1");
  expect(conversions[0].wholeShares).toBe(20n);
  expect([decisionReads, basisReads, discountReads]).toEqual([1, 1, 1]);
});

it.each([
  {},
  { decision: "adopt" },
  { decision: "decline", terms: instrument.terms },
  { decision: "adopt", terms: instrument.terms, extra: true },
])("rejects incomplete and conflicting MFN elections", (mfn) => {
  const invalid = { ...instrument, mfn } as unknown as typeof instrument;
  expect(() => convertSafes({ ...scenario, instruments: [invalid] })).toThrow(
    "MFN election",
  );
});

it("rejects an inherited MFN decision without reading it", () => {
  const mfn = {} as { decision: "decline" };
  Object.setPrototypeOf(mfn, {
    get decision() {
      throw new Error("Unexpected read of inherited election");
    },
  });
  expect(() =>
    convertSafes({ ...scenario, instruments: [{ ...instrument, mfn }] }),
  ).toThrow("Invalid SAFE MFN election");
});

it.each([
  {
    terms: {
      cap: { ...postMoney, conversionIds: ["first"] },
      discountRate: null,
    },
    message: "Unsupported or missing SAFE cap fields",
  },
  {
    terms: { cap: preMoney, discountRate: null, conversionTrigger: "sale" },
    message: "Unsupported or missing SAFE term fields",
  },
])(
  "rejects extra fields in original and adopted terms ($message)",
  ({ terms, message }) => {
    const adopted = { decision: "adopt", terms: instrument.terms } as const;
    for (const invalid of [
      { ...instrument, terms },
      { ...instrument, terms, mfn: adopted },
      { ...instrument, mfn: { ...adopted, terms } },
    ]) {
      expect(() =>
        convertSafes({ ...scenario, instruments: [invalid] }),
      ).toThrow(message);
    }
  },
);

it("rejects unsupported cap definitions even when an MFN election replaces them", () => {
  const invalid = {
    ...instrument,
    terms: {
      cap: { ...preMoney, basis: "selective-conversions" },
      discountRate: null,
    },
    mfn: { decision: "adopt", terms: instrument.terms },
  } as unknown as typeof instrument;
  expect(() => convertSafes({ ...scenario, instruments: [invalid] })).toThrow(
    "Unknown SAFE cap basis",
  );
});

it("rejects fractional capitalization and fractional grants in exact mode", () => {
  expect(() =>
    convertSafes({ ...scenario, existingFullyDilutedShares: "10.5" }),
  ).toThrow("requested scale");
  expect(() =>
    convertSafes({
      ...scenario,
      rounding: "exact",
      instruments: [{ ...instrument, purchaseAmount: "1" }],
    }),
  ).toThrow("requested scale");
});

it("rejects a feasible whole-share conversion beyond the step limit", () => {
  // x = 0.4995(1 + x) + 0.4995(2 + x) gives 1498.5 shares before rounding.
  // The initial floors total 1498 and re-quoting loses one share per step
  // down to the greatest consistent total of 998 shares.
  const instruments = ["0", "1"].map((poolIncreaseIncludedShares) => ({
    ...instrument,
    id: poolIncreaseIncludedShares,
    purchaseAmount: "499.5",
    terms: {
      cap: { ...postMoney, poolIncreaseIncludedShares },
      discountRate: null,
    },
  }));
  expect(() =>
    convertSafes({
      ...scenario,
      existingFullyDilutedShares: "1",
      round: { ...scenario.round, poolIncreaseShares: "1" },
      instruments,
    }),
  ).toThrow(
    "SAFE whole-share conversion did not converge within the step limit",
  );
});
