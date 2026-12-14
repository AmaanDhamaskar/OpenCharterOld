import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import terms from "../test/golden/class-history.json";
import { buildAuthorizationHistory } from "./authorization-history.ts";
import { replayStock } from "./stock-replay.ts";

const [issuer, common, preferred] = terms.records;
const [formation, first, second, third, fourth, fifth, sixth] = [
  "2024-02-29",
  "2024-03-01",
  "2024-03-02",
  "2024-03-03",
  "2024-03-04",
  "2024-03-05",
  "2024-03-06",
];
const holder = {
  id: "holder",
  object_type: "STAKEHOLDER",
  stakeholder_type: "INSTITUTION",
  name: { legal_name: "Fictional holder" },
};

function issue(
  security_id: string,
  quantity: string,
  date = formation,
  stock_class_id = "common",
) {
  return {
    id: `issue-${security_id}`,
    object_type: "TX_STOCK_ISSUANCE",
    security_id,
    custom_id: `certificate-${security_id}`,
    stakeholder_id: holder.id,
    stock_class_id,
    date,
    quantity,
    share_price: { amount: "1", currency: "USD" },
    security_law_exemptions: [],
    stock_legend_ids: [],
  };
}

function amend(
  id: string,
  date: string,
  new_shares_authorized: string,
  stock_class_id?: string,
) {
  return stock_class_id === undefined
    ? {
        id,
        date,
        new_shares_authorized,
        object_type: "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT",
        issuer_id: issuer.id,
      }
    : {
        id,
        date,
        new_shares_authorized,
        object_type: "TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT",
        stock_class_id,
      };
}

function split(id: string, date: string, numerator = "2") {
  return {
    id,
    object_type: "TX_STOCK_CLASS_SPLIT",
    date,
    stock_class_id: "common",
    split_ratio: { numerator, denominator: "1" },
  };
}

function accepted(input: unknown, date: string) {
  const result = buildAuthorizationHistory(input, date);
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

const ratio = (numerator: bigint, denominator = 1n) => ({
  numerator,
  denominator,
});

it("loads the internal entry directly under native Node 24 TypeScript support", () => {
  const entry = new URL("./authorization-history.ts", import.meta.url).href;
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `
    import { buildAuthorizationHistory } from ${JSON.stringify(entry)};
    const result = buildAuthorizationHistory(${JSON.stringify([issuer, common, holder, issue("root", "6")])}, ${JSON.stringify(formation)});
    if (!result.ok || result.value.issuer.cutoff.outstanding !== 6n) process.exitCode = 1;
  `,
    ],
    { env: {}, encoding: "utf8", timeout: 10_000 },
  );
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
});

it("tracks separate closing issuer and class breaches, cures and recurrences", () => {
  const ledger = [
    { ...issuer, initial_shares_authorized: "8" },
    { ...common, initial_shares_authorized: "6" },
    { ...preferred, initial_shares_authorized: "2" },
    holder,
    issue("common-root", "6"),
    issue("preferred-root", "3", formation, "preferred"),
    amend("a-lower-common", first, "0", "common"),
    amend("z-restore-common", first, "6", "common"),
    amend("raise-issuer-to-nine", first, "9"),
    {
      id: "transfer",
      object_type: "TX_STOCK_TRANSFER",
      date: first,
      security_id: "common-root",
      quantity: "6",
      resulting_security_ids: ["transferred"],
    },
    issue("transferred", "6", first),
    split("split-common", second),
    {
      id: "reissue",
      object_type: "TX_STOCK_REISSUANCE",
      date: second,
      security_id: "transferred",
      split_transaction_id: "split-common",
      resulting_security_ids: ["reissued"],
    },
    issue("reissued", "12", second),
    {
      id: "convert",
      object_type: "TX_STOCK_CONVERSION",
      date: third,
      security_id: "preferred-root",
      quantity_converted: "3",
      resulting_security_ids: ["converted"],
    },
    issue("converted", "4", third),
    {
      id: "repurchase",
      object_type: "TX_STOCK_REPURCHASE",
      date: fourth,
      security_id: "converted",
      quantity: "4",
      price: { amount: "1", currency: "USD" },
    },
    amend("raise-common-to-twelve", fourth, "12", "common"),
    amend("raise-issuer-to-twelve", fifth, "12"),
    amend("lower-common-to-ten", sixth, "10", "common"),
  ];
  const before = structuredClone(ledger);
  expect(accepted(ledger, "2024-02-28")).toEqual({
    issuer: undefined,
    classes: [],
  });
  // The transfer conserves six common. The split doubles them to twelve;
  // conversion replaces three preferred with floor(3 * 3/2) = four common.
  // Repurchasing those four leaves twelve common and no preferred.
  for (const [date, commonShares, preferredShares] of [
    [formation, 6n, 3n],
    [first, 6n, 3n],
    [second, 12n, 3n],
    [third, 16n, 0n],
    [fourth, 12n, 0n],
    [fifth, 12n, 0n],
    [sixth, 12n, 0n],
  ] as const) {
    const result = accepted(ledger, date);
    const stock = replayStock(ledger, date);
    if (!stock.ok) throw new Error(stock.code);
    expect(result.issuer!.cutoff.outstanding).toBe(
      commonShares + preferredShares,
    );
    expect(result.classes.map(({ cutoff }) => cutoff.outstanding)).toEqual([
      commonShares,
      preferredShares,
    ]);
    for (const { id, cutoff } of result.classes) {
      const shares = stock.value.positions
        .filter(({ stockClassId }) => id === stockClassId)
        .reduce((total, { quantity }) => total + quantity, 0n);
      expect(cutoff.outstanding).toBe(shares);
    }
  }
  const transferDay = accepted(ledger, first);
  expect(transferDay.classes[0].breaches).toEqual([]);
  expect(transferDay.classes[0].cutoff).toMatchObject({
    authorization: { sourceId: "z-restore-common" },
    quantityEvidence: { date: formation, sourceIds: ["issue-common-root"] },
  });
  expect(
    accepted(ledger, second).issuer!.breaches[1].resolution,
  ).toBeUndefined();
  expect(accepted(ledger, third).issuer!.cutoff).toMatchObject({
    outstanding: 16n,
    excess: ratio(7n),
    quantityEvidence: {
      date: third,
      sourceIds: ["convert", "issue-converted"],
    },
  });
  const result = accepted(ledger, sixth);
  expect(result.issuer!.breaches).toMatchObject([
    {
      first: {
        date: formation,
        outstanding: 9n,
        authorization: { sourceId: "issuer" },
        excess: ratio(1n),
        quantityEvidence: {
          date: formation,
          sourceIds: ["issue-common-root", "issue-preferred-root"],
        },
      },
      resolution: {
        date: first,
        outstanding: 9n,
        authorization: { sourceId: "raise-issuer-to-nine" },
        excess: ratio(0n),
      },
    },
    {
      first: {
        date: second,
        outstanding: 15n,
        excess: ratio(6n),
        quantityEvidence: {
          date: second,
          sourceIds: ["issue-reissued", "reissue", "split-common"],
        },
      },
      resolution: {
        date: fifth,
        outstanding: 12n,
        authorization: { sourceId: "raise-issuer-to-twelve" },
        quantityEvidence: { date: fourth, sourceIds: ["repurchase"] },
        excess: ratio(0n),
      },
    },
  ]);
  expect(result.classes[0].breaches).toMatchObject([
    {
      first: { date: second, outstanding: 12n, excess: ratio(6n) },
      resolution: {
        date: fourth,
        outstanding: 12n,
        authorization: { sourceId: "raise-common-to-twelve" },
        excess: ratio(0n),
      },
    },
    {
      first: {
        date: sixth,
        outstanding: 12n,
        authorization: { sourceId: "lower-common-to-ten" },
        excess: ratio(2n),
      },
      resolution: undefined,
    },
  ]);
  expect(result.classes[1].breaches).toMatchObject([
    {
      first: { date: formation, outstanding: 3n, excess: ratio(1n) },
      resolution: {
        date: third,
        outstanding: 0n,
        quantityEvidence: { date: third, sourceIds: ["convert"] },
      },
    },
  ]);
  expect(accepted([...ledger].reverse(), sixth)).toEqual(result);
  expect(ledger).toEqual(before);
  expect(
    Object.isFrozen(
      result.classes[0].breaches[0].first.quantityEvidence!.sourceIds,
    ),
  ).toBe(true);
});

it("keeps the issuer breach open when a one-for-one conversion moves an entire balance between classes", () => {
  const [right] = preferred.conversion_rights!;
  const ledger = [
    { ...issuer, initial_shares_authorized: "1" },
    { ...common, initial_shares_authorized: "1" },
    {
      ...preferred,
      initial_shares_authorized: "1",
      conversion_rights: [
        {
          ...right,
          conversion_mechanism: {
            ...right.conversion_mechanism,
            ratio: { numerator: "1", denominator: "1" },
          },
        },
      ],
    },
    holder,
    issue("preferred-root", "2", formation, "preferred"),
    {
      id: "convert",
      object_type: "TX_STOCK_CONVERSION",
      date: first,
      security_id: "preferred-root",
      quantity_converted: "2",
      resulting_security_ids: ["common-result"],
    },
    issue("common-result", "2", first),
  ];
  const result = accepted(ledger, first);
  expect(result.issuer!.breaches).toMatchObject([
    { first: { date: formation, excess: ratio(1n) }, resolution: undefined },
  ]);
  expect(result.issuer!.cutoff).toMatchObject({
    outstanding: 2n,
    quantityEvidence: { date: formation, sourceIds: ["issue-preferred-root"] },
  });
  expect(result.classes[0].breaches).toMatchObject([
    { first: { date: first, excess: ratio(1n) }, resolution: undefined },
  ]);
  expect(result.classes[1].breaches).toMatchObject([
    {
      first: { date: formation, excess: ratio(1n) },
      resolution: { date: first, outstanding: 0n },
    },
  ]);
});

it("distinguishes unknown, not applicable, unlimited, unseen and exact zero", () => {
  const ledger = [
    issuer,
    holder,
    { ...common, initial_shares_authorized: "0" },
    preferred,
    {
      ...common,
      id: "not-applicable",
      initial_shares_authorized: "NOT APPLICABLE",
    },
    { ...common, id: "future", board_approval_date: third },
    issue("transient", "7", first),
    {
      id: "cancel",
      object_type: "TX_STOCK_CANCELLATION",
      date: first,
      security_id: "transient",
      quantity: "7",
      reason_text: "Fictional cancellation",
    },
    issue("active", "1", second),
    issue("unlimited", "2", first, "preferred"),
    issue("uncapped-record", "3", first, "not-applicable"),
  ];
  const firstDay = accepted(ledger, first);
  expect(firstDay.issuer!.cutoff).toMatchObject({
    authorization: { kind: "unknown" },
    outstanding: 5n,
    excess: undefined,
  });
  expect(firstDay.classes).toMatchObject([
    {
      id: "common",
      cutoff: {
        authorization: { kind: "limited" },
        outstanding: 0n,
        excess: ratio(0n),
      },
      breaches: [],
    },
    {
      id: "not-applicable",
      cutoff: {
        authorization: { kind: "not-applicable" },
        outstanding: 3n,
        excess: undefined,
      },
      breaches: [],
    },
    {
      id: "preferred",
      cutoff: {
        authorization: { kind: "unlimited" },
        outstanding: 2n,
        excess: undefined,
      },
      breaches: [],
    },
  ]);
  expect(firstDay.classes[0].cutoff.authorization).toMatchObject({
    shares: ratio(0n),
  });
  expect(accepted(ledger, second).classes[0].breaches).toMatchObject([
    { first: { date: second, excess: ratio(1n) }, resolution: undefined },
  ]);
  expect(accepted(ledger, third).classes.map(({ id }) => id)).toEqual([
    "common",
    "future",
    "not-applicable",
    "preferred",
  ]);
});

it("preserves fractional excess beyond safe integers and large component counts", () => {
  const maximum = 10n ** 508n;
  const records = [
    { ...issuer, initial_shares_authorized: "9007199254740992.5" },
    { ...common, initial_shares_authorized: "0.5" },
    holder,
    issue("large", "9007199254740993"),
    {
      id: "retire",
      object_type: "TX_STOCK_CANCELLATION",
      date: first,
      security_id: "large",
      quantity: "9007199254740993",
      reason_text: "Fictional cancellation",
    },
    issue("new", "1", second),
    ...Array.from({ length: 4 }, (_, index) =>
      split(`split-${index}`, third, (10n ** 127n).toString()),
    ),
    amend("fractional-limit", third, "0.0000000001", "common"),
  ];
  const result = accepted(records, third);
  expect(result.issuer!.breaches[0].first.excess).toEqual(ratio(1n, 2n));
  expect(result.issuer!.breaches[0].resolution?.date).toBe(first);
  expect(result.classes[0].cutoff.outstanding).toBe(maximum);
  const denominator = 10n ** 10n;
  expect(result.classes[0].cutoff.excess).toEqual(
    ratio(maximum * denominator - 1n, denominator),
  );
});

it("bounds sparse histories and preserves stock replay's split work denial", () => {
  const syntheticDates = 1500;
  const inactiveClasses = 1200;
  const date = (index: number) =>
    new Date(Date.UTC(2030, 0, 1 + index)).toISOString().slice(0, 10);
  const records = [
    { ...issuer, initial_shares_authorized: "0" },
    { ...common, initial_shares_authorized: "0" },
    holder,
    ...Array.from({ length: inactiveClasses }, (_, index) => ({
      ...common,
      id: `idle-${index}`,
    })),
    ...Array.from({ length: syntheticDates }, (_, index) =>
      issue(`daily-${index}`, "1", date(index)),
    ),
  ];
  const result = accepted(records, date(syntheticDates));
  expect(result.classes).toHaveLength(inactiveClasses + 1);
  expect(
    result.classes
      .filter(({ breaches }) => breaches.length > 0)
      .map(({ id }) => id),
  ).toEqual(["common"]);
  expect(result.issuer!.breaches).toMatchObject([
    { first: { date: date(0), outstanding: 1n }, resolution: undefined },
  ]);
  expect(result.issuer!.cutoff.outstanding).toBe(BigInt(syntheticDates));

  const splitRecords = [
    issuer,
    common,
    holder,
    ...Array.from({ length: 400 }, (_, index) => issue(`root-${index}`, "2")),
    ...Array.from({ length: 250 }, (_, index) =>
      split(`identity-${index}`, first, "1"),
    ),
  ];
  expect(accepted(splitRecords, first).issuer!.cutoff.outstanding).toBe(800n);
  expect(
    buildAuthorizationHistory(
      [...splitRecords, split("z-beyond-bound", first, "1")],
      first,
    ),
  ).toMatchObject({
    ok: false,
    code: "stock_split_work_limit",
    sourceId: "z-beyond-bound",
  });
});

it("propagates invalid civil cutoffs and exact authorization and stock denials", () => {
  expect(
    buildAuthorizationHistory([issuer, common], "2024-02-30"),
  ).toMatchObject({ ok: false, code: "invalid_cutoff" });
  expect(
    buildAuthorizationHistory(
      [{ ...issuer, initial_shares_authorized: "-1" }, common],
      formation,
    ),
  ).toMatchObject({
    ok: false,
    code: "invalid_authorization",
    sourceId: "issuer",
  });
  expect(
    buildAuthorizationHistory(
      [issuer, common, holder, issue("partial", "0.5")],
      formation,
    ),
  ).toMatchObject({
    ok: false,
    code: "invalid_stock_quantity",
    sourceId: "issue-partial",
  });
});
