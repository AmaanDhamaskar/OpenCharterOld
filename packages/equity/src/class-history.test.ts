import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import golden from "../test/golden/class-history.json";
import { buildClassHistory } from "./class-history.ts";
import type { ClassHistoryCutoff } from "./class-history.ts";
import { ExactValue } from "./exact-value.ts";

const day = "2024-03-01";
const later = "2024-03-02";
const formation = "2024-02-29";
const [issuer, common, preferred] = golden.records;
const another = { ...common, id: "another", board_approval_date: later };

function ratio(
  numerator: string,
  denominator: string,
  rounding_type = "CEILING",
) {
  return {
    type: "RATIO_CONVERSION",
    ratio: { numerator, denominator },
    conversion_price: { amount: "1", currency: "USD" },
    rounding_type,
  };
}

function right(target: string | undefined, numerator = "2", future = false) {
  return {
    type: "STOCK_CLASS_CONVERSION_RIGHT",
    ...(target === undefined ? {} : { converts_to_stock_class_id: target }),
    converts_to_future_round: future,
    conversion_mechanism: ratio(numerator, "1"),
  };
}

function adjust(
  id: string,
  numerator: string,
  denominator: string,
  date = day,
) {
  return {
    id,
    date,
    object_type: "TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT",
    stock_class_id: "preferred",
    new_ratio_conversion_mechanism: ratio(numerator, denominator),
  };
}

function split(id: string, numerator: string, denominator: string, date = day) {
  return {
    id,
    date,
    object_type: "TX_STOCK_CLASS_SPLIT",
    stock_class_id: "common",
    split_ratio: { numerator, denominator },
  };
}

function build(input: unknown, date = later) {
  const result = buildClassHistory(input, date);
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

function exactRatio(value: ExactValue | undefined): string {
  if (!value) throw new Error("Expected an exact ratio");
  return `${value.numerator}/${value.denominator}`;
}

describe("dated issuer and stock class terms", () => {
  it("loads and builds under Node 24's native TypeScript support", () => {
    const entry = new URL("./class-history.ts", import.meta.url).href;
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import { buildClassHistory } from ${JSON.stringify(entry)};
         const history = buildClassHistory(${JSON.stringify(golden.records)}, ${JSON.stringify(later)});
         if (!history.ok || history.value.splitById("reverse-split").ratio.denominator !== 4n) {
           process.exitCode = 1;
         }`,
      ],
      { env: {}, encoding: "utf8", timeout: 10_000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
  });

  it("matches hand-derived authorizations and ratios under reversed input order", () => {
    const { records, expected } = golden;
    const beforeSplit = {
      transactionId: "m-split",
      boundary: "before",
    } as const;
    const afterSplit = { transactionId: "m-split", boundary: "after" } as const;
    for (const permutation of [records, [...records].reverse()]) {
      const history = build(permutation, golden.asOf);

      function classLimit(cutoff: ClassHistoryCutoff) {
        const limit = history.stockClassAt("common", cutoff)?.authorization;
        return limit?.kind === "limited"
          ? limit.shares.format(0, "exact")
          : limit?.kind;
      }

      function issuerLimit(cutoff?: ClassHistoryCutoff) {
        const limit = history.issuerAt(cutoff);
        return limit?.kind === "limited"
          ? limit.shares.format(0, "exact")
          : limit?.kind;
      }

      function converted(cutoff?: ClassHistoryCutoff) {
        const conversion = history.conversionAt("preferred", "common", cutoff);
        if (conversion.kind !== "resolved") throw new Error(conversion.kind);
        const { ratio, rounding } = conversion.mechanism;
        return {
          ratio: exactRatio(ratio),
          shares: ExactValue.fromInteger(3n)
            .multiply(ratio)
            .round(0, rounding)
            .toString(),
        };
      }

      expect(history.snapshot.transactions.map(({ id }) => id)).toEqual(
        expected.orderedIds,
      );
      expect({
        initial: classLimit({ date: formation }),
        beforeSplit: classLimit(beforeSplit),
        afterSplit: classLimit(afterSplit),
        endOfDay: classLimit({ date: day }),
      }).toEqual(expected.classLimits);
      expect(issuerLimit(beforeSplit)).toBe(expected.issuerLimits.beforeSplit);
      expect(issuerLimit()).toBe(expected.issuerLimits.afterBothSplits);
      expect(history.issuerAt(afterSplit)).toMatchObject({
        sourceId: "a-issuer",
        effectiveDate: day,
      });
      expect(history.issuerAt()).toMatchObject({
        sourceId: "z-issuer",
        effectiveDate: day,
      });
      expect(history.stockClassAt("common")?.authorization.sourceId).toBe(
        "z-class",
      );
      expect(
        history.stockClassAt("common", { date: formation })?.authorization
          .sourceId,
      ).toBe("common");
      expect(history.stockClassAt("common")?.authorization).toEqual(
        history.stockClassAt("common", { date: day })?.authorization,
      );

      expect(history.splitById("m-split")).toMatchObject({
        stockClassId: "common",
        sourceId: "m-split",
        effectiveDate: day,
        direction: "forward",
        rounding: "unspecified",
      });
      expect(history.splitById("reverse-split")?.direction).toBe("reverse");
      expect(history.splitById("common")).toBeUndefined();
      expect(exactRatio(history.splitById("m-split")?.ratio)).toBe(
        expected.splitRatios["m-split"],
      );
      expect(exactRatio(history.splitById("reverse-split")?.ratio)).toBe(
        expected.splitRatios["reverse-split"],
      );

      expect(converted({ date: day })).toEqual(expected.conversionBefore);
      expect(
        converted({ transactionId: "adjust-ratio", boundary: "before" }),
      ).toEqual(expected.conversionBefore);
      expect(
        converted({ transactionId: "adjust-ratio", boundary: "after" }),
      ).toEqual(expected.conversionAfter);
      expect(converted()).toEqual(expected.conversionAfter);
      expect(
        history.conversionAt("preferred", "common", { date: day }),
      ).toMatchObject({
        kind: "resolved",
        mechanism: { sourceId: "preferred", rounding: "floor" },
      });
      expect(history.conversionAt("preferred", "common")).toMatchObject({
        kind: "resolved",
        mechanism: {
          sourceId: "adjust-ratio",
          effectiveDate: later,
          rounding: "half-away-from-zero",
        },
      });
      expect(
        history.stockClassAt("preferred")?.initialConversionRights[0].mechanism
          .sourceId,
      ).toBe("preferred");
    }
  });

  it("distinguishes unknown, unlimited, inapplicable and exact zero authorizations", () => {
    const history = build([
      issuer,
      { ...common, initial_shares_authorized: "NOT APPLICABLE" },
      preferred,
      { ...another, initial_shares_authorized: "+0.000" },
    ]);
    expect(history.issuerAt()).toEqual({
      kind: "unknown",
      sourceId: "issuer",
      effectiveDate: formation,
    });
    expect(history.stockClassAt("preferred")?.authorization).toMatchObject({
      kind: "unlimited",
    });
    expect(history.stockClassAt("common")?.authorization).toMatchObject({
      kind: "not-applicable",
    });
    const zero = history.stockClassAt("another")?.authorization;
    expect(zero).toMatchObject({
      kind: "limited",
      sourceId: "another",
      effectiveDate: later,
    });
    expect(zero?.kind === "limited" && exactRatio(zero.shares)).toBe("0/1");
    expect(
      build([{ ...issuer, initial_shares_authorized: "UNLIMITED" }]).issuerAt()
        ?.kind,
    ).toBe("unlimited");
    const fractional = build([
      { ...issuer, initial_shares_authorized: "12.125" },
    ]).issuerAt();
    expect(
      fractional?.kind === "limited" && exactRatio(fractional.shares),
    ).toBe("97/8");
  });

  it("uses T15 date visibility and bounds every cutoff to the supplied snapshot", () => {
    const history = build([...golden.records, another], day);
    expect(history.issuerAt({ date: "2024-02-28" })).toBeUndefined();
    expect(
      history.stockClassAt("preferred", { date: "2024-02-28" }),
    ).toBeUndefined();
    expect(history.stockClassAt("another")).toBeUndefined();
    expect(history.stockClassAt("preferred")?.ratioAdjustment).toBeUndefined();
    expect(history.splitById("reverse-split")).toBeUndefined();
    expect(history.conversionAt("unknown", "common")).toEqual({
      kind: "source-unavailable",
    });
    expect(history.conversionAt("preferred", "another")).toEqual({
      kind: "target-unavailable",
    });
    expect(history.conversionAt("common", "preferred")).toEqual({
      kind: "no-explicit-right",
    });
    expect(() => history.issuerAt({ date: later })).toThrow(RangeError);
    expect(() => history.issuerAt({ date: "2024-02-30" })).toThrow(RangeError);
    expect(() =>
      history.issuerAt({ transactionId: "adjust-ratio", boundary: "before" }),
    ).toThrow(RangeError);
    expect(() =>
      history.issuerAt({ transactionId: "preferred", boundary: "after" }),
    ).toThrow(RangeError);
    expect(buildClassHistory(golden.records, "2024-02-30")).toMatchObject({
      code: "invalid_cutoff",
    });
  });

  it("uses the latest same-day adjustment before replaying a stock conversion", () => {
    const holder = {
      id: "holder",
      object_type: "STAKEHOLDER",
      name: { legal_name: "Fictional Holder" },
      stakeholder_type: "INDIVIDUAL",
    };
    const shares = {
      id: "z-issue-preferred",
      object_type: "TX_STOCK_ISSUANCE",
      date: day,
      security_id: "preferred-security",
      custom_id: "synthetic-certificate",
      stakeholder_id: holder.id,
      stock_class_id: "preferred",
      quantity: "2",
      share_price: { amount: "1", currency: "USD" },
      security_law_exemptions: [],
      stock_legend_ids: [],
    };
    const convertedShares = {
      ...shares,
      id: "a-issue-common",
      security_id: "common-security",
      stock_class_id: "common",
      quantity: "5",
    };
    const conversion = {
      id: "a-conversion",
      object_type: "TX_STOCK_CONVERSION",
      date: day,
      security_id: shares.security_id,
      resulting_security_ids: [convertedShares.security_id],
      quantity_converted: "2",
    };
    const history = build([
      issuer,
      common,
      preferred,
      holder,
      conversion,
      convertedShares,
      shares,
      adjust("z-adjust", "5", "2"),
    ]);

    expect(history.snapshot.transactions.map(({ id }) => id)).toEqual([
      "z-adjust",
      shares.id,
      conversion.id,
      convertedShares.id,
    ]);
    const terms = history.conversionAt("preferred", "common", {
      transactionId: conversion.id,
      boundary: "before",
    });
    expect(terms).toMatchObject({
      kind: "resolved",
      mechanism: { sourceId: "z-adjust", effectiveDate: day },
    });
    expect(terms.kind === "resolved" && exactRatio(terms.mechanism.ratio)).toBe(
      "5/2",
    );
  });

  it("keeps separate known destinations and declines ambiguous rights or adjustments", () => {
    const base = [issuer, common, another];
    const multiple = {
      ...preferred,
      conversion_rights: [right("common"), right("another", "3")],
    };
    const history = build([
      ...base,
      multiple,
      adjust("change", "6", "4", later),
    ]);
    const before = { transactionId: "change", boundary: "before" } as const;
    expect(
      history.conversionAt("preferred", "another", { date: day }).kind,
    ).toBe("target-unavailable");
    const commonConversion = history.conversionAt(
      "preferred",
      "common",
      before,
    );
    const anotherConversion = history.conversionAt(
      "preferred",
      "another",
      before,
    );
    expect(commonConversion.kind).toBe("resolved");
    expect(anotherConversion.kind).toBe("resolved");
    if (
      commonConversion.kind !== "resolved" ||
      anotherConversion.kind !== "resolved"
    )
      throw new Error("Expected fixed rights");
    expect(exactRatio(commonConversion.mechanism.ratio)).toBe("2/1");
    expect(exactRatio(anotherConversion.mechanism.ratio)).toBe("3/1");
    expect(commonConversion.mechanism.rounding).toBe("ceil");
    expect(history.conversionAt("preferred", "common").kind).toBe(
      "ambiguous-adjustment",
    );
    expect(history.conversionAt("preferred", "another").kind).toBe(
      "ambiguous-adjustment",
    );
    expect(history.stockClassAt("preferred")?.ratioAdjustment?.sourceId).toBe(
      "change",
    );
    expect(
      exactRatio(history.stockClassAt("preferred")?.ratioAdjustment?.ratio),
    ).toBe("3/2");

    const duplicate = build([
      ...base,
      { ...preferred, conversion_rights: [right("common"), right("common")] },
    ]);
    expect(duplicate.conversionAt("preferred", "common").kind).toBe(
      "ambiguous-right",
    );
  });

  it("preserves unbound rights and ratio changes without supplying a target", () => {
    const futureRight = right(undefined, "4", true);
    const history = build([
      issuer,
      common,
      { ...preferred, conversion_rights: [futureRight] },
      adjust("change", "6", "4"),
    ]);
    expect(
      history.stockClassAt("preferred")?.initialConversionRights,
    ).toMatchObject([{ targetClassId: undefined, futureRound: true }]);
    expect(history.stockClassAt("preferred")?.ratioAdjustment?.sourceId).toBe(
      "change",
    );
    expect(history.conversionAt("preferred", "common").kind).toBe(
      "no-explicit-right",
    );

    const fixedAndFuture = build([
      issuer,
      common,
      another,
      { ...preferred, conversion_rights: [right("common", "4", true)] },
    ]);
    expect(fixedAndFuture.conversionAt("preferred", "common").kind).toBe(
      "resolved",
    );
    expect(fixedAndFuture.conversionAt("preferred", "another").kind).toBe(
      "no-explicit-right",
    );

    const self = build([
      issuer,
      { ...preferred, conversion_rights: [right("preferred")] },
    ]);
    expect(self.conversionAt("preferred", "preferred").kind).toBe(
      "no-explicit-right",
    );
    const noRights = build([
      issuer,
      common,
      { ...preferred, conversion_rights: [] },
      adjust("change", "9", "8"),
    ]);
    expect(noRights.stockClassAt("preferred")?.ratioAdjustment?.sourceId).toBe(
      "change",
    );
    expect(noRights.conversionAt("preferred", "common").kind).toBe(
      "no-explicit-right",
    );
  });

  it("replaces same-day conversion mechanisms in replay order without compounding them", () => {
    const history = build([
      issuer,
      common,
      preferred,
      adjust("z-change", "5", "2"),
      adjust("a-change", "3", "4"),
    ]);
    expect(
      exactRatio(
        history.stockClassAt("preferred", {
          transactionId: "z-change",
          boundary: "before",
        })?.ratioAdjustment?.ratio,
      ),
    ).toBe("3/4");
    expect(
      exactRatio(history.stockClassAt("preferred")?.ratioAdjustment?.ratio),
    ).toBe("5/2");
    expect(history.stockClassAt("preferred")?.ratioAdjustment?.sourceId).toBe(
      "z-change",
    );
  });

  it.each([
    [split("zero-split", "0", "2"), "invalid_ratio"],
    [split("negative-split", "2", "-1"), "invalid_ratio"],
    [split("oversize-split", "9".repeat(129), "1"), "numeric_limit"],
    [adjust("zero-adjust", "1", "0"), "invalid_ratio"],
    [adjust("negative-adjust", "-1", "2"), "invalid_ratio"],
    [
      {
        ...preferred,
        id: "negative-right",
        conversion_rights: [right("common", "-1")],
      },
      "invalid_ratio",
    ],
    [{ ...issuer, initial_shares_authorized: "-2" }, "invalid_authorization"],
    [
      { ...common, initial_shares_authorized: "9".repeat(129) },
      "numeric_limit",
    ],
    [
      {
        object_type: "TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT",
        id: "negative-authorization",
        date: day,
        stock_class_id: "common",
        new_shares_authorized: "-1.25",
      },
      "invalid_authorization",
    ],
  ])("denies invalid terms from $id", (record, code) => {
    const base = [issuer, common, preferred].filter(
      (baseRecord) => baseRecord.id !== record.id,
    );
    expect(buildClassHistory([...base, record], later)).toMatchObject({
      ok: false,
      code,
      sourceId: record.id,
    });
  });

  it("propagates T15 target and date denials before computing terms", () => {
    const missing = { ...preferred, conversion_rights: [right("missing")] };
    expect(buildClassHistory([issuer, common, missing], later)).toMatchObject({
      code: "missing_reference",
    });
    expect(
      buildClassHistory(
        [
          issuer,
          common,
          preferred,
          { ...split("bad", "2", "1"), stock_class_id: "issuer" },
        ],
        later,
      ),
    ).toMatchObject({ code: "wrong_reference_type" });
    expect(
      buildClassHistory(
        [
          issuer,
          { ...common, board_approval_date: later },
          split("bad", "2", "1"),
        ],
        later,
      ),
    ).toMatchObject({ code: "invalid_date_order" });
  });

  it("keeps splits separate and retains original immutable OCF fields", () => {
    const input = structuredClone(golden.records);
    const large = "9".repeat(128);
    input.push(
      ...Array.from({ length: 40 }, (_, index) =>
        split(`large-${index}`, large, "1"),
      ),
      split("identity", "+1.00", "1.0"),
    );
    const before = structuredClone(input);
    const history = build(input);
    expect(input).toEqual(before);
    expect(history.splitById("identity")?.direction).toBe("unchanged");
    expect(history.splitById("large-39")?.ratio.numerator).toBe(BigInt(large));
    expect(history.snapshot.objectById("adjust-ratio")).not.toBe(
      input.find(({ id }) => id === "adjust-ratio"),
    );
    const adjustment = history.stockClassAt("preferred")?.ratioAdjustment;
    expect(adjustment?.original).toMatchObject({
      ratio: { numerator: "0.75", denominator: "1.50" },
      conversion_price: { amount: "1.50", currency: "USD" },
    });
    expect(Object.isFrozen(adjustment?.original.ratio)).toBe(true);
    expect(
      Object.isFrozen(
        history.stockClassAt("preferred")?.initialConversionRights,
      ),
    ).toBe(true);
    expect(Object.isFrozen(history.splitById("identity"))).toBe(true);
    const firstInput = input[0];
    firstInput.id = "changed";
    expect(history.issuerAt({ date: formation })?.sourceId).toBe("issuer");
  });
});
