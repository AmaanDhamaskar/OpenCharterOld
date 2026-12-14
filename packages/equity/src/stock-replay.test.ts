import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import financings from "../test/fixtures/lumen-labs-ocf/financings.json";
import manifest from "../test/fixtures/lumen-labs-ocf/manifest.json";
import stakeholders from "../test/fixtures/lumen-labs-ocf/stakeholders.json";
import classes from "../test/fixtures/lumen-labs-ocf/stock-classes.json";
import legends from "../test/fixtures/lumen-labs-ocf/stock-legend-templates.json";
import plans from "../test/fixtures/lumen-labs-ocf/stock-plans.json";
import transactions from "../test/fixtures/lumen-labs-ocf/transactions.json";
import valuations from "../test/fixtures/lumen-labs-ocf/valuations.json";
import vesting from "../test/fixtures/lumen-labs-ocf/vesting-terms.json";
import terms from "../test/golden/class-history.json";
import lumenTotals from "../test/golden/lumen-labs-cap-totals.json";
import golden from "../test/golden/stock-replay.json";
import { replayStock } from "./stock-replay.ts";

const formation = "2024-02-29";
const first = "2024-03-01";
const second = "2024-03-02";
const third = "2024-03-03";
const price = { amount: "1", currency: "USD" };
const [issuer, common, preferred] = terms.records;
const base = [
  issuer,
  common,
  preferred,
  ...["a", "b", "c"].map((id) => ({
    id,
    object_type: "STAKEHOLDER",
    stakeholder_type: "INSTITUTION",
    name: { legal_name: `Fictional holder ${id}` },
  })),
  {
    id: "restricted-legend",
    object_type: "STOCK_LEGEND_TEMPLATE",
    name: "Fictional restriction",
    text: "Fictional legend",
  },
];

function issuance(
  security_id: string,
  quantity: string,
  stakeholder_id = "a",
  stock_class_id = "common",
  date = formation,
) {
  return {
    id: `issue-${security_id}`,
    object_type: "TX_STOCK_ISSUANCE",
    security_id,
    custom_id: `certificate-${security_id}`,
    date,
    stakeholder_id,
    stock_class_id,
    quantity,
    share_price: price,
    security_law_exemptions: [],
    stock_legend_ids: [],
  };
}

function transfer(quantity = "6", source = "original", date = first) {
  return {
    id: "transfer",
    object_type: "TX_STOCK_TRANSFER",
    security_id: source,
    date,
    quantity,
    resulting_security_ids: ["to-b", "to-c"],
    balance_security_id: "transfer-balance",
  };
}

function cancel(
  security_id: string,
  quantity: string,
  date = first,
  balance_security_id?: string,
) {
  return {
    id: `cancel-${security_id}`,
    object_type: "TX_STOCK_CANCELLATION",
    security_id,
    date,
    quantity,
    reason_text: "Fictional cancellation",
    ...(balance_security_id === undefined ? {} : { balance_security_id }),
  };
}

function convert(
  security_id: string,
  date: string,
  resulting_security_ids: string[],
  balance_security_id?: string,
) {
  return {
    id: `convert-${security_id}`,
    object_type: "TX_STOCK_CONVERSION",
    security_id,
    date,
    quantity_converted: "3",
    resulting_security_ids,
    ...(balance_security_id === undefined ? {} : { balance_security_id }),
  };
}

function classSplit(
  numerator = "2",
  denominator = "1",
  date = third,
  id = "split-common",
) {
  return {
    id,
    object_type: "TX_STOCK_CLASS_SPLIT",
    date,
    stock_class_id: "common",
    split_ratio: { numerator, denominator },
  };
}

function reissue(
  security_id: string,
  resulting_security_ids: string[],
  split_transaction_id?: string,
  date = third,
) {
  return {
    id: `reissue-${security_id}`,
    object_type: "TX_STOCK_REISSUANCE",
    security_id,
    date,
    resulting_security_ids,
    ...(split_transaction_id === undefined ? {} : { split_transaction_id }),
  };
}

const restriction = {
  issuance_type: "RSA",
  stock_legend_ids: ["restricted-legend"],
  vestings: [{ date: "2025-02-28", amount: "20" }],
};
const original = issuance("original", "9007199254740996");
const toB = issuance("to-b", "4.00", "b", "common", first);
const toC = issuance("to-c", "2", "c", "common", first);
const balance = issuance(
  "transfer-balance",
  "9007199254740990",
  "a",
  "common",
  first,
);
const ratioAdjustment = terms.records.find(({ id }) => id === "adjust-ratio")!;
const datedRecords = golden.records;

function accepted(input: unknown, asOf = third) {
  const result = replayStock(input, asOf);
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

function totals(positions: ReturnType<typeof accepted>["positions"]) {
  const byHolder = new Map<string, Map<string, bigint>>();
  const byClass = new Map<string, bigint>();
  for (const { stakeholderId, stockClassId, quantity } of positions) {
    const holder = byHolder.get(stakeholderId) ?? new Map<string, bigint>();
    holder.set(stockClassId, (holder.get(stockClassId) ?? 0n) + quantity);
    byHolder.set(stakeholderId, holder);
    byClass.set(stockClassId, (byClass.get(stockClassId) ?? 0n) + quantity);
  }
  const decimals = (counts: ReadonlyMap<string, bigint>) =>
    Object.fromEntries(
      Array.from(counts, ([key, count]) => [key, String(count)]),
    );
  return {
    holders: Object.fromEntries(
      Array.from(byHolder, ([holder, counts]) => [holder, decimals(counts)]),
    ),
    classes: decimals(byClass),
  };
}

describe("point-in-time stock replay", () => {
  it("loads natively on Node and returns exact shares", () => {
    const entry = new URL("./stock-replay.ts", import.meta.url).href;
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import { replayStock } from ${JSON.stringify(entry)};
      const result = replayStock(${JSON.stringify([...base, original])}, ${JSON.stringify(formation)});
      if (!result.ok || result.value.positions[0].quantity !== 9007199254740996n) process.exitCode = 1;`,
      ],
      { env: {}, encoding: "utf8", timeout: 10_000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
  });

  it("matches independent holder and class totals at each cutoff under input permutations", () => {
    const before = structuredClone(datedRecords);
    for (const { asOf, ...expected } of golden.checkpoints) {
      const ordered = accepted(datedRecords, asOf);
      const reversed = accepted([...datedRecords].reverse(), asOf);
      expect(totals(ordered.positions)).toEqual(expected);
      expect(reversed.positions).toEqual(ordered.positions);
      expect(ordered.positions.map(({ securityId }) => securityId)).toEqual(
        ordered.positions.map(({ securityId }) => securityId).sort(),
      );
    }
    expect(datedRecords).toEqual(before);
    expect(Object.isFrozen(datedRecords)).toBe(false);
    expect(
      Object.isFrozen(
        datedRecords.find(({ id }) => id === "issue-restricted")!.vestings,
      ),
    ).toBe(false);
  });

  it("retains complete original restriction and lineage records through partial stock changes", () => {
    const { history, positions } = accepted(datedRecords);
    const restrictedBalance = positions.find(
      ({ securityId }) => securityId === "repurchase-balance",
    )!;
    expect(restrictedBalance).toMatchObject({
      quantity: 30n,
      parent: { id: "repurchase", security_id: "restricted" },
      split: { id: "split-common" },
    });
    const restrictionSource =
      history.snapshot.securityById("restricted")!.issuance;
    expect(restrictionSource).toMatchObject(restriction);
    expect(Object.isFrozen(restrictionSource.vestings)).toBe(true);
    expect(Object.isFrozen(positions)).toBe(true);
    expect(Object.isFrozen(restrictedBalance)).toBe(true);
    const replacement = positions.find(
      ({ securityId }) => securityId === "replacement",
    )!;
    expect(replacement.issuance.id).toBe("issue-replacement");
    expect(replacement.parent).toMatchObject({
      id: "reissue-transfer-balance",
      split_transaction_id: "split-common",
    });
    expect(
      history.snapshot.resultParentBySecurityId("transfer-balance")?.id,
    ).toBe("transfer");
    expect(
      positions.some(({ securityId }) =>
        ["original", "transfer-balance", "restricted", "to-c"].includes(
          securityId,
        ),
      ),
    ).toBe(false);
  });

  it("recognizes a complete conversion, rounds one entitlement across child issuances, and accepts the surviving positions", () => {
    const source = issuance("preferred-root", "3", "a", "preferred");
    const result = accepted([
      ...base,
      source,
      convert("preferred-root", second, ["half-one", "half-two"]),
      ratioAdjustment,
      issuance("half-one", "1", "a", "common", second),
      issuance("half-two", "1", "a", "common", second),
      {
        id: "accept",
        object_type: "TX_STOCK_ACCEPTANCE",
        security_id: "half-two",
        date: second,
      },
    ]);
    expect(result.positions.map(({ quantity }) => quantity)).toEqual([1n, 1n]);
  });

  it.each(["a-acceptance", "z-acceptance"])(
    "preserves ownership when same-day acceptance %s is recorded for a transferred source",
    (id) => {
      const result = accepted(
        [
          ...base,
          original,
          transfer(),
          toB,
          toC,
          balance,
          {
            id,
            object_type: "TX_STOCK_ACCEPTANCE",
            security_id: "original",
            date: first,
          },
        ],
        first,
      );
      expect(result.positions).toMatchObject([
        { securityId: "to-b", stakeholderId: "b", quantity: 4n },
        { securityId: "to-c", stakeholderId: "c", quantity: 2n },
        {
          securityId: "transfer-balance",
          stakeholderId: "a",
          quantity: 9007199254740990n,
        },
      ]);
    },
  );

  it("conserves full transfers, reverse splits, consolidation and ordinary reissuance", () => {
    const source = issuance("original", "8");
    const result = accepted([
      ...base,
      source,
      {
        id: "transfer-full",
        object_type: "TX_STOCK_TRANSFER",
        security_id: "original",
        date: first,
        quantity: "8",
        resulting_security_ids: ["whole"],
      },
      issuance("whole", "8", "c", "common", first),
      classSplit("1", "2", second),
      reissue("whole", ["part-a", "part-b"], "split-common", second),
      issuance("part-a", "1", "c", "common", second),
      issuance("part-b", "3", "c", "common", second),
      {
        id: "consolidate",
        object_type: "TX_STOCK_CONSOLIDATION",
        date: third,
        security_ids: ["part-a", "part-b"],
        resulting_security_id: "consolidated",
      },
      issuance("consolidated", "4", "c", "common", third),
      reissue("consolidated", ["new-certificate"]),
      issuance("new-certificate", "4", "c", "common", third),
    ]);
    expect(result.positions).toMatchObject([
      { securityId: "new-certificate", stakeholderId: "c", quantity: 4n },
    ]);
  });

  it("counts awarded stock and convertible results from the fictional package once at issuance", () => {
    const records = [
      manifest.issuer,
      ...[
        stakeholders,
        classes,
        plans,
        legends,
        vesting,
        transactions,
        valuations,
        financings,
      ].flatMap((file) => Array.from(file.items as readonly unknown[])),
    ];
    const converted = accepted(records, "2025-03-15");
    expect(totals(converted.positions).classes["lumen-bridge-preferred"]).toBe(
      "106000",
    );
    const close = accepted(records, lumenTotals.asOf);
    expect(totals(close.positions).classes).toEqual({
      "lumen-common": lumenTotals.outstandingByClass["lumen-common"],
    });
    expect(
      close.positions
        .filter(({ parent }) => parent?.object_type.endsWith("_EXERCISE"))
        .map(({ quantity }) => quantity),
    ).toEqual([25000n, 25000n]);
    expect(
      close.positions.find(({ issuance }) => issuance.issuance_type === "RSA")
        ?.issuance.vesting_terms_id,
    ).toBe("lumen-cliff-terms");
  });
});

describe("stock replay denials", () => {
  it.each(["0", "-1", "1.25", "9".repeat(129)])(
    "rejects unsupported issue quantity %s with a fixed error",
    (quantity) => {
      expect(
        replayStock([...base, issuance("wrong", quantity)], formation),
      ).toMatchObject({
        ok: false,
        code:
          quantity.length > 128 ? "numeric_limit" : "invalid_stock_quantity",
        sourceId: "issue-wrong",
      });
    },
  );

  it.each([
    ["9007199254740997", balance, toC, "stock_overspend"],
    [
      "6",
      { ...balance, quantity: "9007199254740991" },
      toC,
      "stock_balance_mismatch",
    ],
    ["6", balance, { ...toC, quantity: "3" }, "stock_result_mismatch"],
    ["6", balance, { ...toC, quantity: "1" }, "stock_result_mismatch"],
    ["0", balance, toC, "invalid_stock_quantity"],
    ["0.5", balance, toC, "invalid_stock_quantity"],
  ] as const)(
    "requires exact transferred and balance shares for quantity %s",
    (quantity, remainder, recipient, code) => {
      expect(
        replayStock(
          [...base, original, transfer(quantity), remainder, toB, recipient],
          first,
        ),
      ).toMatchObject({
        ok: false,
        code,
        sourceId: "transfer",
      });
    },
  );

  it("requires a positive balance on a new security for partial cancellations and forbids a balance after full consumption", () => {
    expect(
      replayStock([...base, original, cancel("original", "1")], first),
    ).toMatchObject({
      ok: false,
      code: "stock_balance_mismatch",
      sourceId: "cancel-original",
    });
    expect(
      replayStock(
        [
          ...base,
          issuance("small", "1"),
          cancel("small", "1", first, "balance"),
          issuance("balance", "1", "a", "common", first),
        ],
        first,
      ),
    ).toMatchObject({
      ok: false,
      code: "stock_balance_mismatch",
      sourceId: "cancel-small",
    });
    expect(
      accepted([...base, issuance("small", "1"), cancel("small", "1")], first)
        .positions,
    ).toEqual([]);
  });

  it("rejects reuse after a partial transfer and after full cancellation", () => {
    const transferred = [...base, original, transfer(), toB, toC, balance];
    expect(
      replayStock(
        [
          ...transferred,
          {
            ...cancel("original", "9007199254740996"),
            id: "z-cancel-original",
          },
        ],
        first,
      ),
    ).toMatchObject({
      ok: false,
      code: "retired_stock_security",
      sourceId: "z-cancel-original",
    });
    expect(
      replayStock([...transferred, cancel("original", "1", second)], second),
    ).toMatchObject({
      ok: false,
      code: "retired_stock_security",
      sourceId: "cancel-original",
    });
    expect(
      replayStock(
        [
          ...transferred,
          cancel("to-c", "2", second),
          {
            id: "accept-retired",
            object_type: "TX_STOCK_ACCEPTANCE",
            security_id: "to-c",
            date: third,
          },
        ],
        third,
      ),
    ).toEqual({
      ok: false,
      code: "retired_stock_security",
      sourceId: "accept-retired",
      message: "A stock transaction requires an outstanding source security.",
    });
  });

  it("rejects multiple claims to the same resulting security through T15", () => {
    const other = issuance("other-source", "6");
    const duplicated = {
      ...transfer(),
      id: "transfer-other",
      security_id: "other-source",
    };
    expect(
      replayStock(
        [...base, original, other, transfer(), duplicated, toB, toC, balance],
        first,
      ),
    ).toMatchObject({
      ok: false,
      code: "inconsistent_edge",
    });
  });

  it("uses only the applicable dated conversion right and checks the rounded result", () => {
    const source = issuance("preferred-start", "3", "a", "preferred");
    const conversion = convert("preferred-start", second, ["converted"]);
    const staleResult = issuance("converted", "4", "a", "common", second);
    expect(
      replayStock(
        [...base, source, conversion, ratioAdjustment, staleResult],
        second,
      ),
    ).toMatchObject({
      ok: false,
      code: "stock_result_mismatch",
      sourceId: conversion.id,
    });
    const missingRight = base.map((record) =>
      record === preferred
        ? Object.fromEntries(
            Object.entries(preferred).filter(
              ([field]) => field !== "conversion_rights",
            ),
          )
        : record,
    );
    expect(
      replayStock([...missingRight, source, conversion, staleResult], second),
    ).toMatchObject({
      ok: false,
      code: "unsupported_stock_conversion",
      sourceId: conversion.id,
    });
  });

  it("rejects conversion into several target classes without a recorded source allocation", () => {
    const otherClass = { ...common, id: "alternate" };
    const [right] = preferred.conversion_rights!;
    const twoRights = {
      ...preferred,
      conversion_rights: [
        right,
        { ...right, converts_to_stock_class_id: "alternate" },
      ],
    };
    const multipleTargets = base.map((record) =>
      record === preferred ? twoRights : record,
    );
    expect(
      replayStock(
        [
          ...multipleTargets,
          otherClass,
          issuance("preferred-start", "3", "a", "preferred"),
          convert("preferred-start", second, ["converted", "alternate-result"]),
          issuance("converted", "2", "a", "common", second),
          issuance("alternate-result", "2", "a", "alternate", second),
        ],
        second,
      ),
    ).toMatchObject({
      ok: false,
      code: "unsupported_stock_conversion",
      sourceId: "convert-preferred-start",
    });
  });

  it("rejects fractional per-security entitlements even if the holder's combined shares would divide evenly", () => {
    const source = issuance("odd-one", "3");
    const other = issuance("odd-two", "3");
    const split = classSplit("1", "2");
    expect(
      accepted([...base, source, other, split], second).positions.map(
        ({ quantity }) => quantity,
      ),
    ).toEqual([3n, 3n]);
    expect(replayStock([...base, source, other, split], third)).toMatchObject({
      ok: false,
      code: "fractional_stock_split",
      sourceId: "split-common",
    });
  });

  it("checks split reissuance against the current split balance, and catches stale and inapplicable claims", () => {
    const source = issuance("original", "6");
    const split = classSplit("2", "1", first);
    const linked = reissue("original", ["replacement"], split.id);
    expect(
      replayStock(
        [
          ...base,
          source,
          split,
          linked,
          issuance("replacement", "24", "a", "common", third),
        ],
        third,
      ),
    ).toMatchObject({
      ok: false,
      code: "stock_result_mismatch",
      sourceId: linked.id,
    });
    const result = issuance("replacement", "12", "a", "common", third);
    expect(
      replayStock(
        [
          ...base,
          source,
          split,
          linked,
          result,
          classSplit("2", "1", second, "newer-split"),
        ],
        third,
      ),
    ).toMatchObject({
      ok: false,
      code: "unsupported_split_reissuance",
      sourceId: linked.id,
    });
    expect(
      replayStock(
        [...base, { ...source, date: first }, split, linked, result],
        third,
      ),
    ).toMatchObject({
      ok: false,
      code: "unsupported_split_reissuance",
      sourceId: linked.id,
    });
    expect(
      accepted([...base, source, split, linked, result]).positions,
    ).toMatchObject([{ quantity: 12n }]);
  });

  it("rejects consolidation and ordinary reissuance that increase shares", () => {
    const source = issuance("one", "5");
    const result = issuance("result", "6", "a", "common", third);
    expect(
      replayStock([...base, source, result, reissue("one", ["result"])], third),
    ).toMatchObject({
      ok: false,
      code: "stock_result_mismatch",
      sourceId: "reissue-one",
    });
    const consolidation = {
      id: "consolidate",
      object_type: "TX_STOCK_CONSOLIDATION",
      date: third,
      security_ids: ["one", "two"],
      resulting_security_id: "result",
    };
    expect(
      replayStock(
        [...base, source, result, issuance("two", "2"), consolidation],
        third,
      ),
    ).toMatchObject({
      ok: false,
      code: "stock_result_mismatch",
      sourceId: "consolidate",
    });
  });

  it("bounds numerical growth and repeated class-wide updates", () => {
    const large = "9".repeat(128);
    const oversized = Array.from({ length: 5 }, (_, index) =>
      classSplit(large, "1", second, `large-${index}`),
    );
    expect(
      replayStock([...base, issuance("original", "2"), ...oversized], third),
    ).toMatchObject({
      ok: false,
      code: "numeric_limit",
      sourceId: "large-3",
    });
    const positions = Array.from({ length: 400 }, (_, index) =>
      issuance(`bounded-${index}`, "2"),
    );
    const splits = Array.from({ length: 251 }, (_, index) =>
      classSplit(
        "1",
        "1",
        second,
        `identity-${String(index).padStart(3, "0")}`,
      ),
    );
    expect(
      replayStock([...base, ...positions, ...splits], third),
    ).toMatchObject({
      ok: false,
      code: "stock_split_work_limit",
      sourceId: "identity-250",
    });
  });
});
