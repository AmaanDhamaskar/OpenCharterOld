import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import manifest from "../test/fixtures/lumen-labs-ocf/manifest.json";
import classes from "../test/golden/class-history.json";
import golden from "../test/golden/completed-financings.json";
import { describeCompletedFinancings } from "./completed-financings.ts";
import { replayInstruments } from "./instrument-replay.ts";

const lumen = new URL("../test/fixtures/lumen-labs-ocf/", import.meta.url);
const lumenRecords = [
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
    const file = readFileSync(new URL(`${name}.json`, lumen), "utf8");
    return (JSON.parse(file) as { items: unknown[] }).items;
  }),
];

const first = "2024-03-01";
const second = "2024-03-02";
const third = "2024-03-03";
const [issuer, common] = classes.records;
const plan = {
  id: "plan",
  object_type: "STOCK_PLAN",
  stock_class_ids: ["common"],
  plan_name: "Fictional plan",
  initial_shares_reserved: "10",
};
const base = [
  issuer,
  common,
  plan,
  ...["a", "b"].map((id) => ({
    id,
    object_type: "STAKEHOLDER",
    stakeholder_type: "INSTITUTION",
    name: { legal_name: "Fictional Holders" },
  })),
];

function issue(id: string, date = first, stakeholder_id = "a") {
  return {
    id: `issue-${id}`,
    date,
    security_id: `security-${id}`,
    stakeholder_id,
    custom_id: id,
    security_law_exemptions: [],
  };
}

function stock(id: string, date = first, holder = "a") {
  return {
    ...issue(id, date, holder),
    object_type: "TX_STOCK_ISSUANCE",
    stock_class_id: "common",
    stock_legend_ids: [],
    share_price: { amount: "0", currency: "USD" },
    quantity: "1",
  };
}

const rsu = {
  ...issue("rsu", first, "b"),
  object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
  stock_plan_id: "plan",
  compensation_type: "RSU",
  quantity: "2",
  early_exercisable: false,
  termination_exercise_windows: [],
  expiration_date: null,
};

function financing(id: string, date: string, ...issuance_ids: string[]) {
  return { id, object_type: "FINANCING", name: id, date, issuance_ids };
}

function checked(input: unknown, asOf: string) {
  const result = replayInstruments(input, asOf);
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

function history(input: unknown, asOf: string) {
  const result = describeCompletedFinancings(
    checked(input, asOf).stock.history.snapshot,
  );
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

it("describes the Lumen bridge note, converted shares and both SAFEs after repurchase", () => {
  const { cutoff, financings, issuances, linkedTransactions } = golden.lumen;
  const replay = checked(lumenRecords, cutoff);
  expect(
    replay.stock.positions.some(
      ({ securityId }) => securityId === "lumen-security-bridge-preferred",
    ),
  ).toBe(false);
  const result = describeCompletedFinancings(replay.stock.history.snapshot);
  expect(JSON.parse(JSON.stringify(result))).toStrictEqual({
    ok: true,
    value: { financings, issuances, linkedTransactions },
  });
});

it.each(golden.lumen.asOfCounts)(
  "applies the inclusive cutoff $date to events and their links",
  ({ date, financings, links }) => {
    const result = history(lumenRecords, date);
    expect(result.financings).toHaveLength(financings);
    expect(result.linkedTransactions).toHaveLength(links);
  },
);

it("keeps exact stock consideration, currencies and missing amounts in their source rows", () => {
  const {
    quantity,
    considerationText,
    recordedAmounts,
    sharePriceTimesQuantity,
  } = golden.stock;
  const equipmentStock = {
    ...stock("equipment"),
    quantity,
    consideration_text: considerationText,
    share_price: {
      amount: recordedAmounts[0].amount,
      currency: recordedAmounts[0].currency,
    },
    cost_basis: {
      amount: recordedAmounts[1].amount,
      currency: recordedAmounts[1].currency,
    },
  };
  const warrant = {
    ...issue("warrant"),
    object_type: "TX_WARRANT_ISSUANCE",
    purchase_price: { amount: "10.00", currency: "GBP" },
    exercise_triggers: [],
  };
  const input = [
    ...base,
    equipmentStock,
    rsu,
    warrant,
    financing("financing-second", second, equipmentStock.id),
    financing("financing-b", first, warrant.id),
    financing("financing-a", first, warrant.id, rsu.id, equipmentStock.id),
  ];
  const result = history(input, second);
  const reversed = [...input]
    .reverse()
    .map((record) =>
      "issuance_ids" in record
        ? { ...record, issuance_ids: [...record.issuance_ids].reverse() }
        : record,
    );
  expect(history(reversed, second)).toStrictEqual(result);
  expect(result.financings).toEqual([
    {
      financingId: "financing-a",
      name: "financing-a",
      date: first,
      issuanceIds: ["issue-equipment", "issue-rsu", "issue-warrant"],
    },
    {
      financingId: "financing-b",
      name: "financing-b",
      date: first,
      issuanceIds: ["issue-warrant"],
    },
    {
      financingId: "financing-second",
      name: "financing-second",
      date: second,
      issuanceIds: ["issue-equipment"],
    },
  ]);
  expect(result.issuances).toMatchObject([
    {
      investor: { id: "a" },
      quantity,
      considerationText,
      recordedAmounts,
      sharePriceTimesQuantity,
    },
    {
      investor: { id: "b" },
      instrument: { compensationType: "RSU" },
      quantity: "2",
      recordedAmounts: [],
      sharePriceTimesQuantity: undefined,
    },
    {
      objectType: "TX_WARRANT_ISSUANCE",
      quantity: undefined,
      recordedAmounts: [
        { field: "purchase_price", amount: "10.00", currency: "GBP" },
      ],
      sharePriceTimesQuantity: undefined,
    },
  ]);
});

it("retains a repurchase balance and only the later transactions in its lineage", () => {
  const original = { ...stock("original"), quantity: "3" };
  const balance = stock("balance", second);
  const transferred = stock("transferred", third, "b");
  const unrelated = stock("unrelated");
  const repurchase = {
    id: "repurchase",
    object_type: "TX_STOCK_REPURCHASE",
    date: second,
    security_id: original.security_id,
    quantity: "2",
    price: { amount: "5.00", currency: "USD" },
    balance_security_id: balance.security_id,
  };
  const input = [
    ...base,
    original,
    balance,
    transferred,
    unrelated,
    repurchase,
    {
      id: "transfer",
      object_type: "TX_STOCK_TRANSFER",
      date: third,
      security_id: balance.security_id,
      quantity: "1",
      resulting_security_ids: [transferred.security_id],
    },
    {
      id: "unrelated-buyback",
      object_type: "TX_STOCK_REPURCHASE",
      date: second,
      security_id: unrelated.security_id,
      quantity: "1",
      price: repurchase.price,
    },
    financing("balance-financing", second, balance.id),
  ];
  const result = history(input, third);
  expect(result.issuances).toMatchObject([
    {
      issuanceId: balance.id,
      parent: {
        transactionId: "repurchase",
        objectType: "TX_STOCK_REPURCHASE",
        role: "balance",
      },
    },
  ]);
  expect(result.linkedTransactions).toMatchObject([
    {
      transactionId: "repurchase",
      results: [],
      sources: [{ issuanceId: original.id }],
      balance: { issuanceId: balance.id },
    },
    {
      transactionId: "transfer",
      results: [{ issuanceId: transferred.id }],
      sources: [{ issuanceId: balance.id }],
    },
  ]);
});

it("shows the recorded release before settlement and its result on settlement day", () => {
  const releasedStock = { ...stock("released", third, "b"), quantity: "2" };
  const release = {
    id: "release",
    object_type: "TX_EQUITY_COMPENSATION_RELEASE",
    date: second,
    settlement_date: third,
    security_id: rsu.security_id,
    quantity: "2",
    release_price: { amount: "0", currency: "USD" },
    resulting_security_ids: [releasedStock.security_id],
  };
  const input = [
    ...base,
    rsu,
    release,
    releasedStock,
    financing("award-financing", first, rsu.id),
    financing("release-financing", third, releasedStock.id),
  ];
  const pending = history(input, second);
  expect(pending.issuances.map(({ issuanceId }) => issuanceId)).toEqual([
    rsu.id,
  ]);
  expect(pending.linkedTransactions).toMatchObject([
    {
      transactionId: "release",
      date: second,
      settlementDate: third,
      results: [],
    },
  ]);
  const settled = history(input, third);
  expect(settled.linkedTransactions).toMatchObject([
    {
      transactionId: "release",
      results: [
        {
          issuanceId: releasedStock.id,
          securityId: releasedStock.security_id,
          date: third,
        },
      ],
    },
  ]);
  expect(
    settled.issuances.find(({ issuanceId }) => issuanceId === releasedStock.id),
  ).toMatchObject({
    parent: { transactionId: "release", role: "result" },
    recordedAmounts: [{ field: "share_price", amount: "0", currency: "USD" }],
    sharePriceTimesQuantity: { amount: "0", currency: "USD" },
  });
});

it("walks a long same-day transfer lineage once across repeated associations", () => {
  const length = 600;
  const issuances = Array.from({ length: length + 1 }, (_, index) =>
    stock(`${index}`, index ? second : first),
  );
  const transfers = issuances.slice(1).map((issuance, index) => ({
    id: `transfer-${length - index}`,
    object_type: "TX_STOCK_TRANSFER",
    date: second,
    security_id: issuances[index].security_id,
    quantity: "1",
    resulting_security_ids: [issuance.security_id],
  }));
  const events = Array.from({ length: 80 }, (_, index) =>
    financing(`financing-${index}`, first, "issue-0"),
  );
  const result = history(
    [...base, ...issuances, ...transfers, ...events].reverse(),
    second,
  );
  expect(result.financings).toHaveLength(events.length);
  expect(result.issuances.map(({ issuanceId }) => issuanceId)).toEqual([
    "issue-0",
  ]);
  expect(
    result.linkedTransactions.map(({ transactionId }) => transactionId),
  ).toEqual(transfers.map(({ id }) => id));
  expect(result.linkedTransactions.at(-1)?.results).toEqual([
    { issuanceId: "issue-600", securityId: "security-600", date: second },
  ]);
});

it.each([
  { ids: ["security-future"], code: "wrong_reference_type" },
  { ids: ["issue-missing"], code: "missing_reference" },
  { ids: ["issue-future"], code: "invalid_date_order" },
  { ids: ["issue-today", "issue-today"], code: "duplicate_edge" },
])(
  "requires T15 to deny invalid financing associations ($code)",
  ({ ids, code }) => {
    expect(
      replayInstruments(
        [
          ...base,
          stock("today"),
          stock("future", second),
          financing("denied", first, ...ids),
        ],
        first,
      ),
    ).toMatchObject({ ok: false, code });
  },
);

it("returns a bounded numeric failure instead of an approximate valuation", () => {
  const oversized = {
    ...stock("oversized"),
    share_price: { amount: "9".repeat(129), currency: "EUR" },
  };
  const input = [
    ...base,
    oversized,
    financing("large-price", first, oversized.id),
  ];
  expect(
    describeCompletedFinancings(checked(input, first).stock.history.snapshot),
  ).toMatchObject({
    ok: false,
    code: "financing_value_limit",
    sourceId: oversized.id,
  });
});
