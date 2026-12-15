import { describe, expect, it, vi } from "vitest";
import classGolden from "../test/golden/class-history.json";
import golden from "../test/golden/conversion-basis.json";
import {
  buildConversionBasis,
  summarizeConversionBasis,
} from "./conversion-basis.ts";
import type { ExactValue } from "./exact-value.ts";
import { replayStock } from "./stock-replay.ts";

const formation = "2024-02-29";
const adjustmentDay = "2024-03-01";
const splitDay = "2024-03-02";
const [issuer, common, preferred] = classGolden.records;
const otherCommon = { ...common, id: "other-common" };
const holder = {
  id: "holder",
  object_type: "STAKEHOLDER",
  stakeholder_type: "INSTITUTION",
  name: { legal_name: "Fictional Basis Holder" },
};
const price = { amount: "1", currency: "USD" };

function issuance(id: string, stockClassId: string, quantity = "1") {
  return {
    id: `issue-${id}`,
    object_type: "TX_STOCK_ISSUANCE",
    security_id: id,
    custom_id: `certificate-${id}`,
    date: formation,
    stakeholder_id: holder.id,
    stock_class_id: stockClassId,
    quantity,
    share_price: price,
    security_law_exemptions: [],
    stock_legend_ids: [],
  };
}

function ratio(numerator: string, denominator: string, rounding_type: string) {
  return {
    type: "RATIO_CONVERSION",
    ratio: { numerator, denominator },
    conversion_price: price,
    rounding_type,
  };
}

function right(target?: string, denominator = "2") {
  return {
    type: "STOCK_CLASS_CONVERSION_RIGHT",
    ...(target === undefined
      ? { converts_to_future_round: true }
      : { converts_to_stock_class_id: target }),
    conversion_mechanism: ratio("1", denominator, "CEILING"),
  };
}

function adjustment(id: string, numerator: string, denominator: string) {
  return {
    id,
    date: adjustmentDay,
    object_type: "TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT",
    stock_class_id: "preferred",
    new_ratio_conversion_mechanism: ratio(numerator, denominator, "NORMAL"),
  };
}

function replay(records: readonly unknown[], asOf = splitDay) {
  const stock = replayStock(records, asOf);
  if (!stock.ok) throw new Error(stock.code);
  return stock.value;
}

function fraction(value: ExactValue) {
  return `${value.numerator}/${value.denominator}`;
}

describe("as-converted reporting basis", () => {
  it("matches independently derived fractional totals, dated terms, splits and original units", () => {
    const records = [
      issuer,
      common,
      preferred,
      holder,
      ...golden.positions.map(({ id, stockClassId, shares }) =>
        issuance(id, stockClassId, shares),
      ),
      ...golden.adjustments.map(({ id, numerator, denominator }) =>
        adjustment(id, numerator, denominator),
      ),
      ...golden.splits.map(({ id, stockClassId, numerator, denominator }) => ({
        id,
        date: splitDay,
        object_type: "TX_STOCK_CLASS_SPLIT",
        stock_class_id: stockClassId,
        split_ratio: { numerator, denominator },
      })),
    ];
    const original = structuredClone(records);
    for (const order of [records, [...records].reverse()]) {
      for (const expected of golden.expected) {
        const stock = replay(order, expected.asOf);
        const basis = buildConversionBasis(stock);
        expect(basis.asOf).toBe(expected.asOf);
        expect(
          basis.positions.map(({ position }) => position.securityId),
        ).toEqual(golden.positions.map(({ id }) => id));
        for (const [index, row] of basis.positions.entries()) {
          const { position, quantity } = row;
          const source = golden.positions[index];
          expect(position).toBe(stock.positions[index]);
          expect(position.issuance.quantity).toBe(source.shares);
          expect(position.issuance.id).toBe(`issue-${source.id}`);
          if (quantity.kind !== "known") throw new Error(quantity.reason);
          expect(quantity.basisClassId).toBe("common");
          expect(quantity.stockClassId).toBe(source.stockClassId);
          if (source.stockClassId === "common") {
            expect(quantity.shares).toBe(BigInt(expected.nativeShares));
            expect(fraction(quantity.equivalent)).toBe(
              `${expected.nativeShares}/1`,
            );
            expect(quantity.mechanism).toBeUndefined();
          } else {
            expect(quantity.shares).toBe(
              BigInt(expected.preferredSharesPerPosition),
            );
            expect(fraction(quantity.equivalent)).toBe(
              expected.preferredEquivalentPerPosition,
            );
            expect(quantity.roundedShares).toBe(
              BigInt(expected.preferredRoundedPerPosition),
            );
            expect(quantity.mechanism).toMatchObject({
              sourceId: expected.ratioSourceId,
              effectiveDate: expected.ratioEffectiveDate ?? undefined,
              rounding: expected.rounding,
            });
          }
          expect(Object.isFrozen(position)).toBe(true);
          expect(Object.isFrozen(quantity)).toBe(true);
        }
        expect(basis.total).toMatchObject({
          kind: "complete",
          basisClassId: "common",
        });
        if (basis.total.kind !== "complete") throw new Error(basis.total.kind);
        expect(fraction(basis.total.equivalent)).toBe(expected.total);
      }
    }
    expect(records).toEqual(original);
  });

  it("keeps distinct common units separate and suppresses the total when a rate is unresolved", () => {
    const unresolved = {
      ...preferred,
      id: "unresolved",
      conversion_rights: [right()],
    };
    const basis = buildConversionBasis(
      replay([
        issuer,
        common,
        preferred,
        { ...otherCommon, conversion_rights: [right("common")] },
        unresolved,
        holder,
        issuance("one", "common"),
        issuance("two", "other-common"),
        issuance("three", "preferred"),
        issuance("four", "unresolved"),
      ]),
    );
    expect(basis.total).toEqual({
      kind: "unavailable",
      problems: ["unresolved-quantities", "incompatible-bases"],
      basisClassIds: ["common", "other-common"],
      unresolvedQuantityCount: 1,
    });
    expect(basis.quantityForClass("preferred", 1n)).toMatchObject({
      kind: "known",
      basisClassId: "common",
    });
    expect(basis.quantityForClass("unresolved", 7n)).toEqual({
      kind: "unavailable",
      reason: "target-unspecified",
      stockClassId: "unresolved",
      shares: 7n,
    });
  });

  it.each([
    { rights: [], reason: "no-explicit-right" },
    { rights: [right(), right()], reason: "target-unspecified" },
    {
      rights: [right("common"), right("other-common")],
      reason: "ambiguous-target",
    },
    { rights: [right("common"), right("common")], reason: "ambiguous-right" },
    { rights: [right("other-preferred")], reason: "target-not-common" },
    { rights: [right("future-common")], reason: "target-unavailable" },
    {
      rights: [right("common"), right()],
      adjustments: [adjustment("change", "2", "1")],
      reason: "ambiguous-adjustment",
    },
  ])(
    "reports $reason without guessing a rate",
    ({ rights, adjustments = [], reason }) => {
      const basis = buildConversionBasis(
        replay([
          issuer,
          common,
          otherCommon,
          holder,
          {
            ...otherCommon,
            id: "future-common",
            board_approval_date: "2024-03-03",
          },
          { ...preferred, id: "other-preferred" },
          { ...preferred, conversion_rights: rights },
          issuance("held", "preferred"),
          ...adjustments,
        ]),
      );
      expect(basis.positions[0].quantity).toMatchObject({
        kind: "unavailable",
        reason,
        stockClassId: "preferred",
        shares: 1n,
      });
      expect(basis.positions[0].quantity).not.toHaveProperty("equivalent");
      expect(basis.total).toMatchObject({
        kind: "unavailable",
        problems: ["unresolved-quantities"],
      });
    },
  );

  it("uses an explicit common target without guessing an unnamed future target", () => {
    const basis = buildConversionBasis(
      replay([
        issuer,
        common,
        otherCommon,
        { ...preferred, conversion_rights: [right(), right("other-common")] },
      ]),
    );
    expect(basis.total).toEqual({ kind: "empty" });
    const quantity = basis.quantityForClass("preferred", 1n);
    expect(quantity).toMatchObject({
      kind: "known",
      basisClassId: "other-common",
      roundedShares: 1n,
    });
    if (quantity.kind !== "known") throw new Error(quantity.reason);
    expect(fraction(quantity.equivalent)).toBe("1/2");
    expect(basis.quantityForClass("missing", 1n)).toMatchObject({
      kind: "unavailable",
      reason: "source-unavailable",
    });
    expect(basis.quantityForClass("common", -1n)).toMatchObject({
      kind: "unavailable",
      reason: "invalid-quantity",
    });
    expect(basis.quantityForClass("preferred", 0n)).toMatchObject({
      kind: "known",
      roundedShares: 0n,
    });
  });

  it("resolves terms once per used class for positions and subsequent instrument quantities", () => {
    const stock = replay([
      issuer,
      common,
      preferred,
      holder,
      {
        ...preferred,
        id: "duplicate",
        conversion_rights: [right("common"), right("common")],
      },
      issuance("one", "preferred"),
      issuance("two", "preferred"),
    ]);
    const conversionAt = vi.fn(stock.history.conversionAt);
    const basis = buildConversionBasis({
      ...stock,
      history: { ...stock.history, conversionAt },
    });
    for (let index = 0; index < 50; index++) {
      basis.quantityForClass("preferred", BigInt(index));
      basis.quantityForClass("duplicate", BigInt(index));
      basis.quantityForClass(`unknown-${index}`, 1n);
    }
    expect(conversionAt.mock.calls).toEqual([
      ["preferred", "common"],
      ["duplicate", "common"],
    ]);
    const fullyDiluted = summarizeConversionBasis([
      ...basis.positions.map(({ quantity }) => quantity),
      basis.quantityForClass("preferred", 1n),
    ]);
    if (fullyDiluted.kind !== "complete") throw new Error(fullyDiluted.kind);
    expect(fraction(fullyDiluted.equivalent)).toBe("9/2");
  });

  it.each([1n, 2n])(
    "sums complementary entitlements across security and quantity orders with denominator factor %s",
    (factor) => {
      const denominators = [
        3n ** 250n,
        5n ** 170n,
        7n ** 140n,
        11n ** 115n,
        13n ** 107n,
      ];
      const pairs = denominators.map((denominator, index) => [
        {
          stockClassId: `reciprocal-${index}`,
          denominator,
          shares: 1n,
        },
        {
          stockClassId: `complement-${index}`,
          denominator: denominator * factor,
          shares: denominator - factor,
        },
      ]);
      const classes = pairs.flat().map(({ stockClassId, denominator }) => ({
        ...preferred,
        id: stockClassId,
        conversion_rights: [right("common", denominator.toString())],
      }));
      const paired = pairs.flat();
      const separated = [
        ...pairs.map(([first]) => first),
        ...pairs.map(([, second]) => second),
      ];

      // The five reciprocals alone have a denominator wider than 512 digits.
      // Each whole pair sums to 1/factor, even across different denominators.
      for (const order of [paired, separated, [...separated].reverse()]) {
        const stock = replay([
          issuer,
          common,
          holder,
          ...classes,
          ...order.map(({ stockClassId, shares }, index) =>
            issuance(
              `security-${String(index).padStart(2, "0")}`,
              stockClassId,
              shares.toString(),
            ),
          ),
        ]);
        const basis = buildConversionBasis(stock);
        expect(
          basis.positions.map(({ position }) => position.stockClassId),
        ).toEqual(order.map(({ stockClassId }) => stockClassId));
        const quantities = order.map(({ stockClassId, shares }) =>
          basis.quantityForClass(stockClassId, shares),
        );
        const totals = [basis.total, summarizeConversionBasis(quantities)];
        for (const total of totals) {
          if (total.kind !== "complete") throw new Error(total.kind);
          expect(total.basisClassId).toBe("common");
          expect(fraction(total.equivalent)).toBe(`5/${factor}`);
        }
      }
    },
  );

  it("reports arithmetic limits on both individual quantities and otherwise compatible totals", () => {
    const powers = [
      2n ** 400n,
      3n ** 250n,
      5n ** 170n,
      7n ** 140n,
      11n ** 115n,
    ];
    const classes = powers.map((denominator, index) => ({
      ...preferred,
      id: `prime-${index}`,
      conversion_rights: [right("common", denominator.toString())],
    }));
    const basis = buildConversionBasis(replay([issuer, common, ...classes]));
    expect(basis.quantityForClass("common", 10n ** 512n)).toMatchObject({
      kind: "unavailable",
      reason: "numeric-limit",
    });
    const large = basis.quantityForClass("common", 10n ** 512n - 1n);
    expect(large.kind).toBe("known");
    expect(summarizeConversionBasis([large, large])).toEqual({
      kind: "unavailable",
      problems: ["numeric-limit"],
      basisClassIds: ["common"],
      unresolvedQuantityCount: 0,
    });
    // Five pairwise coprime prime powers sum to a reduced denominator with over 512 digits.
    const quantities = classes.map(({ id }) => basis.quantityForClass(id, 1n));
    expect(quantities.every(({ kind }) => kind === "known")).toBe(true);
    expect(summarizeConversionBasis(quantities)).toEqual({
      kind: "unavailable",
      problems: ["numeric-limit"],
      basisClassIds: ["common"],
      unresolvedQuantityCount: 0,
    });
  });

  it("bounds the common denominator before final reduction", () => {
    const lowPrimes = [3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47];
    const middlePrimes = [53, 59, 61, 67, 71, 73, 79, 83, 89, 97];
    const highPrimes = [101, 103, 107, 109, 113, 127, 131, 137, 139, 149, 151];
    const primes = [...lowPrimes, ...middlePrimes, ...highPrimes];
    const fractions = primes.flatMap((prime, index) => {
      const base = BigInt(prime);
      let denominator = base;
      while (denominator < 10n ** 119n) denominator *= base;
      return [
        { id: `fraction-${index}`, denominator, shares: 1n },
        {
          id: `complement-${index}`,
          denominator: 2n * denominator,
          shares: denominator - 2n,
        },
      ];
    });
    const classes = fractions.map(({ id, denominator }) => ({
      ...preferred,
      id,
      conversion_rights: [right("common", denominator.toString())],
    }));
    const basis = buildConversionBasis(replay([issuer, common, ...classes]));
    const quantities = fractions.map(({ id, shares }) =>
      basis.quantityForClass(id, shares),
    );
    expect(quantities.every(({ kind }) => kind === "known")).toBe(true);
    // Each pair sums to 1/2, but the common denominator exceeds 4,096 digits.
    for (const order of [quantities, [...quantities].reverse()]) {
      expect(summarizeConversionBasis(order)).toEqual({
        kind: "unavailable",
        problems: ["numeric-limit"],
        basisClassIds: ["common"],
        unresolvedQuantityCount: 0,
      });
    }
  });

  it("keeps missing named OCF targets behind the validated replay boundary", () => {
    expect(
      replayStock(
        [issuer, { ...preferred, conversion_rights: [right("missing")] }],
        formation,
      ),
    ).toMatchObject({
      ok: false,
      code: "missing_reference",
    });
  });
});
