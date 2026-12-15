import { buildCapTable } from "@opencharter/equity/server";
import type { CapTableDilutionPolicy } from "@opencharter/equity/server";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import manifest from "../test/fixtures/lumen-labs-ocf/manifest.json";
import terms from "../test/golden/class-history.json";
import completed from "../test/golden/completed-financings.json";
import lumen from "../test/golden/lumen-labs-cap-totals.json";

const policy = "include-available-reserves";
const first = "2024-03-01";
const second = "2024-03-02";
const third = "2024-03-03";
const [issuer, common, preferred] = terms.records;
const price = { amount: "1", currency: "USD" };
const base = [
  issuer,
  common,
  preferred,
  ...["founder", "operator"].map((id) => ({
    id,
    object_type: "STAKEHOLDER",
    stakeholder_type: "INSTITUTION",
    name: { legal_name: `Fictional ${id}` },
  })),
];

function stock(
  id: string,
  quantity: string,
  stockClassId = "common",
  holder = "founder",
  date = first,
) {
  return {
    id: `issue-${id}`,
    object_type: "TX_STOCK_ISSUANCE",
    security_id: id,
    custom_id: id,
    stakeholder_id: holder,
    stock_class_id: stockClassId,
    date,
    quantity,
    share_price: price,
    security_law_exemptions: [],
    stock_legend_ids: [],
  };
}

function accepted(records: unknown, date = first) {
  const result = buildCapTable(records, date, policy);
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

it("reconciles original issuance, closing shares and both normalized views at each date", () => {
  const records = [
    ...base,
    {
      ...stock("rsa", "10"),
      issuance_type: "RSA",
      vestings: [
        { date: first, amount: "4" },
        { date: "2024-05-01", amount: "6" },
      ],
    },
    stock("preferred-lot", "3", "preferred", "operator"),
    {
      id: "transfer",
      object_type: "TX_STOCK_TRANSFER",
      security_id: "rsa",
      date: second,
      quantity: "4",
      resulting_security_ids: ["recipient"],
      balance_security_id: "balance",
    },
    stock("recipient", "4", "common", "operator", second),
    stock("balance", "6", "common", "founder", second),
    terms.records.find(({ id }) => id === "adjust-ratio")!,
    {
      id: "split",
      object_type: "TX_STOCK_CLASS_SPLIT",
      stock_class_id: "common",
      date: third,
      split_ratio: { numerator: "2", denominator: "1" },
    },
    {
      id: "retire",
      object_type: "TX_STOCK_CANCELLATION",
      security_id: "recipient",
      date: third,
      quantity: "8",
      reason_text: "Fictional cancellation",
    },
  ];

  // Initially 10 common + 3 preferred at 3/2. The transfer leaves the class
  // counts intact, while the ratio changes to 1/2. The split doubles both
  // common lots, then cancellation removes the eight-share recipient lot.
  for (const [date, raw, equivalent] of [
    [first, "13", "29/2"],
    [second, "13", "23/2"],
    [third, "15", "27/2"],
  ]) {
    const table = accepted(records, date);
    expect(table.issued.totalShares).toBe("13");
    expect(table.issued.byClass.map(({ shares }) => shares)).toEqual(["10", "3"]);
    expect(table.issued.byHolder.map(({ shares }) => shares)).toEqual(["10", "3"]);
    expect(table.outstanding.totalShares).toBe(raw);
    expect(table.asConverted.total).toEqual({
      kind: "complete",
      equivalent,
      basisClassId: "common",
    });
    expect(table.fullyDiluted.total).toEqual(table.asConverted.total);
  }

  const transferred = accepted(records, second);
  expect(transferred.outstanding.byClass[0].holdings).toMatchObject([
    { holderId: "founder", shares: "6", percentageOfClass: "60" },
    { holderId: "operator", shares: "4", percentageOfClass: "40" },
  ]);
  expect(transferred.outstanding.byHolder.map(({ shares }) => shares)).toEqual([
    "6",
    "7",
  ]);
  // 6 common for the founder, 4 common + 3/2 equivalents for the operator.
  expect(
    transferred.asConverted.byHolder.map(({ knownTotal, percentage }) => [
      knownTotal,
      percentage,
    ]),
  ).toMatchObject([
    [{ equivalent: "6" }, "1200/23"],
    [{ equivalent: "11/2" }, "1100/23"],
  ]);
  expect(
    transferred.asConverted.byClass.map(({ knownTotal, percentage }) => [
      knownTotal,
      percentage,
    ]),
  ).toMatchObject([
    [{ equivalent: "10" }, "2000/23"],
    [{ equivalent: "3/2" }, "300/23"],
  ]);
  expect(transferred.asConverted.entries).toContainEqual(
    expect.objectContaining({
      securityId: "preferred-lot",
      reportingQuantity: expect.objectContaining({
        equivalent: "3/2",
        roundedShares: "2",
        mechanism: expect.objectContaining({ sourceId: "adjust-ratio" }),
      }),
    }),
  );
  expect(transferred.vesting).toMatchObject({
    ok: true,
    value: {
      originals: [{ issuedQuantity: "10", atTrigger: { vestedQuantity: "4" } }],
      current: [
        {
          position: { securityId: "balance", quantity: "6" },
          vesting: { kind: "unresolved", sourceId: "transfer" },
        },
        {
          position: { securityId: "recipient", quantity: "4" },
          vesting: { kind: "unresolved", sourceId: "transfer" },
        },
      ],
    },
  });
  const last = accepted(records, third);
  expect(last.outstanding.entries[0].sourceIds).toEqual([
    "issue-balance",
    "transfer",
    "split",
  ]);
  expect(accepted([...records].reverse(), third)).toEqual(last);
});

it("composes the Lumen vesting, financing and fully diluted golden totals", () => {
  const directory = new URL("../test/fixtures/lumen-labs-ocf/", import.meta.url);
  const records = [
    manifest.issuer,
    ...[
      "financings",
      "stakeholders",
      "stock-classes",
      "stock-legend-templates",
      "stock-plans",
      "transactions",
      "valuations",
      "vesting-terms",
    ].flatMap((name) => {
      const source = readFileSync(new URL(`${name}.json`, directory), "utf8");
      return (JSON.parse(source) as { items: unknown[] }).items;
    }),
  ];
  const table = accepted(records, lumen.asOf);
  expect(table.issued.totalShares).toBe("9356000");
  expect(table.outstanding.totalShares).toBe("9250000");
  expect(
    Object.fromEntries(table.outstanding.byHolder.map(({ id, shares }) => [id, shares])),
  ).toEqual(lumen.commonByHolder);
  expect(
    Object.fromEntries(table.outstanding.byClass.map(({ id, shares }) => [id, shares])),
  ).toEqual(lumen.outstandingByClass);
  expect(table.fullyDiluted.total).toMatchObject({
    kind: "complete",
    equivalent: lumen.fullyDilutedShares,
    basisClassId: "lumen-common",
  });
  expect(table.fullyDiluted.byHolder.map(({ percentage }) => percentage)).toEqual([
    "213/4",
    "169/4",
    "9/2",
  ]);
  expect(table.fullyDiluted.byClass[0].percentage).toBe("100");
  expect(table.plans).toMatchObject({
    ok: true,
    value: [{ authorized: "800000", available: "450000" }],
  });
  if (!table.vesting.ok) throw new Error(table.vesting.code);
  expect(table.vesting.value.outstanding[0]).toMatchObject({
    vestedQuantity: "50000",
    unvestedQuantity: "250000",
  });
  expect(table.vesting.value.current).toContainEqual(
    expect.objectContaining({
      position: expect.objectContaining({
        securityId: "lumen-security-restricted-award",
      }),
      vesting: { kind: "resolved", vestedQuantity: "25000", unvestedQuantity: "0" },
    }),
  );
  expect(
    Object.fromEntries(
      table.unpricedInstruments.map(({ securityId, principal }) => [
        securityId,
        principal.amount,
      ]),
    ),
  ).toEqual(lumen.outstandingConvertiblePrincipalUsd);
  expect(JSON.parse(JSON.stringify(table.financings))).toEqual({
    ok: true,
    value: {
      financings: completed.lumen.financings,
      issuances: completed.lumen.issuances,
      linkedTransactions: completed.lumen.linkedTransactions,
    },
  });
  expect(accepted(records, "2025-03-15").asConverted.total.kind).toBe(
    "unavailable",
  );
  expect(accepted(records, "2025-05-01").asConverted.total.kind).toBe("complete");
});

it("retains unknown terms, unresolved rights and exact native quantities", () => {
  const unknownCommon = { ...common };
  delete unknownCommon.initial_shares_authorized;
  const table = accepted([
    issuer,
    unknownCommon,
    preferred,
    ...base.slice(3),
    stock("large", "9007199254740993"),
    {
      id: "issue-unknown-warrant",
      object_type: "TX_WARRANT_ISSUANCE",
      security_id: "unknown-warrant",
      custom_id: "unknown-warrant",
      stakeholder_id: "founder",
      date: first,
      security_law_exemptions: [],
      exercise_triggers: [],
    },
    {
      id: "unallocated",
      object_type: "STOCK_PLAN",
      plan_name: "Fictional reserve",
      stock_class_ids: ["preferred", "common"],
      initial_shares_reserved: "5",
    },
  ]);
  expect(table.stockClasses.map(({ authorization }) => authorization)).toEqual([
    expect.objectContaining({ kind: "unknown", sourceId: "common" }),
    expect.objectContaining({ kind: "unlimited", sourceId: "preferred" }),
  ]);
  expect(table.outstanding.totalShares).toBe("9007199254740993");
  expect(table.asConverted.total).toMatchObject({
    kind: "complete",
    equivalent: "9007199254740993",
  });
  expect(table.fullyDiluted.total).toEqual({ kind: "unavailable" });
  expect(table.fullyDiluted.byHolder.map(({ percentage }) => percentage)).toEqual([
    null,
    null,
  ]);
  expect(table.fullyDiluted.entries).toContainEqual(
    expect.objectContaining({
      securityId: "unknown-warrant",
      shares: null,
      sourceIds: ["issue-unknown-warrant"],
      warrantQuantity: expect.objectContaining({ kind: "missing" }),
    }),
  );
  expect(table.fullyDiluted.entries).toContainEqual(
    expect.objectContaining({
      kind: "available-reserve",
      stockClassId: null,
      candidateClassIds: ["common", "preferred"],
      shares: "5",
    }),
  );
});

it("handles a valid empty ledger and denies invalid inputs", () => {
  expect(accepted([issuer]).fullyDiluted).toMatchObject({
    total: { kind: "complete", equivalent: "0", basisClassId: null },
    byHolder: [],
    byClass: [],
  });
  expect(accepted(base, "2024-02-28")).toMatchObject({
    stockClasses: [],
    stakeholders: [],
    issuerAuthorization: null,
    outstanding: { totalShares: "0" },
  });
  expect(buildCapTable([], first, policy)).toMatchObject({
    ok: false,
    code: "issuer_count",
  });
  expect(buildCapTable(base, "2024-02-30", policy)).toMatchObject({
    ok: false,
    code: "invalid_cutoff",
  });
  expect(
    buildCapTable(base, first, "estimate" as CapTableDilutionPolicy),
  ).toMatchObject({ ok: false, code: "invalid_dilution_policy" });
  expect(buildCapTable([...base, stock("fractional", "1.5")], first, policy)).toMatchObject({
    ok: false,
    code: "invalid_stock_quantity",
    sourceId: "issue-fractional",
  });
});

it("loads the public entry point with native Node TypeScript stripping", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'import { buildCapTable } from "@opencharter/equity/server"; if (typeof buildCapTable !== "function") process.exitCode = 1;',
    ],
    { cwd: new URL("../", import.meta.url), encoding: "utf8" },
  );
  expect(result.status, result.stderr).toBe(0);
});
