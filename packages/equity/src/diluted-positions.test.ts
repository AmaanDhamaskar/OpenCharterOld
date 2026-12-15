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
import classHistory from "../test/golden/class-history.json";
import golden from "../test/golden/diluted-positions.json";
import lumen from "../test/golden/lumen-labs-cap-totals.json";
import { reconcileAwardVesting } from "./award-vesting-balances.ts";
import { buildDilutedPositions } from "./diluted-positions.ts";
import { ExactValue } from "./exact-value.ts";
import { replayInstruments } from "./instrument-replay.ts";
import { replayPlans } from "./plan-replay.ts";
import { replayWarrants } from "./warrant-replay.ts";

const first = "2024-03-01";
const second = "2024-03-02";
const delivery = "2024-03-04";
const after = "2024-03-05";
const [issuer, common, preferred] = classHistory.records;
const price = { currency: "USD", amount: "1" };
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
const lumenRecords = [
  manifest.issuer,
  ...financings.items,
  ...stakeholders.items,
  ...classes.items,
  ...legends.items,
  ...plans.items,
  ...transactions.items,
  ...valuations.items,
  ...vesting.items,
];

function stock(
  id: string,
  shares: string,
  stockClassId = "common",
  holder = "founder",
  date = first,
) {
  return {
    object_type: "TX_STOCK_ISSUANCE",
    id: `issue-${id}`,
    security_id: id,
    stakeholder_id: holder,
    custom_id: id,
    security_law_exemptions: [],
    stock_legend_ids: [],
    date,
    stock_class_id: stockClassId,
    quantity: shares,
    share_price: price,
  };
}

function plan(shares: string, ...stockClassIds: string[]) {
  return {
    object_type: "STOCK_PLAN",
    id: "plan",
    plan_name: "Fictional plan",
    initial_shares_reserved: shares,
    stock_class_ids: stockClassIds,
    board_approval_date: first,
  };
}

function grant(id: string, shares: string, compensationType: string) {
  return {
    object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
    id: `issue-${id}`,
    security_id: id,
    stakeholder_id: "operator",
    custom_id: id,
    security_law_exemptions: [],
    termination_exercise_windows: [],
    date: first,
    stock_plan_id: "plan",
    compensation_type: compensationType,
    early_exercisable: false,
    expiration_date: delivery,
    quantity: shares,
    vestings: [{ date: first, amount: shares }],
  };
}

function warrant(id: string, stockClassId: string) {
  return {
    object_type: "TX_WARRANT_ISSUANCE",
    id: `issue-${id}`,
    security_id: id,
    stakeholder_id: "operator",
    custom_id: id,
    security_law_exemptions: [],
    date: first,
    quantity: "3",
    quantity_source: "INSTRUMENT_FIXED",
    exercise_price: price,
    purchase_price: price,
    warrant_expiration_date: delivery,
    exercise_triggers: [
      {
        type: "ELECTIVE_AT_WILL",
        trigger_id: "elect",
        conversion_right: {
          type: "WARRANT_CONVERSION_RIGHT",
          converts_to_stock_class_id: stockClassId,
          conversion_mechanism: {
            type: "FIXED_AMOUNT_CONVERSION",
            converts_to_quantity: "3",
          },
        },
      },
    ],
  };
}

const option = { ...grant("option", "4", "OPTION_NSO"), exercise_price: price };
const rsu = grant("rsu", "6", "RSU");
const exercise = {
  object_type: "TX_EQUITY_COMPENSATION_EXERCISE",
  id: "exercise-option",
  date: second,
  quantity: "2",
  security_id: "option",
  resulting_security_ids: ["option-stock"],
};
const release = {
  object_type: "TX_EQUITY_COMPENSATION_RELEASE",
  id: "release-rsu",
  date: second,
  quantity: "3",
  security_id: "rsu",
  settlement_date: delivery,
  release_price: price,
  resulting_security_ids: ["rsu-stock"],
};
const exerciseWarrant = {
  object_type: "TX_WARRANT_EXERCISE",
  id: "exercise-warrant",
  date: second,
  security_id: "warrant",
  trigger_id: "elect",
  resulting_security_ids: ["warrant-stock"],
};
const mixed = [
  ...base,
  stock("common-stock", "5"),
  stock("preferred-stock", "1", "preferred"),
  plan("20", "preferred"),
  option,
  rsu,
  warrant("warrant", "preferred"),
  exercise,
  stock("option-stock", "2", "preferred", "operator", second),
  release,
  stock("rsu-stock", "3", "preferred", "operator", delivery),
  exerciseWarrant,
  stock("warrant-stock", "3", "preferred", "operator", second),
];

function run(records: readonly unknown[], asOf = first) {
  const instruments = replayInstruments(records, asOf);
  if (!instruments.ok) throw new Error(instruments.code);
  return buildDilutedPositions(instruments.value, {
    awardVesting: reconcileAwardVesting(instruments.value),
    plans: replayPlans(instruments.value),
    warrants: replayWarrants(instruments.value.stock, asOf),
  });
}

function percentageBoundaryRecords(ratioDenominator: bigint) {
  const [right] = preferred.conversion_rights ?? [];
  return [
    issuer,
    common,
    {
      ...preferred,
      conversion_rights: [
        {
          ...right,
          conversion_mechanism: {
            ...right.conversion_mechanism,
            ratio: { numerator: "1", denominator: String(ratioDenominator) },
          },
        },
      ],
    },
    ...base.slice(3),
    stock("founder-common", "6"),
    stock("operator-common", "6", "common", "operator"),
    stock("founder-preferred", "1", "preferred"),
    stock(
      "operator-preferred",
      String(ratioDenominator - 1n),
      "preferred",
      "operator",
    ),
    ...Array.from({ length: 4 }, (_, index) => ({
      id: `split-common-${index}`,
      object_type: "TX_STOCK_CLASS_SPLIT",
      date: second,
      stock_class_id: "common",
      split_ratio: { numerator: `1${"0".repeat(127)}`, denominator: "1" },
    })),
  ];
}

type View = ReturnType<typeof run>;

function fraction(value: ExactValue) {
  return `${value.numerator}/${value.denominator}`;
}

function total(view: View) {
  if (view.total.kind !== "complete") throw new Error(view.problems.join(", "));
  expect(view.problems).toEqual([]);
  expect(view.replayProblems).toEqual([]);
  return fraction(view.total.equivalent);
}

function rows(group: View["byHolder"]) {
  return group.map(({ id, knownTotal, percentage }) => {
    if (knownTotal.kind !== "complete" || percentage === null)
      throw new Error("Expected a complete reporting row");
    return [id, fraction(knownTotal.equivalent), fraction(percentage)];
  });
}

function kinds(entries: View["entries"]) {
  const shares = new Map<string, ExactValue>();
  for (const { kind, reportingQuantity } of entries) {
    if (reportingQuantity?.kind !== "known") continue;
    const { equivalent } = reportingQuantity;
    const previous = shares.get(kind);
    shares.set(kind, previous?.add(equivalent) ?? equivalent);
  }
  return {
    stock: "0/1",
    award: "0/1",
    "pending-delivery": "0/1",
    warrant: "0/1",
    "available-reserve": "0/1",
    ...Object.fromEntries(
      [...shares].map(([kind, equivalent]) => [kind, fraction(equivalent)]),
    ),
  };
}

function expectUnavailable(view: View, problems: View["problems"]) {
  expect(view.total.kind).toBe("unavailable");
  expect(view.problems).toEqual(problems);
  expect(
    [...view.byHolder, ...view.byClass].map(({ percentage }) => percentage),
  ).toEqual(Array(view.byHolder.length + view.byClass.length).fill(null));
}

describe("fully diluted positions", () => {
  it("reconciles Lumen and separates SAFE principal", () => {
    const view = run(lumenRecords, lumen.asOf);
    expect(total(view)).toBe(`${lumen.fullyDilutedShares}/1`);
    expect(kinds(view.entries)).toMatchObject({
      stock: "9250000/1",
      award: "300000/1",
      "available-reserve": "450000/1",
      warrant: "0/1",
      "pending-delivery": "0/1",
    });
    expect(rows(view.byHolder)).toEqual([
      ["lumen-holder-founder-a", "5325000/1", "213/4"],
      ["lumen-holder-founder-b", "4225000/1", "169/4"],
      [null, "450000/1", "9/2"],
    ]);
    expect(rows(view.byClass)).toEqual([
      ["lumen-common", "10000000/1", "100/1"],
    ]);
    expect(
      view.unpricedInstruments.map(({ securityId, principal }) => [
        securityId,
        principal.currency,
        fraction(principal.amount),
      ]),
    ).toEqual([
      ["lumen-security-safe-a", "USD", "200000/1"],
      ["lumen-security-safe-b", "USD", "800000/1"],
    ]);
    expect(view.entries.some(({ id }) => id.includes("issue-safe"))).toBe(
      false,
    );
  });

  it.each(golden.checkpoints)(
    "conserves both groupings through exercise and delivery on $asOf",
    ({ asOf, ...buckets }) => {
      const view = run(mixed, asOf);
      expect(total(view)).toBe(golden.total);
      expect(kinds(view.entries)).toEqual(buckets);
      expect(rows(view.byHolder)).toEqual(golden.byHolder);
      expect(rows(view.byClass)).toEqual(golden.byClass);
      expect(
        view.entries.find(({ id }) => id === "issue-preferred-stock"),
      ).toMatchObject({
        shares: 1n,
        stockClassId: "preferred",
        reportingQuantity: {
          basisClassId: "common",
          roundedShares: 1n,
          mechanism: { sourceId: "preferred", rounding: "floor" },
        },
      });
      const reversed = run([...mixed].reverse(), asOf);
      expect(reversed.entries).toEqual(view.entries);
      expect(rows(reversed.byHolder)).toEqual(rows(view.byHolder));
      expect(rows(reversed.byClass)).toEqual(rows(view.byClass));
    },
  );

  it("attributes a pending release once to its holder and source award", () => {
    const view = run(mixed, second);
    expect(view.entries.find(({ id }) => id === release.id)).toMatchObject({
      kind: "pending-delivery",
      holderId: "operator",
      stockClassId: "preferred",
      shares: 3n,
      sourceIds: [release.id, rsu.id],
      resultSecurityIds: ["rsu-stock"],
      settlesOn: delivery,
    });
    const settled = run(mixed, delivery);
    expect(settled.entries.some(({ id }) => id === release.id)).toBe(false);
    expect(
      settled.entries.find(({ id }) => id === "issue-rsu-stock"),
    ).toMatchObject({
      kind: "stock",
      shares: 3n,
      sourceIds: ["issue-rsu-stock", release.id],
    });
  });

  it("keeps uncertain warrant rights through expiry", () => {
    const estimated = {
      ...warrant("estimated", "common"),
      quantity: "3.125",
      quantity_source: "HUMAN_ESTIMATED",
    };
    const missing = warrant("missing", "common");
    const trigger = missing.exercise_triggers[0];
    const futureTarget = {
      ...warrant("unknown-target", "common"),
      exercise_triggers: [
        {
          ...trigger,
          conversion_right: {
            ...trigger.conversion_right,
            converts_to_future_round: true,
          },
        },
      ],
    };
    const noQuantity = Object.fromEntries(
      Object.entries(missing).filter(
        ([key]) => key !== "quantity" && key !== "quantity_source",
      ),
    );
    const records = [
      ...base,
      stock("issued", "2"),
      estimated,
      noQuantity,
      futureTarget,
    ];
    const view = run(records, delivery);
    expectUnavailable(view, [
      "missing-quantity",
      "reported-quantity",
      "unresolved-source-class",
    ]);
    expect(view.knownTotal).toMatchObject({
      kind: "complete",
      basisClassId: "common",
    });
    expect(view.entries.find(({ id }) => id === estimated.id)).toMatchObject({
      shares: null,
      stockClassId: "common",
      warrantQuantity: {
        kind: "reported",
        decimal: "3.125",
        source: "HUMAN_ESTIMATED",
      },
    });
    const unknown = view.entries.find(({ id }) => id === futureTarget.id);
    expect(unknown).toMatchObject({
      holderId: "operator",
      shares: 3n,
      stockClassId: null,
    });
    const expired = run(records, after);
    expect(total(expired)).toBe("2/1");
    expect(expired.entries.map(({ id }) => id)).toEqual(["issue-issued"]);
    expect(kinds(run(mixed, after).entries)).toMatchObject({ award: "0/1" });
  });

  it("keeps unknown classes and overdrawn reserves visible", () => {
    const ambiguous = run([...base, plan("20", "common", "preferred"), option]);
    expectUnavailable(ambiguous, ["unresolved-source-class"]);
    expect(ambiguous.byClass).toMatchObject([
      { id: null, entries: [{ shares: 4n }, { shares: 16n }] },
    ]);
    expect(ambiguous.byHolder.at(-1)).toMatchObject({
      id: null,
      entries: [{ holderId: null, candidateClassIds: ["common", "preferred"] }],
    });

    const amendment = {
      object_type: "TX_STOCK_PLAN_POOL_ADJUSTMENT",
      id: "restore-reserve",
      date: second,
      stock_plan_id: "plan",
      shares_reserved: "10",
    };
    const records = [...base, plan("3", "common"), option, amendment];
    const overdrawn = run(records);
    expectUnavailable(overdrawn, ["overdrawn-reserve"]);
    expect(overdrawn.entries.find(({ id }) => id === "plan")).toMatchObject({
      shares: -1n,
      reportingQuantity: null,
    });
    const recovered = run(records, second);
    expect(total(recovered)).toBe("10/1");
    expect(recovered.entries.find(({ id }) => id === "plan")).toMatchObject({
      shares: 6n,
      sourceIds: ["plan", amendment.id],
    });
  });

  it("shows known entries when a dated replay fails", () => {
    const automatic = warrant("automatic", "common");
    const trigger = automatic.exercise_triggers[0];
    const split = {
      id: "split",
      object_type: "TX_STOCK_CLASS_SPLIT",
      date: second,
      stock_class_id: "common",
      split_ratio: { numerator: "2", denominator: "1" },
    };
    const view = run(
      [
        ...base,
        stock("known", "2"),
        plan("20", "common"),
        option,
        split,
        {
          ...automatic,
          exercise_triggers: [
            { ...trigger, type: "AUTOMATIC_ON_DATE", trigger_date: second },
          ],
        },
      ],
      second,
    );
    expectUnavailable(view, ["unavailable-replay"]);
    expect(view.replayProblems).toEqual([
      {
        stage: "warrants",
        code: "unresolved_automatic_warrant_settlement",
        sourceId: automatic.id,
      },
      { stage: "plans", code: "unresolved_plan_split", sourceId: split.id },
    ]);
    expect(view.entries).toMatchObject([
      { id: "issue-known", shares: 4n, stockClassId: "common" },
      { id: option.id, shares: 4n, stockClassId: "common" },
    ]);
  });

  it("preserves replayed amounts if exercise eligibility is unresolved", () => {
    const view = run(
      [
        ...base,
        plan("20", "preferred"),
        { ...option, vestings: [{ date: delivery, amount: option.quantity }] },
        exercise,
        stock("option-stock", "2", "preferred", "operator", second),
      ],
      second,
    );
    expectUnavailable(view, ["unavailable-replay"]);
    expect(view.replayProblems).toEqual([
      {
        stage: "awardVesting",
        code: "insufficient_vested_award",
        sourceId: exercise.id,
      },
    ]);
    expect(view.entries).toMatchObject([
      { id: option.id, shares: 2n, kind: "award" },
      { id: "issue-option-stock", shares: 2n, kind: "stock" },
      { id: "plan", shares: 16n, kind: "available-reserve" },
    ]);
  });

  it("withholds percentages for incompatible or unresolved class terms", () => {
    const other = { ...common, id: "other-common" };
    const records = [
      ...base,
      other,
      stock("first", "2"),
      stock("other", "3", other.id),
    ];
    const incompatible = run(records);
    expectUnavailable(incompatible, ["incompatible-bases"]);
    expect(incompatible.byClass.map(({ id }) => id)).toEqual([
      "common",
      other.id,
    ]);

    const unresolved = run([
      issuer,
      common,
      { ...preferred, conversion_rights: [] },
      ...base.slice(3),
      stock("native", "4"),
      stock("unresolved", "10", "preferred"),
    ]);
    expectUnavailable(unresolved, ["no-explicit-right"]);
    const position = unresolved.entries.find(
      ({ id }) => id === "issue-unresolved",
    );
    expect(position).toMatchObject({ shares: 10n, stockClassId: "preferred" });
  });

  it("preserves individual amounts when the sum exceeds precision", () => {
    const [right] = preferred.conversion_rights ?? [];
    const classes = [101, 107, 109, 113, 127].map((digits) => ({
      ...preferred,
      id: `preferred-${digits}`,
      conversion_rights: [
        {
          ...right,
          conversion_mechanism: {
            ...right.conversion_mechanism,
            ratio: { numerator: "1", denominator: "1".repeat(digits) },
          },
        },
      ],
    }));
    // Repunits with coprime lengths are pairwise coprime. The total's
    // denominator is their product, which exceeds the 512-digit limit.
    const view = run([
      ...base,
      ...classes,
      ...classes.map(({ id }) => stock(`shares-${id}`, "1", id)),
    ]);
    expectUnavailable(view, ["numeric-limit"]);
    expect(view.entries).toHaveLength(classes.length);
    expect(
      view.entries.every((entry) => entry.reportingQuantity?.kind === "known"),
    ).toBe(true);
  });

  it("reduces scaled percentages before enforcing the component limit", () => {
    const view = run(percentageBoundaryRecords(1000n), second);
    const commonPerHolder = 6n * 10n ** 508n;
    const commonTotal = 2n * commonPerHolder;
    const whole = commonTotal + 1n;
    const founderNumerator = 1000n * commonPerHolder + 1n;
    const operatorNumerator = 1000n * commonPerHolder + 999n;

    // Each holder's 513-digit ownership denominator loses a factor of 100
    // when scaled to a percentage. Both row groupings remain complete.
    expect(total(view)).toBe(`${whole}/1`);
    expect(rows(view.byHolder)).toEqual([
      [
        "founder",
        `${founderNumerator}/1000`,
        `${founderNumerator}/${10n * whole}`,
      ],
      [
        "operator",
        `${operatorNumerator}/1000`,
        `${operatorNumerator}/${10n * whole}`,
      ],
    ]);
    expect(rows(view.byClass)).toEqual([
      ["common", `${commonTotal}/1`, `${100n * commonTotal}/${whole}`],
      ["preferred", "1/1", `100/${whole}`],
    ]);
  });

  it("withholds all percentages when a reduced percentage exceeds the limit", () => {
    // The same 1-share preferred equivalent uses a denominator coprime to
    // 100. The founder's reduced percentage still has a 513-digit denominator.
    const view = run(percentageBoundaryRecords(1001n), second);
    expectUnavailable(view, ["numeric-limit"]);
    expect(view.knownTotal.kind).toBe("complete");
    expect(
      [...view.byHolder, ...view.byClass].map(
        ({ knownTotal }) => knownTotal.kind,
      ),
    ).toEqual(["complete", "complete", "complete", "complete"]);
  });

  it("handles zero denominators and very large counts", () => {
    const empty = run(base);
    expect(total(empty)).toBe("0/1");
    expect(empty.byHolder).toEqual([]);
    expect(empty.byClass).toEqual([]);

    const zero = run([...base, plan("0", "common", "preferred")]);
    expect(total(zero)).toBe("0/1");
    expect(zero.byHolder).toMatchObject([
      { id: null, percentage: null, entries: [{ shares: 0n }] },
    ]);
    expect(zero.byClass).toMatchObject([{ id: null, percentage: null }]);

    const large = run([
      ...base,
      stock("huge", golden.large.stock),
      plan(golden.large.reserve, "common"),
    ]);
    expect(total(large)).toBe(golden.large.total);
    expect(rows(large.byClass)).toEqual([
      ["common", golden.large.total, "100/1"],
    ]);
  });
});
