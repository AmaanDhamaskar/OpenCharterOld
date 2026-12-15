import { describe, expect, it } from "vitest";
import financings from "../test/fixtures/lumen-labs-ocf/financings.json";
import manifest from "../test/fixtures/lumen-labs-ocf/manifest.json";
import stakeholders from "../test/fixtures/lumen-labs-ocf/stakeholders.json";
import stockClasses from "../test/fixtures/lumen-labs-ocf/stock-classes.json";
import stockLegends from "../test/fixtures/lumen-labs-ocf/stock-legend-templates.json";
import stockPlans from "../test/fixtures/lumen-labs-ocf/stock-plans.json";
import transactions from "../test/fixtures/lumen-labs-ocf/transactions.json";
import valuations from "../test/fixtures/lumen-labs-ocf/valuations.json";
import vestingTerms from "../test/fixtures/lumen-labs-ocf/vesting-terms.json";
import golden from "../test/golden/convertible-replay.json";
import { replayConvertibles } from "./convertible-replay.ts";
import { ExactValue } from "./exact-value.ts";
import { buildOcfIndex } from "./ocf/reference-index.ts";

const { lumen, safeExtension, expected } = golden;
const lumenRecords = [
  manifest.issuer,
  ...financings.items,
  ...stakeholders.items,
  ...stockClasses.items,
  ...stockLegends.items,
  ...stockPlans.items,
  ...transactions.items,
  ...valuations.items,
  ...vestingTerms.items,
];
const safeA = transactions.items.find(
  ({ id }) => id === "lumen-tx-issue-safe-a",
)!;
const bridgeHolder = "lumen-holder-bridge";
const safeHolder = "lumen-holder-safe-a";
const safeTrigger = "safe-a-equity-financing";
const transferDate = lumen.safePartial;

function money(amount: string, currency = "USD") {
  return { amount, currency };
}

function safe(
  securityId: string,
  amount: string,
  stakeholderId = safeHolder,
  currency = "USD",
  date = transferDate,
) {
  return {
    ...structuredClone(safeA),
    id: `issue-${securityId}`,
    custom_id: securityId,
    security_id: securityId,
    date,
    stakeholder_id: stakeholderId,
    investment_amount: money(amount, currency),
  };
}

function stock(securityId: string, quantity: string, date = transferDate) {
  return {
    object_type: "TX_STOCK_ISSUANCE",
    id: `issue-${securityId}`,
    custom_id: securityId,
    security_id: securityId,
    date,
    stakeholder_id: safeHolder,
    stock_class_id: "lumen-bridge-preferred",
    stock_legend_ids: [],
    security_law_exemptions: [],
    share_price: money("2.00"),
    quantity,
  };
}

function convert(
  id: string,
  securityId: string,
  stockResultIds: string[],
  date = transferDate,
) {
  return {
    object_type: "TX_CONVERTIBLE_CONVERSION",
    id,
    date,
    security_id: securityId,
    reason_text: "Recorded fictional conversion.",
    trigger_id: safeTrigger,
    resulting_security_ids: stockResultIds,
  };
}

function lineage() {
  return [
    safe("transfer-first", safeExtension.recipientUsd[0], bridgeHolder),
    safe(
      "transfer-second",
      safeExtension.recipientUsd[1],
      "lumen-holder-safe-b",
    ),
    safe("transfer-balance", safeExtension.transferBalanceUsd),
    safe("cancel-balance", safeExtension.cancellationBalanceUsd),
    safe("conversion-balance", safeExtension.conversionBalanceUsd),
    safe(
      "euro-safe",
      safeExtension.otherCurrencyPrincipalEur,
      safeHolder,
      "EUR",
      lumen.safeBefore,
    ),
    {
      object_type: "TX_CONVERTIBLE_TRANSFER",
      id: "z-transfer",
      security_id: safeA.security_id,
      date: transferDate,
      amount: money(safeExtension.transferredUsd),
      balance_security_id: "transfer-balance",
      resulting_security_ids: ["transfer-first", "transfer-second"],
      consideration_text: "Fictional secondary price was EUR 1.00.",
    },
    {
      object_type: "TX_CONVERTIBLE_CANCELLATION",
      id: "b-cancel",
      security_id: "transfer-balance",
      date: transferDate,
      amount: money(safeExtension.cancelledUsd),
      balance_security_id: "cancel-balance",
      reason_text: "Fictional partial cancellation.",
    },
    {
      ...convert("a-partial", "cancel-balance", [
        "safe-stock-a",
        "safe-stock-b",
      ]),
      balance_security_id: "conversion-balance",
      quantity_converted: safeExtension.recordedConversionQuantity,
    },
    convert("full", "conversion-balance", ["safe-stock-c"], lumen.safeAfter),
    stock("safe-stock-a", safeExtension.stockShares[0]),
    stock("safe-stock-b", safeExtension.stockShares[1]),
    stock("safe-stock-c", safeExtension.stockShares[2], lumen.safeAfter),
    {
      object_type: "TX_CONVERTIBLE_ACCEPTANCE",
      id: "accept-euro-safe",
      security_id: "euro-safe",
      date: transferDate,
    },
  ];
}

function accepted<T>(
  result: { ok: true; value: T } | { ok: false; code: string },
) {
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

function run(input: unknown, asOf = lumen.safeAfter) {
  const index = buildOcfIndex(input, asOf);
  return index.ok ? replayConvertibles(index.value) : index;
}

function expectAmount(actual: ExactValue, expected: string) {
  expect(actual.compare(ExactValue.fromDecimal(expected))).toBe(0);
}

function replace(id: string, fields: Record<string, unknown>) {
  return [...lumenRecords, ...lineage()].map((record) =>
    record.id === id ? { ...record, ...fields } : record,
  );
}

describe("convertible principal replay", () => {
  it("reconciles the recorded Lumen note before and after full conversion", () => {
    const before = accepted(run(lumenRecords, lumen.noteBefore));
    expect(before.movements).toHaveLength(0);
    const [note] = before.outstanding;
    expect(before.outstanding).toHaveLength(1);
    expect(note.issuance).toMatchObject({
      id: "lumen-tx-issue-bridge-note",
      stakeholder_id: bridgeHolder,
      convertible_type: "NOTE",
      investment_amount: money("100000.00"),
    });
    expect(note.principal.currency).toBe("USD");
    expectAmount(note.principal.amount, lumen.notePrincipalUsd);

    const snapshot = accepted(buildOcfIndex(lumenRecords, lumen.noteAfter));
    const after = accepted(replayConvertibles(snapshot));
    expect(after.outstanding).toEqual([]);
    expect(after.movements).toHaveLength(1);
    const [conversion] = after.movements;
    expect(conversion.kind).toBe("conversion");
    if (conversion.kind !== "conversion")
      throw new Error("Expected a conversion");
    expectAmount(conversion.principal.amount, lumen.notePrincipalUsd);
    expect(conversion.balance).toBeUndefined();
    expect(conversion.stockResults).toEqual([
      {
        securityId: "lumen-security-bridge-preferred",
        issuanceId: "lumen-tx-issue-bridge-preferred",
      },
    ]);
    expect(
      snapshot.objectById(conversion.stockResults[0].issuanceId)?.quantity,
    ).toBe(lumen.noteStockShares);
    const closing = accepted(run(lumenRecords, manifest.as_of));
    expect(
      closing.outstanding.map(({ issuance }) => issuance.security_id),
    ).toEqual(["lumen-security-safe-a", "lumen-security-safe-b"]);
    expect(closing.movements).toEqual(after.movements);
  });

  it("reconciles SAFE recipients and same-day residuals without turning principal into shares", () => {
    const records = [...lumenRecords, ...lineage()];
    const before = accepted(run(records, lumen.safeBefore));
    const partial = accepted(run(records, lumen.safePartial));
    const snapshot = accepted(
      buildOcfIndex([...records].reverse(), lumen.safeAfter),
    );
    const after = accepted(replayConvertibles(snapshot));
    expect(after).toEqual(accepted(run(records)));
    for (const [replay, usd] of [
      [before, expected.safeBeforeUsd],
      [partial, expected.safePartialUsd],
      [after, expected.safeAfterUsd],
    ] as const) {
      const dollarPrincipal = replay.outstanding
        .filter(({ principal }) => principal.currency === "USD")
        .reduce(
          (sum, { principal }) => sum.add(principal.amount),
          ExactValue.fromInteger(0n),
        );
      expectAmount(dollarPrincipal, usd);
      const euroPositions = replay.outstanding.filter(
        ({ principal }) => principal.currency === "EUR",
      );
      expect(euroPositions).toHaveLength(1);
      expectAmount(
        euroPositions[0].principal.amount,
        safeExtension.otherCurrencyPrincipalEur,
      );
    }

    const safeMovements = after.movements.slice(1);
    expect(
      safeMovements.map(({ transaction, kind }) => [transaction.id, kind]),
    ).toEqual([
      ["z-transfer", "transfer"],
      ["b-cancel", "cancellation"],
      ["a-partial", "conversion"],
      ["full", "conversion"],
    ]);
    expect(partial.movements).toEqual(after.movements.slice(0, -1));
    for (const [index, movement] of safeMovements.entries()) {
      expect(movement.principal.currency).toBe("USD");
      expectAmount(movement.principal.amount, expected.safeMovementsUsd[index]);
      expect(movement.source.originalIssuance.id).toBe(safeA.id);
      expect(movement.source.issuance.conversion_triggers).toEqual(
        safeA.conversion_triggers,
      );
    }
    expect(safeMovements[2].transaction.quantity_converted).toBe(
      safeExtension.recordedConversionQuantity,
    );
    expect(
      after.outstanding.map(({ issuance }) => [
        issuance.security_id,
        issuance.stakeholder_id,
      ]),
    ).toEqual([
      ["euro-safe", safeHolder],
      ["lumen-security-safe-b", "lumen-holder-safe-b"],
      ["transfer-first", bridgeHolder],
      ["transfer-second", "lumen-holder-safe-b"],
    ]);
    for (const [index, id] of ["transfer-first", "transfer-second"].entries()) {
      const recipient = after.outstanding.find(
        ({ issuance }) => issuance.security_id === id,
      )!;
      expectAmount(
        recipient.principal.amount,
        safeExtension.recipientUsd[index],
      );
    }

    const results = safeMovements.flatMap((movement) =>
      movement.kind === "conversion" ? movement.stockResults : [],
    );
    expect(results).toEqual(
      ["a", "b", "c"].map((suffix) => ({
        securityId: `safe-stock-${suffix}`,
        issuanceId: `issue-safe-stock-${suffix}`,
      })),
    );
    expect(new Set(results.map(({ issuanceId }) => issuanceId)).size).toBe(
      results.length,
    );
    const shares = results.reduce((sum, result) => {
      const issuance = snapshot.objectById(result.issuanceId);
      expect(issuance?.security_id).toBe(result.securityId);
      return sum + BigInt(issuance?.quantity as string);
    }, 0n);
    expect(String(shares)).toBe(expected.stockOutputShares);
  });

  it("retires complete transfers and cancellations without inventing a balance", () => {
    const recipient = safe("all-principal", "200000", bridgeHolder);
    const transfer = {
      object_type: "TX_CONVERTIBLE_TRANSFER",
      id: "full-transfer",
      security_id: safeA.security_id,
      date: transferDate,
      amount: money("+200000.0"),
      resulting_security_ids: [recipient.security_id],
    };
    const cancel = {
      object_type: "TX_CONVERTIBLE_CANCELLATION",
      id: "full-cancellation",
      security_id: recipient.security_id,
      date: lumen.safeAfter,
      amount: money("200000.00"),
      reason_text: "Fictional full cancellation after transfer.",
    };
    const records = [...lumenRecords, recipient, transfer, cancel];
    const during = accepted(run(records, transferDate));
    const after = accepted(run(records));
    expect(
      during.outstanding.map(({ issuance }) => issuance.security_id),
    ).toEqual([recipient.security_id, "lumen-security-safe-b"]);
    expect(
      after.outstanding.map(({ issuance }) => issuance.security_id),
    ).toEqual(["lumen-security-safe-b"]);
    expect(
      after.movements.slice(1).map(({ kind, balance }) => [kind, balance]),
    ).toEqual([
      ["transfer", undefined],
      ["cancellation", undefined],
    ]);
  });

  it.each([
    [
      "z-transfer",
      { amount: money("125000.0000000001", "EUR") },
      "currency_mismatch",
      "z-transfer",
    ],
    [
      "issue-transfer-first",
      { investment_amount: money("100000", "EUR") },
      "currency_mismatch",
      "z-transfer",
    ],
    [
      "issue-conversion-balance",
      { investment_amount: money("60000", "EUR") },
      "currency_mismatch",
      "a-partial",
    ],
    [
      "b-cancel",
      { amount: money(safeExtension.cancelledUsd, "EUR") },
      "currency_mismatch",
      "b-cancel",
    ],
    [
      "z-transfer",
      { balance_security_id: undefined },
      "principal_mismatch",
      "z-transfer",
    ],
    [
      "z-transfer",
      { amount: money("200001") },
      "principal_mismatch",
      "z-transfer",
    ],
    [
      "issue-transfer-second",
      { investment_amount: money("25000.0000000002") },
      "principal_mismatch",
      "z-transfer",
    ],
    [
      "issue-transfer-balance",
      { investment_amount: money("74999.9999999998") },
      "principal_mismatch",
      "z-transfer",
    ],
    [
      "issue-cancel-balance",
      { investment_amount: money("70000.0000000001") },
      "principal_mismatch",
      "b-cancel",
    ],
    [
      "issue-conversion-balance",
      { investment_amount: money("70000.0000000001") },
      "principal_mismatch",
      "a-partial",
    ],
    [
      "issue-conversion-balance",
      { investment_amount: money("70000.00") },
      "principal_mismatch",
      "a-partial",
    ],
    ["full", { quantity_converted: "0.25" }, "ambiguous_conversion", "full"],
    [
      "a-partial",
      { quantity_converted: "-1" },
      "invalid_conversion_quantity",
      "a-partial",
    ],
    [
      "issue-transfer-first",
      { convertible_type: "NOTE" },
      "terms_mismatch",
      "z-transfer",
    ],
    ["issue-cancel-balance", { seniority: 3 }, "terms_mismatch", "b-cancel"],
    [
      "issue-transfer-second",
      { pro_rata: "0.50" },
      "terms_mismatch",
      "z-transfer",
    ],
    [
      "issue-conversion-balance",
      { conversion_triggers: [] },
      "invalid_schema",
      undefined,
    ],
    [
      "issue-euro-safe",
      { investment_amount: money("0", "EUR") },
      "invalid_principal",
      "issue-euro-safe",
    ],
    ["b-cancel", { amount: money("-1") }, "invalid_principal", "b-cancel"],
    [
      "issue-euro-safe",
      { investment_amount: money("9".repeat(129), "EUR") },
      "numeric_limit",
      "issue-euro-safe",
    ],
  ])(
    "rejects bad principal or terms on %s with changes %j",
    (id, fields, code, sourceId) => {
      const records = replace(id, fields).map((record) =>
        Object.fromEntries(
          Object.entries(record).filter(([, value]) => value !== undefined),
        ),
      );
      expect(run(records)).toMatchObject({
        ok: false,
        code,
        ...(sourceId ? { sourceId } : {}),
      });
    },
  );

  it("rejects repeat consumption and isolates effective arithmetic from future transactions", () => {
    const duplicate = {
      object_type: "TX_CONVERTIBLE_CANCELLATION",
      id: "cancel-retired",
      security_id: safeA.security_id,
      date: lumen.safeAfter,
      amount: money("1"),
      reason_text: "Fictional invalid duplicate consumption.",
    };
    const records = [...lumenRecords, ...lineage(), duplicate];
    expect(run(records, lumen.safePartial).ok).toBe(true);
    expect(run(records)).toMatchObject({
      ok: false,
      code: "inactive_convertible",
      sourceId: duplicate.id,
    });

    const conversion = convert(
      "convert-retired",
      safeA.security_id!,
      ["same-day-stock"],
      transferDate,
    );
    expect(
      run([
        ...lumenRecords,
        ...lineage(),
        { ...conversion, id: "zz-retired" },
        stock("same-day-stock", "3"),
      ]),
    ).toMatchObject({
      ok: false,
      code: "inactive_convertible",
      sourceId: "zz-retired",
    });
  });

  it("uses T15 to reject absent results, wrong holders, and duplicate stock claims", () => {
    expect(
      run(replace("full", { resulting_security_ids: ["missing"] })),
    ).toMatchObject({
      ok: false,
      code: "missing_reference",
    });
    expect(
      run(replace("issue-safe-stock-c", { stakeholder_id: bridgeHolder })),
    ).toMatchObject({
      ok: false,
      code: "inconsistent_edge",
    });
    expect(
      run(
        replace("a-partial", {
          resulting_security_ids: ["safe-stock-a", "safe-stock-a"],
        }),
      ),
    ).toMatchObject({
      ok: false,
      code: "duplicate_edge",
    });
    expect(
      run(
        replace("full", {
          date: transferDate,
          resulting_security_ids: ["safe-stock-a"],
        }),
      ),
    ).toMatchObject({ ok: false, code: "inconsistent_edge" });
  });

  it("handles exact amounts beyond safe integers and retains immutable original records", () => {
    const amount = "+09007199254740993.0000000001";
    const precision = safe("high-precision", amount, safeHolder, "EUR");
    const records = [...lumenRecords, precision];
    const original = structuredClone(records);
    const replay = accepted(run(records));
    const position = replay.outstanding.find(
      ({ issuance }) => issuance.security_id === "high-precision",
    )!;
    expect(position.principal.amount.format(10, "exact")).toBe(
      "9007199254740993.0000000001",
    );
    expect(position.issuance.investment_amount).toEqual(money(amount, "EUR"));
    expect(position.issuance).toBe(position.originalIssuance);
    expect(records).toEqual(original);
    precision.investment_amount.amount = "1";
    expect(position.issuance.investment_amount).toEqual(money(amount, "EUR"));
    expect(
      [
        replay,
        replay.outstanding,
        replay.movements,
        position,
        position.principal,
        position.issuance.investment_amount,
      ].every(Object.isFrozen),
    ).toBe(true);
  });
});

function fixedSource(shares: string, futureRound = false) {
  return {
    ...safe(
      "fixed-source",
      "12345.6789012345",
      safeHolder,
      "USD",
      lumen.safeBefore,
    ),
    conversion_triggers: [
      ...safeA.conversion_triggers!,
      {
        type: "ELECTIVE_AT_WILL",
        trigger_id: "fixed",
        conversion_right: {
          type: "CONVERTIBLE_CONVERSION_RIGHT",
          ...(futureRound
            ? { converts_to_future_round: true }
            : { converts_to_stock_class_id: "lumen-bridge-preferred" }),
          conversion_mechanism: {
            type: "FIXED_AMOUNT_CONVERSION",
            converts_to_quantity: shares,
          },
        },
      },
    ],
  };
}

function fixedConversion(
  source: ReturnType<typeof fixedSource>,
  ids: string[],
) {
  return {
    ...convert("fixed-conversion", source.security_id, ids),
    trigger_id: "fixed",
  };
}

describe("fixed convertible stock settlement", () => {
  it.each([
    ["5", ["5.000"]],
    ["5.0000000001", ["2.0000000000", "3.0000000001"]],
  ])("reconciles a fixed amount of %s against %j", (amount, quantities) => {
    const source = fixedSource(amount);
    const results = quantities.map((quantity, index) =>
      stock(`fixed-stock-${index}`, quantity),
    );
    const conversion = fixedConversion(
      source,
      results.map(({ security_id }) => security_id),
    );
    const replay = accepted(
      run([...lumenRecords, source, conversion, ...results]),
    );
    expect(
      replay.outstanding.some(({ issuance }) => issuance.id === source.id),
    ).toBe(false);
    const movement = replay.movements.find(
      ({ transaction }) => transaction.id === conversion.id,
    );
    if (movement?.kind !== "conversion") throw new Error("Expected conversion");
    expectAmount(movement.principal.amount, "12345.6789012345");
    expect(movement.principal.currency).toBe("USD");
    expect(movement.balance).toBeUndefined();
    expect(movement.stockResults).toEqual(
      results.map(({ security_id, id }) => ({
        securityId: security_id,
        issuanceId: id,
      })),
    );
  });

  it.each([
    ["5", "6"],
    ["5.0000000001", "5.0000000000"],
    ["9007199254740993.0000000001", "9007199254740993"],
  ])("rejects a fixed amount of %s with %s stock", (amount, quantity) => {
    const source = fixedSource(amount);
    const result = stock("fixed-stock", quantity);
    const conversion = fixedConversion(source, [result.security_id]);
    expect(run([...lumenRecords, source, conversion, result])).toMatchObject({
      ok: false,
      code: "invalid_conversion_quantity",
      sourceId: conversion.id,
    });
  });

  it("uses the selected trigger even when the convertible has a fixed alternative", () => {
    const source = fixedSource("5");
    const result = stock("variable-stock", "6");
    const conversion = convert("variable-conversion", source.security_id, [
      result.security_id,
    ]);
    expect(run([...lumenRecords, source, conversion, result]).ok).toBe(true);
  });

  it("rejects a fixed amount on a partial conversion even when the stock total matches", () => {
    const source = fixedSource("5");
    const result = stock("fixed-stock", "5");
    const balance = {
      ...safe("fixed-balance", "2345.6789012345"),
      conversion_triggers: source.conversion_triggers,
    };
    const conversion = {
      ...fixedConversion(source, [result.security_id]),
      balance_security_id: balance.security_id,
    };
    expect(
      run([...lumenRecords, source, conversion, result, balance]),
    ).toMatchObject({
      ok: false,
      code: "ambiguous_conversion",
      sourceId: conversion.id,
    });
  });

  it("rejects a fixed amount across different stock classes in a future round", () => {
    const source = fixedSource("5", true);
    const firstResult = stock("first-class", "2");
    const secondResult = {
      ...stock("second-class", "3"),
      stock_class_id: "lumen-common",
    };
    const conversion = fixedConversion(source, [
      firstResult.security_id,
      secondResult.security_id,
    ]);
    expect(
      run([...lumenRecords, source, conversion, firstResult, secondResult]),
    ).toMatchObject({
      ok: false,
      code: "ambiguous_conversion",
      sourceId: conversion.id,
    });
  });
});

function fixedSuccessor(
  source: ReturnType<typeof fixedSource>,
  securityId: string,
  amount: string,
  stakeholderId: string,
  date = transferDate,
) {
  return {
    ...safe(securityId, amount, stakeholderId, "USD", date),
    conversion_triggers: source.conversion_triggers,
  };
}

function fixedTransfer(
  source: ReturnType<typeof fixedSource>,
  recipient: ReturnType<typeof fixedSource>,
) {
  return {
    object_type: "TX_CONVERTIBLE_TRANSFER",
    id: `transfer-${source.security_id}`,
    security_id: source.security_id,
    date: recipient.date,
    amount: recipient.investment_amount,
    resulting_security_ids: [recipient.security_id],
  };
}

describe("fixed convertible transfer lineage", () => {
  it.each(["a retained balance", "multiple recipients"])(
    "rejects either fixed settlement when a transfer creates %s",
    (split) => {
      const source = fixedSource("5");
      const first = fixedSuccessor(source, "first", "10000", bridgeHolder);
      const second = fixedSuccessor(
        source,
        "second",
        "2345.6789012345",
        split === "a retained balance" ? safeHolder : "lumen-holder-safe-b",
      );
      const transfer = {
        ...fixedTransfer(source, first),
        ...(split === "a retained balance"
          ? { balance_security_id: second.security_id }
          : {
              amount: source.investment_amount,
              resulting_security_ids: [first.security_id, second.security_id],
            }),
      };
      const records = [...lumenRecords, source, transfer, first, second];
      const replay = accepted(run(records));
      const successors = replay.outstanding.filter(
        ({ originalIssuance }) => originalIssuance.id === source.id,
      );
      expect(successors.map(({ issuance }) => issuance.security_id)).toEqual([
        first.security_id,
        second.security_id,
      ]);
      expectAmount(successors[0]!.principal.amount, "10000");
      expectAmount(successors[1]!.principal.amount, "2345.6789012345");

      const laterDate = "2025-09-12";
      const firstStock = {
        ...stock("first-stock", "5", lumen.safeAfter),
        stakeholder_id: first.stakeholder_id,
      };
      const secondStock = {
        ...stock("second-stock", "5", laterDate),
        stakeholder_id: second.stakeholder_id,
      };
      const firstConversion = {
        ...fixedConversion(first, [firstStock.security_id]),
        id: "first-conversion",
        date: firstStock.date,
      };
      const secondConversion = {
        ...fixedConversion(second, [secondStock.security_id]),
        id: "second-conversion",
        date: secondStock.date,
      };
      const diagnostic = {
        ok: false,
        code: "ambiguous_fixed_lineage",
        message:
          "A fixed convertible amount cannot be allocated after a split transfer.",
      };
      const checked = accepted(
        buildOcfIndex(
          [
            ...records,
            firstConversion,
            firstStock,
            secondConversion,
            secondStock,
          ],
          laterDate,
        ),
      );
      expect(replayConvertibles(checked)).toEqual({
        ...diagnostic,
        sourceId: firstConversion.id,
      });
      const secondOnly = accepted(
        buildOcfIndex([...records, secondConversion, secondStock], laterDate),
      );
      expect(replayConvertibles(secondOnly)).toEqual({
        ...diagnostic,
        sourceId: secondConversion.id,
      });
    },
  );

  it("keeps the restriction after a transfer and variable settlement", () => {
    const source = fixedSource("5");
    const recipient = fixedSuccessor(
      source,
      "recipient",
      "10000",
      bridgeHolder,
    );
    const balance = fixedSuccessor(
      source,
      "balance",
      "2345.6789012345",
      safeHolder,
    );
    const split = {
      ...fixedTransfer(source, recipient),
      balance_security_id: balance.security_id,
    };
    const last = fixedSuccessor(
      source,
      "last",
      recipient.investment_amount.amount,
      "lumen-holder-safe-b",
      lumen.safeAfter,
    );
    const variableStock = stock("variable-stock", "6", lumen.safeAfter);
    const variableConversion = convert(
      "variable-conversion",
      balance.security_id,
      [variableStock.security_id],
      variableStock.date,
    );
    const records = [
      ...lumenRecords,
      source,
      split,
      recipient,
      balance,
      fixedTransfer(recipient, last),
      last,
      variableConversion,
      variableStock,
    ];
    const replay = accepted(run(records));
    expect(
      replay.outstanding
        .filter(({ originalIssuance }) => originalIssuance.id === source.id)
        .map(({ issuance }) => issuance.security_id),
    ).toEqual([last.security_id]);

    const fixedStock = {
      ...stock("last-stock", "5", "2025-09-12"),
      stakeholder_id: last.stakeholder_id,
    };
    const conversion = {
      ...fixedConversion(last, [fixedStock.security_id]),
      date: fixedStock.date,
    };
    const checked = accepted(
      buildOcfIndex([...records, conversion, fixedStock], fixedStock.date),
    );
    expect(replayConvertibles(checked)).toMatchObject({
      ok: false,
      code: "ambiguous_fixed_lineage",
      sourceId: conversion.id,
    });
  });

  it("settles exactly after a full transfer to one successor", () => {
    const source = fixedSource("5");
    const recipient = fixedSuccessor(
      source,
      "recipient",
      source.investment_amount.amount,
      bridgeHolder,
    );
    const results = ["2", "3"].map((quantity, index) => ({
      ...stock(`result-${index}`, quantity, lumen.safeAfter),
      stakeholder_id: recipient.stakeholder_id,
    }));
    const conversion = {
      ...fixedConversion(
        recipient,
        results.map(({ security_id }) => security_id),
      ),
      date: lumen.safeAfter,
    };
    const replay = accepted(
      run([
        ...lumenRecords,
        source,
        fixedTransfer(source, recipient),
        recipient,
        conversion,
        ...results,
      ]),
    );
    const settlement = replay.movements.find(
      ({ transaction }) => transaction.id === conversion.id,
    );
    if (settlement?.kind !== "conversion")
      throw new Error("Expected conversion");
    expect(settlement.source.originalIssuance.id).toBe(source.id);
    expectAmount(settlement.principal.amount, "12345.6789012345");
    expect(settlement.stockResults).toEqual(
      results.map(({ security_id, id }) => ({
        securityId: security_id,
        issuanceId: id,
      })),
    );
  });
});
