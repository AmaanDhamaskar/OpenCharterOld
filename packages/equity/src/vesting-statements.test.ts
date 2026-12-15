import { describe, expect, it } from "vitest";
import chaining from "../test/golden/vesting-statement-chaining.json" with { type: "json" };
import golden from "../test/golden/vesting-statements.json" with { type: "json" };
import { ExactValue } from "./exact-value.ts";
import { buildOcfIndex } from "./ocf/reference-index.ts";
import {
  validateOcfObject,
  validateVestingStatementTemplate,
} from "./validation.ts";
import { resolveVestingStatements } from "./vesting-statements.ts";
import type { VestingStatementResolution } from "./vesting-statements.ts";

const issuer = {
  object_type: "ISSUER",
  id: "issuer",
  legal_name: "Fictional Statement Fixture Issuer",
  country_of_formation: "US",
  formation_date: "2020-01-01",
};
const holder = {
  object_type: "STAKEHOLDER",
  id: "holder",
  name: { legal_name: "Fictional Statement Fixture Holder" },
  stakeholder_type: "INDIVIDUAL",
};
const stockClass = {
  object_type: "STOCK_CLASS",
  id: "common",
  name: "Fictional Common",
  class_type: "COMMON",
  default_id_prefix: "CS-",
  initial_shares_authorized: "100000000000000000",
  votes_per_share: "1",
  seniority: "1",
};
const template = (statements: unknown[]) => ({
  object_type: "VESTING_TERMS",
  id: "template",
  statements,
});
const baseGrant = (security_id: string, quantity = "100") => ({
  object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
  id: `issuance-${security_id}`,
  date: "2024-01-10",
  security_id,
  stakeholder_id: holder.id,
  custom_id: security_id,
  stock_class_id: stockClass.id,
  compensation_type: "RSU",
  expiration_date: null,
  security_law_exemptions: [],
  termination_exercise_windows: [],
  quantity,
});
const grant = (
  security_id = "award",
  vesting_start_date = "2024-01-31",
  quantity = "100",
) => ({
  ...baseGrant(security_id, quantity),
  vesting_start_date,
  vesting_template_id: "template",
});
const event = (
  event_id = "gate",
  date = "2024-02-01",
  security_id = "award",
  id = `firing-${security_id}-${event_id}`,
) => ({ object_type: "TX_VESTING_EVENT", id, date, event_id, security_id });
const monthly = {
  occurrences: 3,
  period: 1,
  period_type: "MONTHS",
};
const scheduled = { order: 1, percentage: "1", schedule: monthly };
const annualWithCliff = (order: number, length: number) => ({
  order,
  percentage: "0.5",
  schedule: {
    occurrences: 1,
    period: 1,
    period_type: "YEARS",
    cliff: { length, period_type: "DAYS", percentage: "0.25" },
  },
});
const milestone = {
  order: 1,
  percentage: "1",
  event_condition: { event_id: "gate" },
};

function snapshot(records: unknown[], asOf = "2024-07-01") {
  const result = buildOcfIndex([issuer, holder, stockClass, ...records], asOf);
  if (!result.ok) throw new Error(`Invalid synthetic fixture: ${result.code}`);
  return result.value;
}

function resolution(
  result: ReturnType<typeof resolveVestingStatements>,
): VestingStatementResolution {
  if (!result.ok) throw new Error(`Vesting fixture failed: ${result.code}`);
  return result.value;
}

function amounts(tranches: VestingStatementResolution["tranches"], scale = 0) {
  return tranches.map((tranche) => ({
    ...tranche,
    quantity: tranche.quantity.format(scale, "exact"),
  }));
}

function assertConserved(result: VestingStatementResolution) {
  let total = ExactValue.fromInteger(0n);
  for (const { quantity } of [...result.tranches, ...result.unresolved]) {
    total = total.add(quantity);
  }
  expect(total.compare(result.grantQuantity)).toBe(0);
}

describe("validateVestingStatementTemplate", () => {
  function validateTemplate(statements: unknown[]) {
    const terms = validateOcfObject(template(statements));
    if (!terms.ok) throw new Error(`Invalid synthetic fixture: ${terms.code}`);
    return validateVestingStatementTemplate(terms.value);
  }

  it("accepts ten exact allocations of one tenth", () => {
    const statements = Array.from({ length: 10 }, (_, index) => ({
      ...milestone,
      order: index + 1,
      percentage: "0.1",
    })).reverse();
    expect(validateTemplate(statements)).toEqual({ ok: true });
  });

  it.each([
    {
      code: "invalid_total_percentage",
      statement: { ...milestone, percentage: "0.75" },
    },
    {
      code: "unsupported_schedule",
      statement: {
        ...scheduled,
        schedule: {
          ...monthly,
          period_type: "DAYS",
          vesting_day_of_month: "LAST_DAY_OF_MONTH",
        },
      },
    },
    {
      code: "invalid_cliff",
      statement: {
        ...scheduled,
        schedule: {
          ...monthly,
          cliff: { length: 4, period_type: "MONTHS", percentage: "0.5" },
        },
      },
    },
  ])("rejects $code before commencement", ({ code, statement }) => {
    expect(validateTemplate([statement])).toMatchObject({ ok: false, code });
  });
});

describe("resolveVestingStatements", () => {
  const goldenRecords = [
    template(golden.statements),
    grant("award", golden.start, golden.quantity),
    ...golden.events.map(({ event_id, date, id }) =>
      event(event_id, date, "award", id),
    ),
  ];

  it("hand-checks unordered statements, an independent cliff, event gates and the final residual", () => {
    const result = resolution(
      resolveVestingStatements(snapshot(goldenRecords), "award"),
    );
    expect(result).toMatchObject({
      securityId: "award",
      issuanceId: "issuance-award",
      issuanceDate: "2024-01-10",
      termsId: "template",
      commencementDate: golden.start,
      unresolved: [],
    });
    expect(amounts(result.tranches)).toEqual(golden.expected);
    expect(
      resolution(
        resolveVestingStatements(
          snapshot(
            [...goldenRecords]
              .reverse()
              .map((record) =>
                "statements" in record
                  ? template([...record.statements].reverse())
                  : record,
              ),
          ),
          "award",
        ),
      ),
    ).toEqual(result);
    assertConserved(result);
  });

  it("uses only the named event evidence visible to this security's snapshot", () => {
    const result = resolution(
      resolveVestingStatements(snapshot(goldenRecords, "2024-05-14"), "award"),
    );
    const pendingAmount = ExactValue.fromInteger(26n);
    expect(result.pendingDateBounds).toEqual([
      {
        earliestDate: "2024-01-10",
        nominalDate: undefined,
        reason: "missing_event",
        eventId: "milestone",
        quantity: pendingAmount,
      },
      {
        earliestDate: "2024-06-01",
        nominalDate: "2024-06-01",
        reason: "missing_event",
        eventId: "gate",
        quantity: pendingAmount,
      },
    ]);
    expect(amounts(result.tranches)).toEqual(
      golden.expected.filter(({ statementOrder }) => statementOrder === 1),
    );
    expect(
      result.unresolved.map(({ quantity, ...source }) => ({
        ...source,
        quantity: quantity.format(0, "exact"),
      })),
    ).toEqual([
      {
        statementOrder: 2,
        reason: "missing_event",
        eventId: "milestone",
        quantity: "26",
      },
      {
        statementOrder: 3,
        reason: "missing_event",
        eventId: "gate",
        quantity: "26",
      },
    ]);
    assertConserved(result);
    const other = resolution(
      resolveVestingStatements(
        snapshot([
          ...goldenRecords,
          grant("other-award", golden.start, golden.quantity),
        ]),
        "other-award",
      ),
    );
    expect(other.tranches).toEqual(result.tranches);
    expect(other.unresolved).toEqual(result.unresolved);
  });

  it("keeps the hybrid grid when the event is early and releases overdue installments together when late", () => {
    const terms = template([
      { ...scheduled, event_condition: { event_id: "gate" } },
    ]);
    const result = resolution(
      resolveVestingStatements(
        snapshot([
          terms,
          grant(),
          grant("late"),
          event(),
          event("gate", "2024-04-05", "late"),
        ]),
        "award",
      ),
    );
    expect(result.tranches.map(({ date }) => date)).toEqual([
      "2024-02-29",
      "2024-03-31",
      "2024-04-30",
    ]);
    const late = resolution(
      resolveVestingStatements(
        snapshot([
          terms,
          grant(),
          grant("late"),
          event(),
          event("gate", "2024-04-05", "late"),
        ]),
        "late",
      ),
    );
    expect(
      late.tranches.map(({ date, quantity }) => [date, quantity.numerator]),
    ).toEqual([
      ["2024-04-05", 33n],
      ["2024-04-05", 33n],
      ["2024-04-30", 34n],
    ]);
    assertConserved(late);
  });

  it("uses independent dates for grants sharing one reusable template", () => {
    const index = snapshot([
      template([scheduled]),
      grant(),
      grant("later", "2024-02-15"),
    ]);
    expect(
      resolution(resolveVestingStatements(index, "award")).tranches.map(
        ({ date }) => date,
      ),
    ).toEqual(["2024-02-29", "2024-03-31", "2024-04-30"]);
    expect(
      resolution(resolveVestingStatements(index, "later")).tranches.map(
        ({ date }) => date,
      ),
    ).toEqual(["2024-03-15", "2024-04-15", "2024-05-15"]);
  });

  it.each([
    [
      "2024-01-31",
      "FIRST_DAY_OF_MONTH",
      ["2024-02-01", "2024-03-01", "2024-04-01"],
    ],
    [
      "2024-01-10",
      "LAST_DAY_OF_MONTH",
      ["2024-02-29", "2024-03-31", "2024-04-30"],
    ],
    [
      "2024-01-31",
      "VESTING_START_DAY_MINUS_ONE",
      ["2024-02-28", "2024-03-30", "2024-04-29"],
    ],
    [
      "2024-01-01",
      "VESTING_START_DAY_MINUS_ONE",
      ["2024-01-31", "2024-02-29", "2024-03-31"],
    ],
  ])("uses the commencement day %s with policy %s", (start, policy, dates) => {
    const terms = template([
      { ...scheduled, schedule: { ...monthly, vesting_day_of_month: policy } },
    ]);
    const result = resolution(
      resolveVestingStatements(
        snapshot([terms, grant("award", start)]),
        "award",
      ),
    );
    expect(result.tranches.map(({ date }) => date)).toEqual(dates);
  });

  it.each([
    ["MONTHS", "LAST_DAY_OF_MONTH", "2024-01-31"],
    ["MONTHS", "FIRST_DAY_OF_MONTH", "2024-01-01"],
    ["YEARS", "VESTING_START_DAY_MINUS_ONE", "2024-01-09"],
    ["YEARS", "VESTING_START_DAY", "2024-01-10"],
  ])("applies %s zero-period policy %s", (period_type, policy, date) => {
    const terms = template([
      {
        ...scheduled,
        schedule: {
          occurrences: 1,
          period: 0,
          period_type,
          vesting_day_of_month: policy,
        },
      },
    ]);
    const result = resolution(
      resolveVestingStatements(
        snapshot([terms, grant("award", "2024-01-10")]),
        "award",
      ),
    );
    expect(amounts(result.tranches)).toEqual([
      { statementOrder: 1, date, quantity: "100" },
    ]);
  });

  it("clamps annual installments on leap-day anniversaries without drift", () => {
    const terms = template([
      {
        ...scheduled,
        schedule: { ...monthly, occurrences: 4, period_type: "YEARS" },
      },
    ]);
    const result = resolution(
      resolveVestingStatements(
        snapshot([terms, grant("award", "2024-02-29")]),
        "award",
      ),
    );
    expect(result.tranches.map(({ date }) => date)).toEqual([
      "2025-02-28",
      "2026-02-28",
      "2027-02-28",
      "2028-02-29",
    ]);
  });

  it("chains from the nominal segment end, keeping later segments independent of prior gates", () => {
    const terms = template([
      {
        ...scheduled,
        percentage: "0.5",
        schedule: {
          ...monthly,
          occurrences: 1,
          vesting_day_of_month: "FIRST_DAY_OF_MONTH",
        },
        event_condition: { event_id: "gate" },
      },
      {
        order: 2,
        percentage: "0.5",
        schedule: { occurrences: 1, period: 1, period_type: "DAYS" },
      },
    ]);
    const result = resolution(
      resolveVestingStatements(snapshot([terms, grant()]), "award"),
    );
    expect(amounts(result.tranches)).toEqual([
      { statementOrder: 2, date: "2024-03-01", quantity: "50" },
    ]);
    expect(result.unresolved[0].quantity.numerator).toBe(50n);
    assertConserved(result);
  });

  it("can vest a later statement before the prior statement's adjusted final installment", () => {
    const result = resolution(
      resolveVestingStatements(
        snapshot([
          template(chaining.statements),
          grant("award", chaining.start, chaining.quantity),
        ]),
        "award",
      ),
    );
    expect(amounts(result.tranches)).toEqual(chaining.expected);
    assertConserved(result);
  });

  it("supports an immediate segment and a cliff exactly on an installment", () => {
    const terms = template([
      {
        ...scheduled,
        percentage: "0.1",
        schedule: { ...monthly, occurrences: 1, period: 0 },
      },
      {
        ...scheduled,
        order: 2,
        percentage: "0.9",
        schedule: {
          ...monthly,
          cliff: { length: 1, period_type: "MONTHS", percentage: "0.3" },
        },
      },
    ]);
    const result = resolution(
      resolveVestingStatements(snapshot([terms, grant()]), "award"),
    );
    expect(amounts(result.tranches)).toEqual([
      { statementOrder: 1, date: "2024-01-31", quantity: "10" },
      { statementOrder: 2, date: "2024-02-29", quantity: "30" },
      { statementOrder: 2, date: "2024-03-31", quantity: "30" },
      { statementOrder: 2, date: "2024-04-30", quantity: "30" },
    ]);
  });

  it("keeps the placeholder schedule undated even after a recorded event and includes an independent milestone", () => {
    const terms = template([
      {
        ...scheduled,
        percentage: "0.5",
        event_condition: milestone.event_condition,
      },
      { ...milestone, order: 2, percentage: "0.5" },
    ]);
    const result = resolution(
      resolveVestingStatements(
        snapshot([terms, grant("award", "9999-12-31"), event()], "9999-12-31"),
        "award",
      ),
    );
    expect(result.commencementDate).toBeUndefined();
    expect(amounts(result.tranches)).toEqual([
      {
        statementOrder: 2,
        date: "2024-02-01",
        quantity: "50",
        eventId: "gate",
        eventTransactionId: "firing-award-gate",
      },
    ]);
    expect(result.unresolved).toMatchObject([
      {
        statementOrder: 1,
        reason: "contingent_start",
        eventId: "gate",
        eventTransactionId: "firing-award-gate",
        quantity: ExactValue.fromInteger(50n),
      },
    ]);
    expect(result.pendingDateBounds).toEqual([
      {
        earliestDate: "2024-02-01",
        nominalDate: undefined,
        reason: "contingent_start",
        eventId: "gate",
        quantity: ExactValue.fromInteger(50n),
      },
    ]);
    assertConserved(result);
  });

  it("preserves exact decimal shares at explicit precision above Number.MAX_SAFE_INTEGER", () => {
    const base = [
      template([{ ...scheduled, schedule: { ...monthly, occurrences: 2 } }]),
      grant("award", "2024-01-31", "9007199254740993.0000000001"),
    ];
    expect(resolveVestingStatements(snapshot(base), "award")).toMatchObject({
      code: "invalid_quantity",
    });
    const result = resolution(
      resolveVestingStatements(snapshot(base), "award", 10),
    );
    expect(
      amounts(result.tranches, 10).map(({ quantity }) => quantity),
    ).toEqual(["4503599627370496.5000000000", "4503599627370496.5000000001"]);
    assertConserved(result);
  });

  it.each(["-0.1", "1.01"])("rejects statement percentage %j", (percentage) => {
    expect(
      resolveVestingStatements(
        snapshot([template([{ ...scheduled, percentage }]), grant()]),
        "award",
      ),
    ).toMatchObject({ code: "invalid_percentage" });
  });

  it.each(["1\n", "25%", "1e0"])(
    "denies malformed OCF percentage text %j at the snapshot boundary",
    (percentage) => {
      const terms = template([{ ...scheduled, percentage }]);
      expect(
        buildOcfIndex(
          [issuer, holder, stockClass, grant(), terms],
          "2024-07-01",
        ),
      ).toMatchObject({ code: "invalid_schema" });
    },
  );

  it("rejects incomplete and overlapping allocations", () => {
    for (const statements of [
      [{ ...scheduled, percentage: "0.99" }],
      [scheduled, { ...milestone, order: 2 }],
    ]) {
      expect(
        resolveVestingStatements(
          snapshot([template(statements), grant()]),
          "award",
        ),
      ).toMatchObject({ code: "invalid_total_percentage" });
    }
  });

  it.each([
    { statements: [{ ...scheduled, order: 2 }] },
    { statements: [scheduled, milestone] },
    { statements: [{ ...scheduled, order: Number.MAX_SAFE_INTEGER }] },
  ])("rejects order gaps and duplicates", ({ statements }) => {
    expect(
      resolveVestingStatements(
        snapshot([template(statements), grant()]),
        "award",
      ),
    ).toMatchObject({ code: "invalid_order" });
  });

  it.each([
    { length: 4, period_type: "MONTHS", percentage: "0.5" },
    { length: 3, period_type: "MONTHS", percentage: "0.5" },
    { length: 1, period_type: "MONTHS", percentage: "1.1" },
  ])("rejects out-of-grid, unallocatable or excessive cliffs", (cliff) => {
    const terms = template([{ ...scheduled, schedule: { ...monthly, cliff } }]);
    expect(
      resolveVestingStatements(snapshot([terms, grant()]), "award"),
    ).toMatchObject({
      code: cliff.percentage === "1.1" ? "invalid_percentage" : "invalid_cliff",
    });
  });

  it.each([
    ["DAYS", 2, "DAYS"],
    ["DAYS", 1, "DAYS"],
    ["DAYS", 1, "MONTHS"],
    ["MONTHS", 2, "MONTHS"],
    ["MONTHS", 1, "MONTHS"],
    ["MONTHS", 32, "DAYS"],
  ])(
    "rejects a one-unit %s schedule with a 50%% cliff of %i %s at either start",
    (period_type, length, cliffUnit) => {
      const terms = template([
        {
          ...scheduled,
          schedule: {
            occurrences: 1,
            period: 1,
            period_type,
            cliff: { length, period_type: cliffUnit, percentage: "0.5" },
          },
        },
      ]);
      const index = snapshot([terms, grant(), grant("pending", "9999-12-31")]);
      for (const securityId of ["award", "pending"]) {
        expect(resolveVestingStatements(index, securityId)).toMatchObject({
          ok: false,
          code: "invalid_cliff",
        });
      }
    },
  );

  it.each([
    ["DAYS", 365, "YEARS", 1, "0.5"],
    ["DAYS", 365, "MONTHS", 12, "0.5"],
    ["DAYS", 364, "YEARS", 1, "1"],
    ["YEARS", 1, "DAYS", 366, "0.5"],
    ["MONTHS", 12, "DAYS", 366, "0.5"],
    ["YEARS", 1, "DAYS", 367, "1"],
    ["YEARS", 1, "MONTHS", 12, "0.5"],
    ["MONTHS", 12, "YEARS", 1, "0.5"],
  ])(
    "rejects a %s segment of %i with a %s cliff of %i allocating %s",
    (period_type, period, cliffUnit, length, percentage) => {
      const terms = template([
        {
          ...scheduled,
          schedule: {
            occurrences: 1,
            period,
            period_type,
            cliff: { length, period_type: cliffUnit, percentage },
          },
        },
      ]);
      const index = snapshot([
        terms,
        grant("pending", "9999-12-31"),
        grant("common-year", "2023-01-10"),
        grant("leap-year", "2024-01-10"),
      ]);
      for (const securityId of ["pending", "common-year", "leap-year"]) {
        expect(resolveVestingStatements(index, securityId)).toMatchObject({
          ok: false,
          code: "invalid_cliff",
        });
      }
    },
  );

  it.each([
    {
      period_type: "DAYS",
      period: 366,
      cliffUnit: "YEARS",
      length: 1,
      validStart: "2023-01-10",
      invalidStart: "2024-01-10",
      dates: ["2024-01-10", "2024-01-11"],
    },
    {
      period_type: "YEARS",
      period: 1,
      cliffUnit: "DAYS",
      length: 365,
      validStart: "2024-01-10",
      invalidStart: "2023-01-10",
      dates: ["2025-01-09", "2025-01-10"],
    },
    {
      period_type: "YEARS",
      period: 1,
      cliffUnit: "DAYS",
      length: 395,
      policy: "LAST_DAY_OF_MONTH",
      validStart: "2024-01-01",
      invalidStart: "2023-01-01",
      dates: ["2025-01-30", "2025-01-31"],
    },
  ])(
    "waits for commencement when a $length-$cliffUnit cliff can leave a later installment",
    ({
      period_type,
      period,
      cliffUnit,
      length,
      policy,
      validStart,
      invalidStart,
      dates,
    }) => {
      const terms = template([
        {
          ...scheduled,
          schedule: {
            occurrences: 1,
            period,
            period_type,
            ...(policy && { vesting_day_of_month: policy }),
            cliff: { length, period_type: cliffUnit, percentage: "0.5" },
          },
        },
      ]);
      const index = snapshot([
        terms,
        grant("pending", "9999-12-31"),
        grant("valid", validStart),
        grant("invalid", invalidStart),
      ]);
      const pending = resolution(resolveVestingStatements(index, "pending"));
      expect(pending.unresolved).toMatchObject([
        { reason: "contingent_start", quantity: ExactValue.fromInteger(100n) },
      ]);
      const result = resolution(resolveVestingStatements(index, "valid"));
      expect(amounts(result.tranches)).toEqual(
        dates.map((date) => ({ statementOrder: 1, date, quantity: "50" })),
      );
      expect(resolveVestingStatements(index, "invalid")).toMatchObject({
        ok: false,
        code: "invalid_cliff",
      });
    },
  );

  it("waits for commencement when month-end adjustment can leave room after the cliff", () => {
    const terms = template([
      {
        ...scheduled,
        schedule: {
          ...monthly,
          occurrences: 1,
          vesting_day_of_month: "LAST_DAY_OF_MONTH",
          cliff: { length: 1, period_type: "MONTHS", percentage: "0.5" },
        },
      },
    ]);
    const index = snapshot([
      terms,
      grant("award", "2024-01-10"),
      grant("pending", "9999-12-31"),
      grant("month-end"),
    ]);
    const pending = resolution(resolveVestingStatements(index, "pending"));
    expect(pending.unresolved).toMatchObject([
      {
        statementOrder: 1,
        reason: "contingent_start",
        quantity: ExactValue.fromInteger(100n),
      },
    ]);
    const result = resolution(resolveVestingStatements(index, "award"));
    expect(amounts(result.tranches)).toEqual([
      { statementOrder: 1, date: "2024-02-10", quantity: "50" },
      { statementOrder: 1, date: "2024-02-29", quantity: "50" },
    ]);
    assertConserved(result);
    expect(resolveVestingStatements(index, "month-end")).toMatchObject({
      code: "invalid_cliff",
    });
  });

  it("can allocate a later installment after a cliff at the clamped nominal end", () => {
    const oneMonth = { ...monthly, occurrences: 1 };
    const terms = template([
      { ...scheduled, percentage: "0.5", schedule: oneMonth },
      {
        order: 2,
        percentage: "0.5",
        schedule: {
          ...oneMonth,
          cliff: { length: 1, period_type: "MONTHS", percentage: "0.25" },
        },
      },
    ]);
    const index = snapshot([terms, grant(), grant("pending", "9999-12-31")]);
    const pending = resolution(resolveVestingStatements(index, "pending"));
    expect(pending.unresolved.map(({ reason }) => reason)).toEqual([
      "contingent_start",
      "contingent_start",
    ]);
    const result = resolution(resolveVestingStatements(index, "award"));
    expect(amounts(result.tranches)).toEqual([
      { statementOrder: 1, date: "2024-02-29", quantity: "50" },
      { statementOrder: 2, date: "2024-03-29", quantity: "25" },
      { statementOrder: 2, date: "2024-03-31", quantity: "25" },
    ]);
  });

  it("denies duplicate event records once both become visible", () => {
    const terms = template([milestone]);
    const records = [
      terms,
      grant(),
      event(),
      event("gate", "2024-02-02", "award", "duplicate"),
    ];
    expect(
      resolveVestingStatements(snapshot(records, "2024-02-01"), "award").ok,
    ).toBe(true);
    expect(resolveVestingStatements(snapshot(records), "award")).toMatchObject({
      code: "duplicate_event",
    });
  });

  it("denies a missing grant, a nonexistent template, and a day policy incompatible with a daily grid", () => {
    const terms = template([
      {
        ...scheduled,
        schedule: {
          ...monthly,
          period_type: "DAYS",
          vesting_day_of_month: "LAST_DAY_OF_MONTH",
        },
      },
    ]);
    const index = snapshot([terms, grant(), baseGrant("bare")]);
    expect(resolveVestingStatements(index, "issuance-award")).toMatchObject({
      code: "missing_security",
    });
    expect(resolveVestingStatements(index, "bare")).toMatchObject({
      code: "missing_terms",
    });
    expect(resolveVestingStatements(index, "award")).toMatchObject({
      code: "unsupported_schedule",
    });
    expect(
      resolveVestingStatements(
        snapshot([terms, grant()], "2024-01-09"),
        "award",
      ),
    ).toMatchObject({ code: "missing_security" });
  });

  it("bounds installments, duration and dates for supported schedules", () => {
    const wide = { ...monthly, occurrences: 5001 };
    const cases = [
      [
        template([
          {
            ...scheduled,
            schedule: { ...monthly, period: Number.MAX_SAFE_INTEGER },
          },
        ]),
        grant(),
      ],
      [
        template([
          { ...scheduled, schedule: { ...monthly, occurrences: 10001 } },
        ]),
        grant("award", "9999-12-31"),
      ],
      [
        template([
          { ...scheduled, percentage: "0.5", schedule: wide },
          { ...scheduled, order: 2, percentage: "0.5", schedule: wide },
        ]),
        grant("award", "9999-12-31"),
      ],
      [template([scheduled]), grant("award", "9999-11-30")],
    ];
    for (const records of cases) {
      expect(
        resolveVestingStatements(snapshot(records), "award"),
      ).toMatchObject({ code: "calculation_limit" });
    }
  });

  it("rejects consecutive 6,000-year segments even with a contingent start", () => {
    const schedule = { occurrences: 1, period: 6000, period_type: "YEARS" };
    const terms = template([
      { ...scheduled, percentage: "0.5", schedule },
      { order: 2, percentage: "0.5", schedule },
    ]);
    const index = snapshot([terms, grant("pending", "9999-12-31")]);
    expect(resolveVestingStatements(index, "pending")).toMatchObject({
      ok: false,
      code: "calculation_limit",
    });
  });

  it("rejects consecutive annual segments that each need a leap-length year", () => {
    const index = snapshot([
      template([annualWithCliff(2, 365), annualWithCliff(1, 365)]),
      grant("pending", "9999-12-31"),
      grant("leap-first", "2024-01-01"),
      grant("leap-second", "2023-01-01"),
    ]);
    for (const securityId of ["pending", "leap-first", "leap-second"]) {
      expect(resolveVestingStatements(index, securityId)).toMatchObject({
        ok: false,
        code: "invalid_cliff",
      });
    }
  });

  it.each([
    [
      364,
      365,
      "2023-01-01",
      ["2023-12-31", "2024-01-01", "2024-12-31", "2025-01-01"],
    ],
    [
      365,
      364,
      "2024-01-01",
      ["2024-12-31", "2025-01-01", "2025-12-31", "2026-01-01"],
    ],
  ])(
    "finds one commencement for consecutive annual segments with cliffs of %i and %i days",
    (first, second, start, dates) => {
      const index = snapshot([
        template([annualWithCliff(2, second), annualWithCliff(1, first)]),
        grant("pending", "9999-12-31"),
        grant("dated", start),
      ]);
      const pending = resolution(resolveVestingStatements(index, "pending"));
      expect(pending.unresolved).toEqual(
        [1, 2].map((statementOrder) => ({
          statementOrder,
          reason: "contingent_start",
          quantity: ExactValue.fromInteger(50n),
        })),
      );
      const dated = resolution(resolveVestingStatements(index, "dated"));
      expect(amounts(dated.tranches)).toEqual(
        dates.map((date, index) => ({
          date,
          statementOrder: index < 2 ? 1 : 2,
          quantity: "25",
        })),
      );
      assertConserved(pending);
      assertConserved(dated);
    },
  );

  it("rejects a chain when its only nominal start underflows the first adjusted date", () => {
    function indexFor(days: number) {
      return snapshot([
        template([
          {
            order: 1,
            percentage: "0.5",
            schedule: {
              occurrences: 1,
              period: 0,
              period_type: "MONTHS",
              vesting_day_of_month: "VESTING_START_DAY_MINUS_ONE",
            },
          },
          {
            order: 2,
            percentage: "0.5",
            schedule: { occurrences: 1, period: days, period_type: "DAYS" },
          },
        ]),
        grant("pending", "9999-12-31"),
        grant("earliest", "0000-01-01"),
        grant("next", "0000-01-02"),
      ]);
    }

    const full = indexFor(3_652_424);
    for (const securityId of ["pending", "earliest", "next"]) {
      expect(resolveVestingStatements(full, securityId)).toMatchObject({
        ok: false,
        code: "calculation_limit",
      });
    }

    const shorter = indexFor(3_652_423);
    expect(
      resolution(resolveVestingStatements(shorter, "pending")).unresolved,
    ).toEqual(
      [1, 2].map((statementOrder) => ({
        statementOrder,
        reason: "contingent_start",
        quantity: ExactValue.fromInteger(50n),
      })),
    );
    const dated = resolution(resolveVestingStatements(shorter, "next"));
    expect(amounts(dated.tranches)).toEqual([
      { statementOrder: 1, date: "0000-01-01", quantity: "50" },
      { statementOrder: 2, date: "9999-12-31", quantity: "50" },
    ]);
  });

  it("fails closed when the common commencement search exhausts its work budget", () => {
    const prefix = Array.from({ length: 20 }, (_, index) => ({
      order: index + 1,
      percentage: "0",
      schedule: { occurrences: 1, period: 0, period_type: "DAYS" },
    }));
    const index = snapshot([
      template([...prefix, annualWithCliff(21, 365), annualWithCliff(22, 365)]),
      grant("pending", "9999-12-31"),
    ]);
    expect(resolveVestingStatements(index, "pending")).toEqual({
      ok: false,
      code: "calculation_limit",
      message: "The vesting calculation exceeds its supported bounds.",
    });
  });

  it("accepts a mixed-unit contingent chain up to the last civil day", () => {
    function records(days: number) {
      return [
        template([
          {
            order: 1,
            percentage: "0.5",
            schedule: { occurrences: 1, period: 9999, period_type: "YEARS" },
          },
          {
            order: 2,
            percentage: "0.25",
            schedule: { occurrences: 1, period: 11, period_type: "MONTHS" },
          },
          {
            order: 3,
            percentage: "0.25",
            schedule: { occurrences: 1, period: days, period_type: "DAYS" },
          },
        ]),
        grant("pending", "9999-12-31"),
        grant("earliest", "0000-01-01"),
      ];
    }
    const index = snapshot(records(30));
    const pending = resolution(resolveVestingStatements(index, "pending"));
    expect(pending.unresolved.map(({ reason }) => reason)).toEqual([
      "contingent_start",
      "contingent_start",
      "contingent_start",
    ]);
    assertConserved(pending);
    const earliest = resolution(resolveVestingStatements(index, "earliest"));
    expect(amounts(earliest.tranches)).toEqual([
      { statementOrder: 1, date: "9999-01-01", quantity: "50" },
      { statementOrder: 2, date: "9999-12-01", quantity: "25" },
      { statementOrder: 3, date: "9999-12-31", quantity: "25" },
    ]);
    expect(
      resolveVestingStatements(snapshot(records(31)), "pending"),
    ).toMatchObject({ ok: false, code: "calculation_limit" });
  });
});
