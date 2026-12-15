import { describe, expect, it } from "vitest";
import allocationFixture from "../test/golden/vesting-allocations.json";
import { buildOcfIndex } from "./ocf/reference-index.ts";
import {
  validateOcfObject,
  validateVestingConditionTemplate,
} from "./validation.ts";
import { resolveVestingConditions } from "./vesting-conditions.ts";
import type { VestingConditionResolution } from "./vesting-conditions.ts";

const base = [
  {
    object_type: "ISSUER",
    id: "issuer",
    legal_name: "Fictional Vesting Issuer",
    country_of_formation: "US",
    formation_date: "2020-01-01",
  },
  {
    object_type: "STAKEHOLDER",
    id: "holder",
    name: { legal_name: "Fictional Holder" },
    stakeholder_type: "INDIVIDUAL",
  },
  {
    object_type: "STOCK_CLASS",
    id: "common",
    name: "Common",
    class_type: "COMMON",
    default_id_prefix: "CS-",
    initial_shares_authorized: "1000000",
    votes_per_share: "1",
    seniority: "1",
  },
  {
    object_type: "STOCK_PLAN",
    id: "plan",
    plan_name: "Fictional Plan",
    stock_class_ids: ["common"],
    initial_shares_reserved: "500000",
  },
];

const issuedOn = "2024-01-01";
const cutoff = "2024-12-31";
const price = { amount: "0.125", currency: "USD" };

function stock(security_id = "award", quantity = "18", date = issuedOn) {
  return {
    object_type: "TX_STOCK_ISSUANCE",
    id: `issue-${security_id}`,
    security_id,
    date,
    custom_id: security_id,
    security_law_exemptions: [],
    stakeholder_id: "holder",
    stock_class_id: "common",
    share_price: price,
    quantity,
    stock_legend_ids: [],
    vesting_terms_id: "terms",
  };
}

function facts(
  vesting_condition_id: string,
  date: string,
  object_type = "TX_VESTING_EVENT",
  security_id = "award",
  id = `record-${security_id}-${vesting_condition_id}`,
) {
  return { object_type, id, date, security_id, vesting_condition_id };
}

const full = { portion: { numerator: "1", denominator: "1" } };

function commencement(next_condition_ids: string[] = []) {
  return {
    id: "start",
    trigger: { type: "VESTING_START_DATE" },
    quantity: "0",
    next_condition_ids,
  };
}

function eventCondition(
  id: string,
  quantity: string,
  next_condition_ids: string[] = [],
) {
  return {
    id,
    quantity,
    trigger: { type: "VESTING_EVENT" },
    next_condition_ids,
  };
}

function absolute(id: string, date: string, next_condition_ids: string[] = []) {
  return {
    id,
    trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date },
    next_condition_ids,
  };
}

function relative(
  id: string,
  period: object,
  relative_to_condition_id = "start",
  next_condition_ids: string[] = [],
) {
  return {
    id,
    trigger: {
      type: "VESTING_SCHEDULE_RELATIVE",
      relative_to_condition_id,
      period,
    },
    next_condition_ids,
  };
}

function terms(
  vesting_conditions: object[],
  allocation_type = "CUMULATIVE_ROUND_DOWN",
) {
  return {
    object_type: "VESTING_TERMS",
    id: "terms",
    name: "Fictional Vesting Schedule",
    description: "Condition resolver golden cases",
    allocation_type,
    vesting_conditions,
  };
}

function snapshot(records: object[], asOf = cutoff) {
  const result = buildOcfIndex([...base, ...records], asOf);
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.value;
}

function resolved(
  result: ReturnType<typeof resolveVestingConditions>,
): VestingConditionResolution {
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.value;
}

function dated(result: VestingConditionResolution) {
  return result.tranches.map(({ conditionId, date, quantity }) => [
    conditionId,
    date,
    quantity.numerator.toString(),
    quantity.denominator.toString(),
  ]);
}

describe("v1 vesting condition template validation", () => {
  it("checks a monthly cliff against fixed dates with an unrecorded start", () => {
    function template(successorDate: string) {
      const result = validateOcfObject(
        terms([
          { ...absolute("anchor", "2024-01-31", ["start"]), quantity: "0" },
          commencement(),
          {
            ...relative(
              "cliff",
              {
                type: "MONTHS",
                length: 1,
                occurrences: 2,
                cliff_installment: 2,
                day_of_month: "VESTING_START_DAY_OR_LAST_DAY_OF_MONTH",
              },
              "start",
              ["successor"],
            ),
            quantity: "8",
          },
          { ...absolute("successor", successorDate), quantity: "10" },
        ]),
      );
      if (!result.ok) throw new Error(result.message);
      return result.value;
    }

    const early = template("2024-03-30");
    expect(validateVestingConditionTemplate(early)).toMatchObject({
      ok: false,
      code: "invalid_date_order",
    });
    const possible = template("2024-03-31");
    expect(validateVestingConditionTemplate(possible)).toEqual({ ok: true });

    const pending = resolved(
      resolveVestingConditions(snapshot([stock(), possible]), "award"),
    );
    expect(pending.tranches.map(({ date }) => date)).toEqual(["2024-01-31"]);
    expect(pending.unresolved.map(({ conditionId }) => conditionId)).toEqual([
      "start",
      "cliff",
      "successor",
    ]);
    const lateStart = facts("start", "2024-02-01", "TX_VESTING_START");
    const started = snapshot([stock(), possible, lateStart]);
    expect(resolveVestingConditions(started, "award")).toMatchObject({
      ok: false,
      code: "invalid_date_order",
    });
  });
});

describe("v1 vesting conditions by security", () => {
  it("matches the Lumen Labs one-year cliff on separately started stock and option awards", () => {
    const restricted = {
      ...stock("rsa", "25000", "2024-08-01"),
      stock_plan_id: "plan",
      issuance_type: "RSA",
    };
    const option = {
      object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
      id: "issue-option",
      security_id: "option",
      date: "2025-06-01",
      stakeholder_id: "holder",
      custom_id: "O-003",
      security_law_exemptions: [],
      stock_plan_id: "plan",
      stock_class_id: "common",
      compensation_type: "OPTION_NSO",
      quantity: "300000",
      exercise_price: price,
      early_exercisable: false,
      expiration_date: "2035-06-01",
      termination_exercise_windows: [],
      vesting_terms_id: "terms",
    };
    const records = [
      option,
      restricted,
      terms([
        {
          ...relative("cliff", {
            type: "MONTHS",
            length: 12,
            occurrences: 1,
            day_of_month: "01",
          }),
          ...full,
        },
        commencement(["cliff"]),
      ]),
      facts("start", "2024-08-01", "TX_VESTING_START", "rsa"),
      facts("start", "2025-06-01", "TX_VESTING_START", "option"),
      {
        object_type: "TX_VESTING_ACCELERATION",
        id: "option-acceleration",
        date: "2025-12-01",
        security_id: "option",
        quantity: "50000.00",
        reason_text: "Synthetic acceleration",
      },
    ];
    const current = snapshot(records, "2025-12-01");
    const stockResult = resolved(resolveVestingConditions(current, "rsa"));
    const optionResult = resolved(resolveVestingConditions(current, "option"));
    expect(dated(stockResult)).toEqual([
      ["start", "2024-08-01", "0", "1"],
      ["cliff", "2025-08-01", "25000", "1"],
    ]);
    expect(dated(optionResult)).toEqual([
      ["start", "2025-06-01", "0", "1"],
      ["cliff", "2026-06-01", "300000", "1"],
    ]);
    expect(optionResult).toMatchObject({
      issuanceId: "issue-option",
      issuanceDate: "2025-06-01",
      securityId: "option",
      termsId: "terms",
      tranches: [{ recordId: "record-option-start" }, { conditionId: "cliff" }],
      unresolved: [],
    });
    expect(optionResult.grantQuantity.numerator).toBe(300000n);
    expect(optionResult.unallocatedQuantity.numerator).toBe(0n);
    expect(
      resolveVestingConditions(snapshot(records, "2025-05-31"), "option"),
    ).toMatchObject({
      ok: false,
      code: "missing_security",
    });
  });

  it("waits for a recorded start and every branch, with an inclusive record cutoff", () => {
    const records = [
      stock("award", "20"),
      facts("start", "2024-01-02", "TX_VESTING_START"),
      facts("milestone", "2024-02-02"),
      terms([
        commencement(["milestone", "time"]),
        eventCondition("milestone", "5", ["join"]),
        {
          ...relative(
            "time",
            { type: "DAYS", length: 10, occurrences: 2 },
            "start",
            ["join"],
          ),
          quantity: "8",
        },
        { ...absolute("join", "2024-03-01"), quantity: "7" },
      ]),
    ];
    const beforeStart = resolved(
      resolveVestingConditions(snapshot(records, issuedOn), "award"),
    );
    expect(beforeStart.tranches).toEqual([]);
    expect(
      beforeStart.unresolved.map(({ conditionId, reason, quantity }) => [
        conditionId,
        reason,
        quantity.numerator,
      ]),
    ).toEqual([
      ["start", "missing_record", 0n],
      ["milestone", "unresolved_prerequisite", 5n],
      ["time", "unresolved_prerequisite", 8n],
      ["join", "unresolved_prerequisite", 7n],
    ]);

    const skipped = resolved(
      resolveVestingConditions(snapshot(records, "2024-02-01"), "award"),
    );
    expect(dated(skipped)).toEqual([
      ["start", "2024-01-02", "0", "1"],
      ["time", "2024-01-12", "4", "1"],
      ["time", "2024-01-22", "4", "1"],
    ]);
    expect(
      skipped.unresolved.map(({ conditionId, reason, quantity }) => [
        conditionId,
        reason,
        quantity.numerator,
      ]),
    ).toEqual([
      ["milestone", "missing_record", 5n],
      ["join", "unresolved_prerequisite", 7n],
    ]);

    const reached = resolved(
      resolveVestingConditions(snapshot(records, "2024-02-02"), "award"),
    );
    expect(dated(reached).slice(3)).toEqual([
      ["milestone", "2024-02-02", "5", "1"],
      ["join", "2024-03-01", "7", "1"],
    ]);
    expect(reached.tranches[3].recordId).toBe("record-award-milestone");
    expect(reached.unresolved).toEqual([]);
  });

  it("does not treat a recorded event with a missing prerequisite as vested", () => {
    const result = resolved(
      resolveVestingConditions(
        snapshot([
          stock(),
          facts("milestone", "2024-04-01"),
          terms([
            commencement(["milestone"]),
            eventCondition("milestone", "18"),
          ]),
        ]),
        "award",
      ),
    );
    expect(result.tranches).toEqual([]);
    expect(result.unresolved[1]).toMatchObject({
      recordId: "record-award-milestone",
      reason: "unresolved_prerequisite",
    });
  });

  it("uses calendar anniversaries, preserves the start day after a short month and groups cliff installments", () => {
    const result = resolved(
      resolveVestingConditions(
        snapshot([
          stock("award", "14"),
          facts("start", "2024-01-31", "TX_VESTING_START"),
          terms([
            commencement(),
            {
              ...relative(
                "monthly",
                {
                  type: "MONTHS",
                  length: 1,
                  occurrences: 4,
                  cliff_installment: 2,
                  day_of_month: "VESTING_START_DAY_OR_LAST_DAY_OF_MONTH",
                },
                "start",
                ["follow"],
              ),
              quantity: "10",
            },
            {
              ...relative(
                "follow",
                {
                  type: "MONTHS",
                  length: 9,
                  occurrences: 1,
                  day_of_month: "31_OR_LAST_DAY_OF_MONTH",
                },
                "monthly",
              ),
              quantity: "4",
            },
          ]),
        ]),
        "award",
      ),
    );
    // Four 2.5-share installments give cumulative floors of 2, 5, 7 and 10.
    expect(dated(result)).toEqual([
      ["start", "2024-01-31", "0", "1"],
      ["monthly", "2024-03-31", "5", "1"],
      ["monthly", "2024-04-30", "2", "1"],
      ["monthly", "2024-05-31", "3", "1"],
      ["follow", "2025-02-28", "4", "1"],
    ]);
  });

  it("supports a leap-day start, a same-day relative condition and a non-leap anniversary", () => {
    const result = resolved(
      resolveVestingConditions(
        snapshot([
          stock("award", "12"),
          facts("start", "2024-02-29", "TX_VESTING_START"),
          terms([
            commencement(),
            {
              ...relative("same-day", {
                type: "DAYS",
                length: 0,
                occurrences: 1,
              }),
              quantity: "2",
            },
            {
              ...relative("leap", {
                type: "MONTHS",
                length: 12,
                occurrences: 1,
                day_of_month: "29_OR_LAST_DAY_OF_MONTH",
              }),
              quantity: "10",
            },
          ]),
        ]),
        "award",
      ),
    );
    expect(dated(result)).toEqual([
      ["start", "2024-02-29", "0", "1"],
      ["same-day", "2024-02-29", "2", "1"],
      ["leap", "2025-02-28", "10", "1"],
    ]);
  });

  it.each(allocationFixture.cases)(
    "reproduces the OCF 18-share allocation example for $allocation",
    ({ allocation, quantities }) => {
      const { quantity, start, period } = allocationFixture.input;
      const result = resolved(
        resolveVestingConditions(
          snapshot([
            stock("award", quantity),
            facts("start", start, "TX_VESTING_START"),
            terms(
              [commencement(), { ...relative("scheduled", period), ...full }],
              allocation,
            ),
          ]),
          "award",
        ),
      );
      const installments = result.tranches.slice(1);
      expect(installments.map(({ date }) => date)).toEqual(
        allocationFixture.expectedDates,
      );
      expect(
        installments.map(
          ({ quantity }) => `${quantity.numerator}/${quantity.denominator}`,
        ),
      ).toEqual(quantities);
      expect(result.unallocatedQuantity.numerator).toBe(0n);
    },
  );

  it("carries cumulative residuals across conditions in the declared sibling priority", () => {
    const portion = { portion: { numerator: "1", denominator: "3" } };
    const children = ["z-first", "a-second", "m-third"].map((id) => ({
      ...absolute(id, "2024-03-31"),
      ...portion,
    }));
    const records = [
      stock("award", "10"),
      facts("start", issuedOn, "TX_VESTING_START"),
      terms([
        commencement(["z-first", "a-second", "m-third"]),
        ...children.reverse(),
      ]),
    ];
    const result = resolved(
      resolveVestingConditions(snapshot(records), "award"),
    );
    expect(dated(result).slice(1)).toEqual([
      ["z-first", "2024-03-31", "3", "1"],
      ["a-second", "2024-03-31", "3", "1"],
      ["m-third", "2024-03-31", "4", "1"],
    ]);
    expect(result.unallocatedQuantity.numerator).toBe(0n);
    const reversed = snapshot([...records].reverse());
    expect(
      dated(resolved(resolveVestingConditions(reversed, "award"))),
    ).toEqual(dated(result));
  });

  it.each([
    ["z-extra", "first"],
    ["a-extra", "second"],
  ])(
    "applies same-day sibling priority after %s completes for %s",
    (prerequisiteId, dependentId) => {
      const half = { portion: { numerator: "1", denominator: "2" } };
      const vestingDate = "2024-02-04";
      const result = resolved(
        resolveVestingConditions(
          snapshot([
            stock("award", "1"),
            terms([
              {
                ...absolute(prerequisiteId, "2024-02-02", [dependentId]),
                quantity: "0",
              },
              {
                ...absolute("common-parent", issuedOn, ["first", "second"]),
                quantity: "0",
              },
              { ...absolute("second", vestingDate), ...half },
              { ...absolute("first", vestingDate), ...half },
            ]),
          ]),
          "award",
        ),
      );
      expect(dated(result)).toEqual([
        ["common-parent", issuedOn, "0", "1"],
        [prerequisiteId, "2024-02-02", "0", "1"],
        ["first", vestingDate, "0", "1"],
        ["second", vestingDate, "1", "1"],
      ]);
    },
  );

  it.each([
    ["2024-02-04", "2024-02-04"],
    ["2024-02-05", "2024-02-06"],
  ])(
    "preserves sibling order when other siblings have conflicting lists on %s and %s",
    (leftDate, rightDate) => {
      const half = { portion: { numerator: "1", denominator: "2" } };
      const vestingDate = "2024-02-04";
      const zeroOn = (id: string, date: string, children: string[] = []) => ({
        ...absolute(id, date, children),
        quantity: "0",
      });
      const result = resolved(
        resolveVestingConditions(
          snapshot([
            stock("award", "1"),
            terms([
              zeroOn("a-extra", issuedOn, ["second"]),
              zeroOn("b-parent", issuedOn, ["first", "later", "second"]),
              zeroOn("c-conflict", issuedOn, ["left", "right"]),
              zeroOn("d-conflict", issuedOn, ["right", "left"]),
              zeroOn("later", "2024-02-07"),
              zeroOn("left", leftDate),
              zeroOn("right", rightDate),
              { ...absolute("second", vestingDate), ...half },
              { ...absolute("first", vestingDate), ...half },
            ]),
          ]),
          "award",
        ),
      );
      expect(
        dated(result).filter(([id]) => id === "first" || id === "second"),
      ).toEqual([
        ["first", vestingDate, "0", "1"],
        ["second", vestingDate, "1", "1"],
      ]);
    },
  );

  it("preserves a feasible nonadjacent sibling preference across a hard conflict", () => {
    const half = { portion: { numerator: "1", denominator: "2" } };
    const date = "2024-02-04";
    const siblings = [
      { ...absolute("first", date), ...half },
      { ...absolute("second", date), quantity: "0" },
      { ...absolute("third", date, ["second"]), ...half },
    ];
    for (const permutation of [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ]) {
      const records = [
        stock("award", "1"),
        terms([
          ...permutation.map((index) => siblings[index]),
          { ...absolute("a-extra", issuedOn, ["third"]), quantity: "0" },
          {
            ...absolute("b-parent", issuedOn, ["first", "second", "third"]),
            quantity: "0",
          },
        ]),
      ];
      if (permutation[0] === 1) records.reverse();
      const result = resolved(
        resolveVestingConditions(snapshot(records), "award"),
      );
      expect(dated(result)).toEqual([
        ["a-extra", issuedOn, "0", "1"],
        ["b-parent", issuedOn, "0", "1"],
        ["first", date, "0", "1"],
        ["third", date, "1", "1"],
        ["second", date, "0", "1"],
      ]);
    }
  });

  it("keeps a same-day priority conflict separate from 450 paying siblings", () => {
    const count = 450;
    const date = "2024-02-04";
    const siblingIds = Array.from(
      { length: count },
      (_, index) => `share-${count - index}`,
    );
    const result = resolved(
      resolveVestingConditions(
        snapshot([
          stock("award", count.toString()),
          terms([
            { ...absolute("a-first", issuedOn, ["left"]), quantity: "0" },
            { ...absolute("b-list", issuedOn, siblingIds), quantity: "0" },
            {
              ...absolute("c-conflict", issuedOn, ["left", "right"]),
              quantity: "0",
            },
            {
              ...absolute("d-conflict", issuedOn, ["right", "left"]),
              quantity: "0",
            },
            { ...absolute("left", date), quantity: "0" },
            { ...absolute("right", date), quantity: "0" },
            ...siblingIds.map((id) => ({
              ...absolute(id, date),
              quantity: "1",
            })),
          ]),
        ]),
        "award",
      ),
    );
    // Left and right share a conflict group, but the paying siblings rank between them.
    expect(dated(result).slice(4)).toEqual([
      ["left", date, "0", "1"],
      ...siblingIds.map((id) => [id, date, "1", "1"]),
      ["right", date, "0", "1"],
    ]);
    expect(result.unallocatedQuantity.numerator).toBe(0n);
  });

  it("bounds conflict work when a same-day prerequisite joins two sibling lists", () => {
    const date = "2024-02-04";
    const siblingIds = Array.from(
      { length: 450 },
      (_, index) => `sib-${index}`,
    );
    expect(
      resolveVestingConditions(
        snapshot([
          stock(),
          terms([
            { ...absolute("list", issuedOn, siblingIds), quantity: "0" },
            {
              ...absolute("first-order", issuedOn, ["left", "right"]),
              quantity: "0",
            },
            {
              ...absolute("second-order", issuedOn, ["right", "left"]),
              quantity: "0",
            },
            { ...absolute("left", date, ["gate"]), quantity: "0" },
            { ...absolute("right", date), quantity: "0" },
            { ...absolute("gate", date, [siblingIds[0]]), quantity: "0" },
            ...siblingIds.map((id) => ({
              ...absolute(id, date),
              quantity: "0",
            })),
          ]),
        ]),
        "award",
      ),
    ).toMatchObject({ ok: false, code: "calculation_limit" });
  });

  it("orders recurring completion before a dependent's same-day installment", () => {
    const result = resolved(
      resolveVestingConditions(
        snapshot([
          stock("award", "3"),
          terms([
            {
              ...absolute("root", issuedOn, ["first", "second", "recurring"]),
              quantity: "0",
            },
            { ...absolute("first", "2024-01-03"), quantity: "1" },
            { ...absolute("second", "2024-01-03"), quantity: "0" },
            {
              ...relative(
                "recurring",
                { type: "DAYS", length: 1, occurrences: 2 },
                "root",
                ["first"],
              ),
              quantity: "2",
            },
          ]),
        ]),
        "award",
      ),
    );
    expect(dated(result)).toEqual([
      ["root", issuedOn, "0", "1"],
      ["recurring", "2024-01-02", "1", "1"],
      ["second", "2024-01-03", "0", "1"],
      ["recurring", "2024-01-03", "1", "1"],
      ["first", "2024-01-03", "1", "1"],
    ]);
  });

  it("uses the allocated share balance for a remainder and retains the unallocated balance", () => {
    const result = resolved(
      resolveVestingConditions(
        snapshot([
          stock("award", "10"),
          terms([
            {
              ...absolute("first", "2024-02-01", ["middle"]),
              portion: { numerator: "1", denominator: "3" },
            },
            {
              ...absolute("middle", "2024-02-02", ["last"]),
              portion: { numerator: "1", denominator: "2", remainder: true },
            },
            eventCondition("last", "2"),
          ]),
        ]),
        "award",
      ),
    );
    // The first installment pays 3. The next applies 1/2 to the remaining 7 and pays 3.
    // Two shares await a recorded milestone, leaving two shares unallocated.
    expect(dated(result)).toEqual([
      ["first", "2024-02-01", "3", "1"],
      ["middle", "2024-02-02", "3", "1"],
    ]);
    expect(result.unresolved[0].quantity.numerator).toBe(2n);
    expect(result.unallocatedQuantity.numerator).toBe(2n);
  });

  it("exhausts the actual whole-share balance with a final full remainder", () => {
    const result = resolved(
      resolveVestingConditions(
        snapshot([
          stock("award", "10"),
          terms([
            {
              ...absolute("first", "2024-02-01", ["last"]),
              portion: { numerator: "1", denominator: "3" },
            },
            {
              ...absolute("last", "2024-03-01"),
              portion: { numerator: "1", denominator: "1", remainder: true },
            },
          ]),
        ]),
        "award",
      ),
    );
    expect(dated(result)).toEqual([
      ["first", "2024-02-01", "3", "1"],
      ["last", "2024-03-01", "7", "1"],
    ]);
  });

  it("preserves fractional fixed quantities above the safe integer range", () => {
    const quantity = "9007199254740993.0000000001";
    const result = resolved(
      resolveVestingConditions(
        snapshot([
          stock("award", quantity),
          terms([{ ...absolute("single", issuedOn), quantity }], "FRACTIONAL"),
        ]),
        "award",
      ),
    );
    expect(result.tranches[0].quantity.format(10, "exact")).toBe(quantity);
  });

  it("rejects duplicate facts on the same security only when visible at the cutoff", () => {
    const records = [
      stock(),
      stock("other"),
      terms([eventCondition("milestone", "18")]),
      facts("milestone", "2024-03-01"),
      facts(
        "milestone",
        "2024-03-02",
        "TX_VESTING_EVENT",
        "award",
        "duplicate",
      ),
      facts("milestone", "2024-03-02", "TX_VESTING_EVENT", "other"),
    ];
    const before = snapshot(records, "2024-03-01");
    expect(resolveVestingConditions(before, "award").ok).toBe(true);
    const after = snapshot(records, "2024-03-02");
    expect(resolveVestingConditions(after, "award")).toMatchObject({
      ok: false,
      code: "duplicate_event",
    });
    expect(resolveVestingConditions(after, "other").ok).toBe(true);
  });

  it("rejects missing references and cycles at the T15 boundary", () => {
    const time = relative(
      "relative",
      { type: "DAYS", length: 7, occurrences: 4 },
      "missing",
    );
    expect(
      buildOcfIndex([...base, stock(), terms([{ ...time, ...full }])], cutoff),
    ).toMatchObject({
      ok: false,
      code: "missing_reference",
    });
    expect(
      buildOcfIndex(
        [
          ...base,
          stock(),
          terms([
            commencement(["later"]),
            eventCondition("later", "18", ["start"]),
          ]),
        ],
        cutoff,
      ),
    ).toMatchObject({
      ok: false,
      code: "cyclic_relationship",
    });
    expect(
      buildOcfIndex(
        [...base, stock(), terms([commencement()], "ROUND_UNKNOWN")],
        cutoff,
      ),
    ).toMatchObject({
      ok: false,
      code: "invalid_schema",
    });
  });

  it.each([
    [{ type: "DAYS", length: 0, occurrences: 2 }, "invalid_frequency"],
    [
      { type: "DAYS", length: 1, occurrences: 2, cliff_installment: 3 },
      "invalid_frequency",
    ],
    [{ type: "DAYS", length: 1, occurrences: 10000 }, "calculation_limit"],
    [{ type: "DAYS", length: 5_000_000, occurrences: 1 }, "calculation_limit"],
    [
      { type: "MONTHS", length: 0, occurrences: 1, day_of_month: "01" },
      "invalid_date_order",
    ],
  ])("rejects unsupported timing in %j", (period, code) => {
    expect(
      resolveVestingConditions(
        snapshot([
          stock(),
          facts("start", "2024-01-31", "TX_VESTING_START"),
          terms([commencement(), { ...relative("schedule", period), ...full }]),
        ]),
        "award",
      ),
    ).toMatchObject({ ok: false, code });
  });

  it("rejects invalid date ordering for a recorded join with a calculated prerequisite", () => {
    expect(
      resolveVestingConditions(
        snapshot([
          stock(),
          facts("milestone", "2024-02-01"),
          terms([
            {
              ...absolute("scheduled", "2024-02-02", ["milestone"]),
              quantity: "2",
            },
            eventCondition("milestone", "16"),
          ]),
        ]),
        "award",
      ),
    ).toMatchObject({ ok: false, code: "invalid_date_order" });
  });

  it("rejects an absolute date before a known ancestor through an unrecorded event", () => {
    expect(
      resolveVestingConditions(
        snapshot([
          stock(),
          terms([
            {
              ...absolute("ancestor", "2024-02-02", ["pending"]),
              quantity: "2",
            },
            eventCondition("pending", "4", ["scheduled"]),
            { ...absolute("scheduled", "2024-02-01"), quantity: "12" },
          ]),
        ]),
        "award",
      ),
    ).toMatchObject({ ok: false, code: "invalid_date_order" });
  });

  it("uses the date of a blocked fixed condition as a lower bound for recorded dependents", () => {
    const records = [
      stock(),
      terms([
        eventCondition("pending", "2", ["scheduled"]),
        {
          ...absolute("scheduled", "2024-02-03", ["recorded"]),
          quantity: "4",
        },
        eventCondition("recorded", "12"),
      ]),
    ];
    expect(
      resolveVestingConditions(
        snapshot([...records, facts("recorded", "2024-02-02")]),
        "award",
      ),
    ).toMatchObject({ ok: false, code: "invalid_date_order" });

    const sameDay = resolved(
      resolveVestingConditions(
        snapshot([...records, facts("recorded", "2024-02-03")]),
        "award",
      ),
    );
    expect(sameDay.tranches).toEqual([]);
    expect(sameDay.unresolved).toMatchObject([
      { conditionId: "pending", reason: "missing_record" },
      { conditionId: "scheduled", reason: "unresolved_prerequisite" },
      {
        conditionId: "recorded",
        reason: "unresolved_prerequisite",
        recordId: "record-award-recorded",
      },
    ]);
  });

  it.each([
    ["2024-02-14", false],
    ["2024-02-15", true],
  ])(
    "checks a blocked weekly schedule completing February 15 against a %s dependent",
    (dependentDate, possible) => {
      const result = resolveVestingConditions(
        snapshot([
          stock(),
          facts("start", "2024-02-01", "TX_VESTING_START"),
          terms([
            eventCondition("pending", "0", ["weekly"]),
            commencement(),
            {
              ...relative(
                "weekly",
                { type: "DAYS", length: 7, occurrences: 2 },
                "start",
                ["dependent"],
              ),
              quantity: "8",
            },
            { ...absolute("dependent", dependentDate), quantity: "10" },
          ]),
        ]),
        "award",
      );
      if (!possible) {
        expect(result).toMatchObject({ ok: false, code: "invalid_date_order" });
        return;
      }
      expect(
        resolved(result).unresolved.map(({ conditionId }) => conditionId),
      ).toEqual(["pending", "weekly", "dependent"]);
    },
  );

  it("rejects the first installment before a known prerequisite of a blocked schedule", () => {
    expect(
      resolveVestingConditions(
        snapshot([
          stock(),
          facts("start", "2024-02-01", "TX_VESTING_START"),
          terms([
            eventCondition("missing-start-gate", "0", ["start"]),
            commencement(),
            {
              ...absolute("other-gate", "2024-02-10", ["weekly"]),
              quantity: "0",
            },
            {
              ...relative("weekly", {
                type: "DAYS",
                length: 7,
                occurrences: 2,
              }),
              ...full,
            },
          ]),
        ]),
        "award",
      ),
    ).toMatchObject({ ok: false, code: "invalid_date_order" });
  });

  it.each([
    ["2024-02-16", false],
    ["2024-02-17", true],
  ])(
    "carries a known gate and the remaining weekly duration through an unrecorded anchor to %s",
    (dependentDate, possible) => {
      const result = resolveVestingConditions(
        snapshot([
          stock(),
          terms([
            {
              ...absolute("ancestor", "2024-02-01", ["anchor"]),
              quantity: "0",
            },
            eventCondition("anchor", "0"),
            {
              ...absolute("other-gate", "2024-02-10", ["weekly"]),
              quantity: "0",
            },
            {
              ...relative(
                "weekly",
                { type: "DAYS", length: 7, occurrences: 2 },
                "anchor",
                ["dependent"],
              ),
              quantity: "8",
            },
            { ...absolute("dependent", dependentDate), quantity: "10" },
          ]),
        ]),
        "award",
      );
      if (!possible) {
        expect(result).toMatchObject({ ok: false, code: "invalid_date_order" });
        return;
      }
      expect(
        resolved(result).unresolved.map(({ conditionId }) => conditionId),
      ).toEqual(["anchor", "weekly", "dependent"]);
    },
  );

  it.each([
    ["2024-03-30", false],
    ["2024-03-31", true],
  ])(
    "uses January 31 as the earliest unrecorded start for a monthly cliff with a %s dependent",
    (dependentDate, possible) => {
      const result = resolveVestingConditions(
        snapshot([
          stock(),
          terms([
            { ...absolute("ancestor", "2024-01-31", ["start"]), quantity: "0" },
            commencement(),
            {
              ...relative(
                "cliff",
                {
                  type: "MONTHS",
                  length: 1,
                  occurrences: 2,
                  cliff_installment: 2,
                  day_of_month: "VESTING_START_DAY_OR_LAST_DAY_OF_MONTH",
                },
                "start",
                ["dependent"],
              ),
              quantity: "8",
            },
            { ...absolute("dependent", dependentDate), quantity: "10" },
          ]),
        ]),
        "award",
      );
      if (!possible) {
        expect(result).toMatchObject({ ok: false, code: "invalid_date_order" });
        return;
      }
      expect(
        resolved(result).unresolved.map(({ conditionId }) => conditionId),
      ).toEqual(["start", "cliff", "dependent"]);
    },
  );

  it.each([
    ["absolute", "2024-01-01", "2024-01-10", false],
    ["recorded", "2024-01-01", "2024-01-10", false],
    ["absolute", "2024-01-01", "2024-01-08", true],
    ["recorded", "2024-01-03", "2024-01-10", true],
  ])(
    "uses the %s descendant at %s to check an unknown weekly start with a gate at %s",
    (kind, deadline, gate, possible) => {
      const records = [
        stock(),
        terms([
          commencement(["pending"]),
          eventCondition("pending", "0", ["deadline"]),
          kind === "recorded"
            ? eventCondition("deadline", "0")
            : { ...absolute("deadline", deadline), quantity: "0" },
          { ...absolute("gate", gate, ["weekly"]), quantity: "0" },
          {
            ...relative("weekly", { type: "DAYS", length: 7, occurrences: 2 }),
            ...full,
          },
        ]),
        ...(kind === "recorded" ? [facts("deadline", deadline)] : []),
      ];
      const result = resolveVestingConditions(snapshot(records), "award");
      if (!possible) {
        expect(result).toMatchObject({ ok: false, code: "invalid_date_order" });
        return;
      }
      expect(resolved(result).unresolved).toHaveLength(4);
      expect(resolved(result).unresolved).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            conditionId: "start",
            reason: "missing_record",
          }),
          expect.objectContaining({
            conditionId: "pending",
            reason: "unresolved_prerequisite",
          }),
          expect.objectContaining({
            conditionId: "deadline",
            reason: "unresolved_prerequisite",
          }),
          expect.objectContaining({
            conditionId: "weekly",
            reason: "unresolved_prerequisite",
          }),
        ]),
      );
    },
  );

  it("propagates a fixed deadline back through a relative cliff", () => {
    const records = [
      stock(),
      terms([
        commencement(),
        {
          ...relative(
            "cliff",
            { type: "DAYS", length: 7, occurrences: 3, cliff_installment: 2 },
            "start",
            ["deadline"],
          ),
          quantity: "0",
        },
        { ...absolute("deadline", "2024-01-22"), quantity: "0" },
        { ...absolute("gate", "2024-01-10", ["weekly"]), quantity: "0" },
        {
          ...relative("weekly", { type: "DAYS", length: 7, occurrences: 2 }),
          ...full,
        },
      ]),
    ];
    expect(resolveVestingConditions(snapshot(records), "award")).toMatchObject({
      ok: false,
      code: "invalid_date_order",
    });
  });

  it.each([
    ["2024-03-30", false],
    ["2024-03-31", true],
  ])(
    "uses one unknown start day across separate monthly branches checked against %s",
    (deadline, possible) => {
      const period = {
        type: "MONTHS",
        length: 2,
        occurrences: 1,
        day_of_month: "VESTING_START_DAY_OR_LAST_DAY_OF_MONTH",
      };
      const result = resolveVestingConditions(
        snapshot([
          stock("award", "18", "2024-01-30"),
          terms([
            commencement(["anchor"]),
            { ...absolute("anchor", "2024-01-31"), quantity: "0" },
            { ...absolute("gate", "2024-03-31", ["left"]), quantity: "0" },
            { ...relative("left", period, "anchor"), quantity: "0" },
            { ...relative("right", period, "anchor", ["deadline"]), ...full },
            { ...absolute("deadline", deadline), quantity: "0" },
          ]),
        ]),
        "award",
      );
      if (!possible) {
        expect(result).toMatchObject({ ok: false, code: "invalid_date_order" });
        return;
      }
      expect(resolved(result).unresolved).toContainEqual(
        expect.objectContaining({
          conditionId: "start",
          reason: "missing_record",
        }),
      );
    },
  );

  it("rejects relative constraints that cannot be settled within the date budget", () => {
    const independent = Array.from({ length: 320 }, (_, index) => ({
      ...absolute(`independent-${index}`, issuedOn),
      quantity: "0",
    }));
    // The later relative prerequisite is always one day after the dependent.
    // Each pass tightens the shared anchor, whose initial range spans millennia.
    const precedent = {
      ...relative(
        "precedent",
        { type: "DAYS", length: 2, occurrences: 1 },
        "start",
        ["early"],
      ),
      quantity: "0",
    };
    const early = {
      ...relative("early", { type: "DAYS", length: 1, occurrences: 1 }),
      ...full,
    };
    expect(
      resolveVestingConditions(
        snapshot([
          stock(),
          terms([commencement(), precedent, early, ...independent]),
        ]),
        "award",
      ),
    ).toMatchObject({ ok: false, code: "calculation_limit" });
  });

  it("bounds ancestry traversals independently of the installment limit", () => {
    const count = 320;
    // Each remainder visits all other conditions across its two traversals.
    const conditions = Array.from({ length: count }, (_, index) => ({
      ...absolute(
        `remainder-${index}`,
        issuedOn,
        index + 1 < count ? [`remainder-${index + 1}`] : [],
      ),
      portion: { ...full.portion, remainder: true },
    }));
    expect(
      resolveVestingConditions(snapshot([stock(), terms(conditions)]), "award"),
    ).toMatchObject({ ok: false, code: "calculation_limit" });
  });

  it("bounds repeated installment comparisons across overlapping sibling lists", () => {
    const parents = Array.from({ length: 101 }, (_, index) => ({
      ...absolute(`parent-${index}`, issuedOn, ["daily"]),
      quantity: "0",
    }));
    const daily = {
      ...relative("daily", { type: "DAYS", length: 1, occurrences: 1_000 }),
      ...full,
    };
    expect(
      resolveVestingConditions(
        snapshot([
          stock(),
          facts("start", issuedOn, "TX_VESTING_START"),
          terms([commencement(), ...parents, daily]),
        ]),
        "award",
      ),
    ).toMatchObject({ ok: false, code: "calculation_limit" });
  });

  it("rejects unsupported start-day rules without one preceding explicit start", () => {
    expect(
      resolveVestingConditions(
        snapshot([
          stock(),
          terms([
            { ...absolute("anchor", issuedOn), quantity: "0" },
            {
              ...relative(
                "schedule",
                {
                  type: "MONTHS",
                  length: 1,
                  occurrences: 1,
                  day_of_month: "VESTING_START_DAY_OR_LAST_DAY_OF_MONTH",
                },
                "anchor",
              ),
              ...full,
            },
          ]),
        ]),
        "award",
      ),
    ).toMatchObject({ ok: false, code: "unsupported_start_anchor" });
  });

  it("rejects an ambiguously ordered remainder and inconsistent amounts", () => {
    const final = {
      ...absolute("remainder", "2024-04-01"),
      portion: { ...full.portion, remainder: true },
    };
    expect(
      resolveVestingConditions(
        snapshot([stock(), terms([final, eventCondition("pending", "1")])]),
        "award",
      ),
    ).toMatchObject({ ok: false, code: "ambiguous_remainder" });
    expect(
      resolveVestingConditions(
        snapshot([
          stock(),
          terms([
            eventCondition("pending", "2"),
            { ...absolute("scheduled", "2024-02-02"), quantity: "17" },
          ]),
        ]),
        "award",
      ),
    ).toMatchObject({ ok: false, code: "overallocated" });
    expect(
      resolveVestingConditions(
        snapshot([
          stock("award", "19"),
          terms(
            [{ ...final, portion: { numerator: "1", denominator: "2" } }],
            "FRONT_LOADED",
          ),
        ]),
        "award",
      ),
    ).toMatchObject({ ok: false, code: "invalid_quantity" });
    expect(
      resolveVestingConditions(
        snapshot([
          stock(),
          terms([{ ...final, portion: { numerator: "1", denominator: "0" } }]),
        ]),
        "award",
      ),
    ).toMatchObject({ ok: false, code: "invalid_quantity" });
  });
});
