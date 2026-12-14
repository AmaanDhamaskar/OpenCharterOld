import { describe, expect, it } from "vitest";

import goldenCases from "../test/golden/note-conversions.json";
import roundPriceCases from "../test/golden/note-round-prices.json";
import { ExactValue } from "./exact-value.ts";
import { convertNote, type NoteConversionInput } from "./note-conversion.ts";
import { priceRound } from "./priced-round.ts";

const base = {
  principal: { amount: "36000", currency: "USD" },
  annualRate: "0.01",
  accrualStart: "2024-02-29",
  conversionDate: "2024-03-31",
  dayCount: { convention: "ACTUAL_360" },
  accrual: { method: "SIMPLE" },
  interestTreatment: "convert",
  roundPrice: { amount: "1", currency: "USD" },
  cap: null,
  discountRate: null,
  priceChoice: "round",
  shareRounding: "floor",
} as const satisfies NoteConversionInput;

function ratio(value: ExactValue): string {
  return `${value.numerator}/${value.denominator}`;
}

describe("note conversion golden cases", () => {
  it.each(goldenCases)("$name", ({ input, expected }) => {
    // JSON imports widen literal strings. The calculator still validates the fixture's terms.
    const terms = {
      ...input,
      cap: input.cap && {
        ...input.cap,
        capitalizationShares: BigInt(input.cap.capitalizationShares),
      },
    } as NoteConversionInput;
    const result = convertNote(terms);

    expect({
      accruedInterest: ratio(result.accruedInterest.amount),
      unconvertedInterest: ratio(result.unconvertedInterest.amount),
      conversionBasis: ratio(result.conversionBasis.amount),
      conversionPrice: ratio(result.conversionPrice.amount),
      priceSources: result.priceSources,
      exactShares: ratio(result.exactShares),
      shares: result.shares.toString(),
      shareResidual: ratio(result.shareResidual.amount),
      moneyResidual: ratio(result.moneyResidual.amount),
    }).toEqual(expected);

    for (const money of [
      result.accruedInterest,
      result.unconvertedInterest,
      result.conversionBasis,
      result.conversionPrice,
      result.moneyResidual,
    ]) {
      expect(money.currency).toBe(terms.principal.currency);
    }
    expect(result.conversionPrice.per).toBe("share");
    expect(result.shareResidual.unit).toBe("shares");
    expect(
      result.shareResidual.amount
        .multiply(result.conversionPrice.amount)
        .compare(result.moneyResidual.amount),
    ).toBe(0);
  });
});

describe("priced round to note conversion golden cases", () => {
  it.each(roundPriceCases)(
    "$name",
    ({ round, note, expected, roundedFirst }) => {
      // JSON imports widen literal strings. Both calculators still validate the terms.
      const { price } = priceRound({
        classId: "series-fixture",
        pricingShares: BigInt(round.pricingShares),
        baseCash: round.baseCash,
        valuation: round.valuation as Parameters<
          typeof priceRound
        >[0]["valuation"],
        checks: [{ holderId: "holder-fixture", cash: round.baseCash }],
      });
      const terms = {
        ...base,
        ...note,
        annualRate: "0",
        cap: note.cap && {
          ...note.cap,
          capitalizationShares: BigInt(note.cap.capitalizationShares),
        },
        roundPrice: { amount: price, currency: round.currency },
      } as NoteConversionInput;
      const result = convertNote(terms);
      expect({
        roundPrice: ratio(price),
        conversionPrice: ratio(result.conversionPrice.amount),
        priceSources: result.priceSources,
        exactShares: ratio(result.exactShares),
        shares: result.shares.toString(),
        shareResidual: ratio(result.shareResidual.amount),
        moneyResidual: ratio(result.moneyResidual.amount),
      }).toEqual(expected);
      expect(result.conversionPrice.currency).toBe(round.currency);
      expect(result.moneyResidual.currency).toBe(round.currency);

      const roundedPrice = price.format(2, "half-even");
      expect(roundedPrice).toBe(roundedFirst.price);
      const rounded = convertNote({
        ...terms,
        roundPrice: { amount: roundedPrice, currency: round.currency },
      });
      expect(rounded.shares.toString()).toBe(roundedFirst.shares);
      expect(rounded.priceSources).toEqual(roundedFirst.priceSources);
    },
  );
});

describe("convertNote", () => {
  it.each([
    ["30E/360", 31n],
    ["30/360 Bond Basis", 32n],
  ] as const)(
    "requires the named 30/360 convention for February to March using %s",
    (variant, days) => {
      const result = convertNote({
        ...base,
        dayCount: { convention: "30_360", variant },
      });
      expect(result.accruedInterest.amount.round(0, "exact")).toBe(days);
    },
  );

  it("accrues zero interest from January 30 to January 31 under Bond Basis", () => {
    const result = convertNote({
      ...base,
      accrualStart: "2024-01-30",
      conversionDate: "2024-01-31",
      dayCount: { convention: "30_360", variant: "30/360 Bond Basis" },
    });
    expect(ratio(result.accruedInterest.amount)).toBe("0/1");
    expect(result.shares).toBe(36000n);
  });

  it.each([
    ["0001-02-28", "0001-03-01", 1n],
    ["1900-02-28", "1900-03-01", 1n],
    ["1999-12-31", "2000-01-01", 1n],
    ["2000-02-28", "2000-03-01", 2n],
    ["9999-12-30", "9999-12-31", 1n],
  ] as const)(
    "counts civil days from %s to %s",
    (accrualStart, conversionDate, days) => {
      const result = convertNote({ ...base, accrualStart, conversionDate });
      expect(result.accruedInterest.amount.round(0, "exact")).toBe(days);
    },
  );

  it("preserves exact decimal spellings and permits repeated evaluation of frozen terms", () => {
    const input = Object.freeze({
      ...base,
      principal: Object.freeze({
        amount: "09007199254740993.1250",
        currency: "USD",
      }),
      annualRate: "0.000",
      roundPrice: Object.freeze({ amount: "0.1250", currency: "USD" }),
      accrual: Object.freeze({
        method: "COMPOUNDING",
        capitalizationDates: Object.freeze([]),
      } as const),
      shareRounding: "exact",
    } as const);
    const first = convertNote(input);
    const second = convertNote(input);

    expect(first.shares).toBe(72057594037927945n);
    expect(second.shares).toBe(first.shares);
    expect(ratio(second.conversionBasis.amount)).toBe("72057594037927945/8");
    expect(input.principal.amount).toBe("09007199254740993.1250");
    expect(input.roundPrice.amount).toBe("0.1250");
  });

  it("uses the same simple formula when the confirmed compound schedule is empty", () => {
    const result = convertNote({
      ...base,
      accrual: { method: "COMPOUNDING", capitalizationDates: [] },
    });
    expect(ratio(result.accruedInterest.amount)).toBe("31/1");
  });

  it("reports all eligible sources when zero discount and the cap match the round price", () => {
    const result = convertNote({
      ...base,
      cap: {
        valuation: { amount: "7", currency: "USD" },
        capitalizationShares: 7n,
      },
      discountRate: "0",
      priceChoice: "lowest",
    });
    expect(result.priceSources).toEqual(["round", "cap", "discount"]);
  });

  it.each([
    "0000-12-31",
    "1900-02-29",
    "2024-04-31",
    "2024-00-01",
    "2024-13-01",
    "2024-03-00",
    "2024-3-01",
    "2024-03-01T00:00:00Z",
  ])("rejects the invalid civil date %s", (conversionDate) => {
    expect(() => convertNote({ ...base, conversionDate })).toThrow(
      /civil date/,
    );
  });

  it("uses civil ordering even when 30E/360 gives zero elapsed days", () => {
    expect(() =>
      convertNote({
        ...base,
        accrualStart: "2024-01-31",
        conversionDate: "2024-01-30",
        dayCount: { convention: "30_360", variant: "30E/360" },
      }),
    ).toThrow("Conversion date precedes accrual start");
  });

  const capitalization = {
    valuation: { amount: "4", currency: "USD" },
    capitalizationShares: 1n,
  };
  const compound = (capitalizationDates: readonly string[]) => ({
    method: "COMPOUNDING" as const,
    capitalizationDates,
  });

  it.each([ExactValue.fromRatio(0n, 3n), ExactValue.fromRatio(2n, -3n)])(
    "rejects a nonpositive exact financing price even when the cap is selected",
    (amount) => {
      expect(() =>
        convertNote({
          ...base,
          cap: capitalization,
          priceChoice: "cap",
          roundPrice: { amount, currency: "USD" },
        }),
      ).toThrow(/must be positive/);
    },
  );

  it.each([
    { numerator: 2n, denominator: 3n },
    { numerator: 2n, denominator: 0n },
    Object.create(ExactValue.prototype),
    new Proxy(ExactValue.fromRatio(2n, 3n), {
      get() {
        throw new Error("Unexpected property read");
      },
    }),
    0.67,
    2n,
    null,
    undefined,
  ])(
    "rejects malformed or unbranded exact prices (case %#)",
    (amount: unknown) => {
      expect(() =>
        convertNote({
          ...base,
          cap: capitalization,
          priceChoice: "cap",
          roundPrice: {
            amount,
            currency: "USD",
          } as NoteConversionInput["roundPrice"],
        }),
      ).toThrow(/^Round price must be a decimal string or an ExactValue$/);
    },
  );

  it.each(["EUR", "usd", undefined])(
    "requires explicit matching currency for an exact financing price (case %#)",
    (currency) => {
      const roundPrice = { amount: ExactValue.fromRatio(2n, 3n) };
      const input = {
        ...base,
        cap: capitalization,
        priceChoice: "cap",
        roundPrice: (currency === undefined
          ? roundPrice
          : { ...roundPrice, currency }) as NoteConversionInput["roundPrice"],
      } as const;
      expect(() => convertNote(input)).toThrow(
        /^Note amounts must use one currency$/,
      );
    },
  );

  it.each(["principal", "cap", "annualRate", "discountRate"] as const)(
    "retains decimal-only input for %s",
    (key) => {
      const amount = ExactValue.fromRatio(2n, 3n);
      const value = {
        principal: { amount, currency: "USD" },
        cap: { ...capitalization, valuation: { amount, currency: "USD" } },
        annualRate: amount,
        discountRate: amount,
      }[key];
      expect(() => convertNote({ ...base, [key]: value })).toThrow(
        /^Expected a decimal string$/,
      );
    },
  );

  it("reads the round price and currency once from own data descriptors", () => {
    const reads: PropertyKey[] = [];
    const roundPrice = new Proxy(
      { amount: ExactValue.fromRatio(2n, 3n), currency: "USD" },
      {
        get() {
          throw new Error("Unexpected property read");
        },
        getOwnPropertyDescriptor(target, key) {
          if (reads.includes(key)) {
            throw new Error("Repeated price read");
          }
          reads.push(key);
          return Reflect.getOwnPropertyDescriptor(target, key);
        },
      },
    );
    const input = new Proxy(
      { ...base, roundPrice },
      {
        get() {
          throw new Error("Unexpected property read");
        },
      },
    );
    expect(ratio(convertNote(input).conversionPrice.amount)).toBe("2/3");
    expect(reads).toEqual(["amount", "currency"]);
  });

  it("never invokes accessors on the round price", () => {
    const roundPrice = {
      get amount(): ExactValue {
        throw new Error("Unexpected property read");
      },
      currency: "USD",
    };
    expect(() => convertNote({ ...base, roundPrice })).toThrow(
      /^Round price must contain only data properties$/,
    );
  });

  it("uses a fixed diagnostic when term inspection fails", () => {
    const roundPrice = new Proxy(
      { ...base.roundPrice },
      {
        getOwnPropertyDescriptor() {
          throw new Error("Unexpected fixture payload");
        },
      },
    );
    expect(() => convertNote({ ...base, roundPrice })).toThrow(
      /^Could not inspect note conversion terms$/,
    );
  });

  it("reads a compound schedule from its own data descriptors", () => {
    const capitalizationDates = new Proxy(["2024-03-01"], {
      get() {
        throw new Error("Unexpected property read");
      },
    });
    const result = convertNote({
      ...base,
      accrual: compound(capitalizationDates),
    });
    expect(ratio(result.accruedInterest.amount)).toBe("37201/1200");
  });

  it("rejects prior payments supplied with the conversion terms", () => {
    const input = {
      ...base,
      priorPayments: [{ amount: "50", currency: "USD" }],
    };
    expect(() => convertNote(input)).toThrow(
      "Note conversion input contains an unsupported field",
    );
  });

  it.each([
    [
      "principal",
      { ...base.principal, originalIssueDiscount: "0.1" },
      /Principal.*unsupported field/,
    ],
    [
      "roundPrice",
      { ...base.roundPrice, per: "unit" },
      /Round price.*unsupported field/,
    ],
    [
      "cap",
      { ...capitalization, basis: "post-money" },
      /Cap.*unsupported field/,
    ],
    [
      "cap",
      {
        ...capitalization,
        valuation: { ...capitalization.valuation, asOf: "2024-03-01" },
      },
      /Cap valuation.*unsupported field/,
    ],
    [
      "dayCount",
      { ...base.dayCount, includeStart: true },
      /Day count.*unsupported field/,
    ],
    [
      "dayCount",
      { convention: "ACTUAL_365", variant: "30E/360" },
      /variant requires 30_360/,
    ],
    [
      "dayCount",
      { convention: "ACTUAL_360", variant: undefined },
      /variant requires 30_360/,
    ],
    [
      "accrual",
      { ...base.accrual, capitalizationDates: ["2024-03-01"] },
      /dates require COMPOUNDING/,
    ],
    [
      "accrual",
      { ...base.accrual, capitalizationDates: undefined },
      /dates require COMPOUNDING/,
    ],
    [
      "accrual",
      { ...compound([]), interestRounding: "floor" },
      /Accrual.*unsupported field/,
    ],
  ] as const)(
    "rejects unsupported terms on %s (case %#)",
    (key, value, message) => {
      expect(() => convertNote({ ...base, [key]: value })).toThrow(message);
    },
  );

  it("rejects hidden and inherited terms", () => {
    const hidden = Object.defineProperty({ ...base }, "priorPayments", {
      value: [],
    });
    const symbol = { ...base, [Symbol("priorPayments")]: [] };
    const inherited = Object.setPrototypeOf(
      { ...base.accrual },
      { capitalizationDates: [] },
    );
    expect(() => convertNote(hidden)).toThrow(/unsupported field/);
    expect(() => convertNote(symbol)).toThrow(/unsupported field/);
    expect(() => convertNote({ ...base, accrual: inherited })).toThrow(
      /Accrual must be a plain object/,
    );
  });

  it("rejects accessor properties before reading terms", () => {
    const input = {
      ...base,
      get annualRate(): string {
        throw new Error("Getter ran");
      },
    };
    expect(() => convertNote(input)).toThrow(
      /must contain only data properties/,
    );
  });

  it("rejects capitalization schedules with extra fields or missing entries", () => {
    const withExtraField = Object.assign(["2024-03-01"], {
      interval: "monthly",
    });
    const withHole = Array<string>(1);
    for (const capitalizationDates of [withExtraField, withHole]) {
      const input = {
        ...base,
        accrual: { method: "COMPOUNDING", capitalizationDates },
      } as const;
      expect(() => convertNote(input)).toThrow(/only date entries/);
    }
  });

  it.each([
    ["roundPrice", { amount: "1", currency: "EUR" }, /one currency/],
    [
      "cap",
      { ...capitalization, valuation: { amount: "4", currency: "GBP" } },
      /one currency/,
    ],
    ["principal", { amount: "1", currency: "usd" }, /currency code/],
    ["principal", { amount: "-1", currency: "USD" }, /must be positive/],
    ["principal", { amount: "0", currency: "USD" }, /must be positive/],
    ["roundPrice", { amount: "0", currency: "USD" }, /must be positive/],
    ["annualRate", "-0.1", /nonnegative/],
    ["annualRate", 0.1, /decimal string/],
    ["annualRate", "1".repeat(131), /length limit/],
    [
      "cap",
      { ...capitalization, valuation: { amount: "-1", currency: "USD" } },
      /must be positive/,
    ],
    [
      "cap",
      { ...capitalization, capitalizationShares: 0n },
      /positive whole share/,
    ],
    [
      "cap",
      { ...capitalization, capitalizationShares: "0.5" },
      /positive whole share/,
    ],
    [
      "cap",
      { ...capitalization, capitalizationShares: 10n ** 512n },
      /digit limit/,
    ],
    ["discountRate", "-0.01", /below one/],
    ["discountRate", "1", /below one/],
    ["discountRate", undefined, /decimal string/],
    ["cap", undefined, /one currency/],
    ["priceChoice", "cap", /missing its terms/],
    ["priceChoice", "discount", /missing its terms/],
    ["priceChoice", undefined, /price choice/],
    ["dayCount", { convention: "ACTUAL_ACTUAL" }, /day-count/],
    ["dayCount", { convention: "30_360" }, /variant/],
    ["accrual", { method: "CONTINUOUS" }, /accrual method/],
    ["accrual", { method: "COMPOUNDING" }, /bounded list/],
    [
      "accrual",
      compound(Array.from({ length: 121 }, () => "2024-03-01")),
      /bounded list/,
    ],
    ["accrual", compound(["2024-03-03", "2024-03-01"]), /must increase/],
    ["accrual", compound(["2024-03-01", "2024-03-01"]), /must increase/],
    ["accrual", compound(["2024-02-29"]), /must increase/],
    ["accrual", compound(["2024-03-31"]), /must increase/],
    ["interestTreatment", undefined, /interest treatment/],
    ["shareRounding", undefined, /rounding mode/],
  ] as const)("rejects invalid %s (case %#)", (key, value, message) => {
    expect(() => convertNote({ ...base, [key]: value })).toThrow(message);
  });

  it("rejects fractional share entitlements in exact mode", () => {
    expect(() =>
      convertNote({
        ...base,
        roundPrice: { amount: "2", currency: "USD" },
        shareRounding: "exact",
      }),
    ).toThrow(/not representable/);
  });
});
