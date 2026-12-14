import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import golden from "../test/golden/vesting-replay.json" with { type: "json" };
import { ExactValue } from "./exact-value.ts";
import { decodeOcfPackage } from "./ocf/package-input.ts";
import { buildOcfIndex } from "./ocf/reference-index.ts";
import { replayVesting } from "./vesting-replay.ts";

function accepted<T>(
  result: { ok: true; value: T } | { ok: false; code: string },
) {
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

function vest(
  records: readonly unknown[],
  asOf: string,
  securityId = "award",
  options?: Parameters<typeof replayVesting>[2],
) {
  return replayVesting(
    accepted(buildOcfIndex(records, asOf)),
    securityId,
    options,
  );
}

const directory = new URL("../test/fixtures/lumen-labs-ocf/", import.meta.url);
const lumen = accepted(
  decodeOcfPackage(
    readdirSync(directory).map((name) => ({
      name,
      bytes: readFileSync(new URL(name, directory)),
    })),
  ),
).objects;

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
    name: { legal_name: "Fictional Vesting Holder" },
    stakeholder_type: "INDIVIDUAL",
  },
  {
    object_type: "STOCK_CLASS",
    id: "common",
    name: "Fictional Common",
    class_type: "COMMON",
    default_id_prefix: "CS-",
    initial_shares_authorized: "1000",
    votes_per_share: "1",
    seniority: "1",
  },
];
const award = {
  object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
  id: "issuance",
  date: "2024-01-10",
  security_id: "award",
  stakeholder_id: "holder",
  custom_id: "RSU-01",
  stock_class_id: "common",
  compensation_type: "RSU",
  expiration_date: null,
  security_law_exemptions: [],
  termination_exercise_windows: [],
  quantity: "103",
};
const v2Award = {
  ...award,
  vesting_start_date: "2024-01-31",
  vesting_template_id: "template",
};
const template = {
  object_type: "VESTING_TERMS",
  id: "template",
  statements: [
    {
      order: 1,
      percentage: "1",
      schedule: { occurrences: 3, period: 1, period_type: "MONTHS" },
    },
  ],
};
const milestone = {
  ...template,
  statements: [
    { order: 1, percentage: "1", event_condition: { event_id: "gate" } },
  ],
};
const firing = {
  object_type: "TX_VESTING_EVENT",
  id: "firing",
  security_id: "award",
  event_id: "gate",
  date: "2024-03-01",
};
const rows = [
  { date: "2024-04-30", amount: "35" },
  { date: "2024-02-29", amount: "4" },
  { date: "2024-03-31", amount: "34" },
  { date: "2024-02-29", amount: "30.0" },
];

function acceleration(id: string, date: string, quantity: string) {
  return {
    object_type: "TX_VESTING_ACCELERATION",
    id,
    date,
    quantity,
    security_id: "award",
    reason_text: "Fictional recorded acceleration",
  };
}

function quantity(text: string) {
  const { numerator, denominator } = ExactValue.fromDecimal(text);
  return expect.objectContaining({ numerator, denominator });
}

describe("dated vesting replay", () => {
  it.each(golden.cases)(
    "matches the Lumen $security balance on $cutoff",
    ({ security, cutoff, vested, unvested }) => {
      const result = accepted(vest(lumen, cutoff, security));
      expect(result.asOf).toBe(cutoff);
      expect(result.vestedQuantity).toEqual(quantity(vested));
      expect(result.unvestedQuantity).toEqual(quantity(unvested));
      expect(
        result.vestedQuantity
          .add(result.unvestedQuantity)
          .compare(result.grantQuantity),
      ).toBe(0);
    },
  );

  it("traces the Lumen acceleration back to the original option cliff", () => {
    const replay = accepted(
      vest(lumen, "2025-12-01", "lumen-security-active-option"),
    );
    expect(replay.tranches).toEqual([
      {
        date: "2025-12-01",
        quantity: quantity("50000"),
        source: {
          kind: "acceleration",
          transactionId: "lumen-tx-accelerate-option",
          allocations: [
            {
              date: "2026-06-01",
              quantity: quantity("50000"),
              source: { kind: "condition", conditionId: "lumen-vesting-cliff" },
            },
          ],
        },
      },
      {
        date: "2026-06-01",
        quantity: quantity("250000"),
        source: { kind: "condition", conditionId: "lumen-vesting-cliff" },
      },
    ]);
  });

  it("uses explicit legacy rows in place of stated vesting terms", () => {
    const patched = lumen.map((record) =>
      record.id === "lumen-tx-issue-restricted-award"
        ? { ...record, vestings: [{ date: "2024-09-01", amount: "20000" }] }
        : record,
    );
    const replay = accepted(
      vest(patched, "2025-07-31", "lumen-security-restricted-award"),
    );
    expect(replay.materialization).toBe("authoritative");
    expect(replay.termsId).toBe("lumen-cliff-terms");
    expect(replay.unallocatedQuantity).toEqual(quantity("5000"));
    expect(replay.tranches).toEqual([
      {
        date: "2024-09-01",
        quantity: quantity("20000"),
        source: { kind: "materialized", row: 0 },
      },
    ]);
  });

  it("makes a grant without terms or rows fully vested on issuance", () => {
    expect(vest([...base, award], "2024-01-09")).toMatchObject({
      ok: false,
      code: "missing_security",
    });
    const result = accepted(vest([...base, award], "2024-01-10"));
    expect(result.tranches).toEqual([
      {
        date: "2024-01-10",
        quantity: quantity("103"),
        source: { kind: "issuance" },
      },
    ]);
    expect(result.unvestedQuantity).toEqual(quantity("0"));
  });

  it.each([
    ["2024-02-28", "0"],
    ["2024-02-29", "34"],
    ["2024-03-01", "34"],
    ["2024-03-31", "68"],
    ["2024-04-30", "103"],
  ])(
    "compares exact v2 date totals across leap-month cutoffs on %s",
    (date, vested) => {
      const alternateAlias = {
        ...v2Award,
        object_type: "TX_PLAN_SECURITY_ISSUANCE",
        vestings: rows,
      };
      const replay = accepted(vest([...base, template, alternateAlias], date));
      expect(replay.materialization).toBe("matched");
      expect(replay.vestedQuantity).toEqual(quantity(vested));
      expect(replay.tranches.map(({ quantity: amount }) => amount)).toEqual(
        ["34", "34", "35"].map(quantity),
      );
    },
  );

  it("rejects a v2 projection with the same total at different dates", () => {
    const grant = {
      ...v2Award,
      vestings: [{ date: "2024-04-30", amount: "103" }],
    };
    expect(vest([...base, template, grant], "2024-01-11")).toMatchObject({
      ok: false,
      code: "materialization_mismatch",
      sourceId: "issuance",
    });
  });

  it("does not turn a v2 materialized milestone into evidence", () => {
    const grant = {
      ...v2Award,
      vestings: [{ date: "2024-03-01", amount: "103" }],
    };
    const otherGrant = {
      ...v2Award,
      id: "other-issuance",
      security_id: "other",
      security_law_exemptions: [],
      termination_exercise_windows: [],
    };
    const otherEvent = {
      ...firing,
      id: "other-firing",
      security_id: "other",
      date: "2024-02-01",
    };
    const records = [...base, milestone, grant, otherGrant, otherEvent, firing];
    const before = accepted(vest(records, "2024-02-29"));
    expect(before.materialization).toBe("pending");
    expect(before.vestedQuantity).toEqual(quantity("0"));
    expect(before.unresolved).toMatchObject([
      { reason: "missing_event", eventId: "gate", quantity: quantity("103") },
    ]);
    const on = accepted(vest(records, "2024-03-01"));
    expect(on.materialization).toBe("matched");
    expect(on.tranches).toMatchObject([
      {
        source: { kind: "statement", eventTransactionId: "firing" },
        quantity: quantity("103"),
      },
    ]);
    const accelerated = [
      ...base,
      milestone,
      grant,
      firing,
      acceleration("before", "2024-02-28", "1"),
    ];
    for (const date of ["2024-02-29", "2024-03-01"])
      expect(vest(accelerated, date)).toMatchObject({
        ok: false,
        code: "over_acceleration",
        sourceId: "before",
      });
  });

  it("requires later evidence to preserve a previously dated acceleration's donor", () => {
    const gatedTemplate = {
      ...template,
      statements: [
        {
          order: 1,
          percentage: "0.5",
          schedule: { period_type: "MONTHS", period: 2, occurrences: 1 },
        },
        { order: 2, percentage: "0.5", event_condition: { event_id: "gate" } },
      ],
    };
    const records = [
      ...base,
      gatedTemplate,
      v2Award,
      acceleration("early", "2024-02-28", "1"),
    ];
    expect(accepted(vest(records, "2024-02-28")).vestedQuantity).toEqual(
      quantity("1"),
    );
    expect(vest([...records, firing], "2024-03-01")).toMatchObject({
      ok: false,
      code: "changed_acceleration_basis",
      sourceId: "early",
    });
    const independent = accepted(
      vest([...records, { ...firing, date: "2024-04-01" }], "2024-04-01"),
    );
    expect(independent.vestedQuantity).toEqual(quantity("103"));
    expect(independent.tranches[0].source).toMatchObject({
      transactionId: "early",
      allocations: [{ date: "2024-03-31", quantity: quantity("1") }],
    });
  });

  it("moves the earliest strictly future dated shares and conserves multiple accelerations", () => {
    const records = [
      ...base,
      template,
      { ...v2Award, vestings: rows },
      acceleration("second", "2024-02-28", "20"),
      acceleration("first", "2024-02-28", "20"),
      acceleration("third", "2024-03-31", "3"),
    ];
    const replay = accepted(vest(records, "2024-03-31"));
    expect(replay.materialization).toBe("matched");
    expect(replay.tranches).toMatchObject([
      {
        date: "2024-02-28",
        quantity: quantity("20"),
        source: {
          transactionId: "first",
          allocations: [{ date: "2024-02-29", quantity: quantity("20") }],
        },
      },
      {
        date: "2024-02-28",
        quantity: quantity("20"),
        source: {
          transactionId: "second",
          allocations: [
            { date: "2024-02-29", quantity: quantity("14") },
            { date: "2024-03-31", quantity: quantity("6") },
          ],
        },
      },
      {
        date: "2024-03-31",
        quantity: quantity("28"),
        source: { kind: "statement" },
      },
      {
        date: "2024-03-31",
        quantity: quantity("3"),
        source: {
          transactionId: "third",
          allocations: [{ date: "2024-04-30", quantity: quantity("3") }],
        },
      },
      {
        date: "2024-04-30",
        quantity: quantity("32"),
        source: { kind: "statement" },
      },
    ]);
    expect(replay.vestedQuantity).toEqual(quantity("71"));
    expect(replay.unvestedQuantity).toEqual(quantity("32"));
    expect(accepted(vest(records, "2024-04-30")).vestedQuantity).toEqual(
      quantity("103"),
    );
  });

  it("supports explicit fractional precision with no acceleration rounding", () => {
    // 10.3 / 3 gives cumulative floors 3.4, 6.8 and 10.3 at tenths.
    const grant = { ...v2Award, quantity: "10.3" };
    const records = [
      ...base,
      template,
      grant,
      acceleration("early", "2024-02-28", "0.1"),
    ];
    const result = accepted(
      vest(records, "2024-02-28", "award", { shareScale: 1 }),
    );
    expect(result.tranches.map(({ quantity: amount }) => amount)).toEqual(
      ["0.1", "3.3", "3.4", "3.5"].map(quantity),
    );
    expect(vest(records, "2024-02-28")).toMatchObject({
      ok: false,
      code: "invalid_quantity",
    });
  });

  it("stops vesting after the inclusive, explicitly evidenced termination date", () => {
    const termination = {
      securityId: "award",
      date: "2024-02-29",
      evidenceId: "fictional-termination",
    };
    const records = [
      ...base,
      template,
      v2Award,
      acceleration("same-day", "2024-02-29", "2"),
    ];
    const before = accepted(
      vest(records, "2024-02-28", "award", { termination }),
    );
    expect(before.termination).toBeUndefined();
    expect(before.stoppedQuantity).toEqual(quantity("0"));
    for (const date of ["2024-02-29", "2024-03-31"]) {
      const result = accepted(vest(records, date, "award", { termination }));
      expect(result.termination).toEqual(termination);
      expect(result.vestedQuantity).toEqual(quantity("36"));
      expect(result.unvestedQuantity).toEqual(quantity("67"));
      expect(result.stoppedQuantity).toEqual(quantity("67"));
      expect(result.tranches.map(({ date: day }) => day)).toEqual([
        "2024-02-29",
        "2024-02-29",
      ]);
    }
    expect(
      vest(records, "2024-03-31", "award", {
        termination: { ...termination, securityId: "other" },
      }),
    ).toMatchObject({ ok: false, code: "invalid_termination" });
    expect(
      vest(
        [...records, acceleration("too-late", "2024-03-01", "1")],
        "2024-03-31",
        "award",
        { termination },
      ),
    ).toMatchObject({
      ok: false,
      code: "invalid_acceleration",
      sourceId: "too-late",
    });
  });

  it("applies the first recorded termination for the correct holder and grant date", () => {
    function status(
      id: string,
      date: string,
      new_status: string,
      stakeholder_id = "holder",
    ) {
      return {
        object_type: "CE_STAKEHOLDER_STATUS",
        id,
        date,
        new_status,
        stakeholder_id,
      };
    }
    const otherHolder = {
      ...base[1],
      id: "other-holder",
      name: { legal_name: "Other Fictional Holder" },
    };
    const records = [
      ...base,
      otherHolder,
      template,
      v2Award,
      status("before-grant", "2024-01-09", "TERMINATION_VOLUNTARY_OTHER"),
      status(
        "other-termination",
        "2024-02-01",
        "TERMINATION_INVOLUNTARY_WITH_CAUSE",
        "other-holder",
      ),
      status("leave", "2024-02-10", "LEAVE_OF_ABSENCE"),
      status("termination", "2024-02-29", "TERMINATION_VOLUNTARY_GOOD_CAUSE"),
      status("rehired", "2024-03-01", "ACTIVE"),
      status("later-termination", "2024-04-01", "TERMINATION_VOLUNTARY_OTHER"),
    ];
    expect(accepted(vest(records, "2024-02-28")).termination).toBeUndefined();
    const result = accepted(vest(records, "2024-04-30"));
    expect(result.termination).toEqual({
      securityId: "award",
      date: "2024-02-29",
      evidenceId: "termination",
      reason: "VOLUNTARY_GOOD_CAUSE",
    });
    expect(result.vestedQuantity).toEqual(quantity("34"));
    expect(result.stoppedQuantity).toEqual(quantity("69"));
    expect(
      vest(
        [
          ...records,
          status("conflict", "2024-02-29", "TERMINATION_VOLUNTARY_OTHER"),
        ],
        "2024-04-30",
      ),
    ).toMatchObject({ ok: false, code: "invalid_termination" });
  });

  it.each([
    [acceleration("too-large", "2024-03-31", "36"), "over_acceleration"],
    [acceleration("zero", "2024-03-31", "0"), "invalid_acceleration"],
    [acceleration("negative", "2024-03-31", "-1"), "invalid_acceleration"],
    [acceleration("after", "2024-04-30", "1"), "over_acceleration"],
    [acceleration("fractional", "2024-03-31", "1.1"), "invalid_quantity"],
  ])("rejects invalid acceleration $id", (transaction, code) => {
    expect(
      vest([...base, template, v2Award, transaction], "2024-04-30"),
    ).toMatchObject({ ok: false, code, sourceId: transaction.id });
  });

  it("rejects invalid materialized amounts and unsupported security types", () => {
    const bad = (amount: string) => [
      ...base,
      { ...award, vestings: [{ date: "2024-01-10", amount }] },
    ];
    expect(vest(bad("104"), "2024-04-01")).toMatchObject({
      ok: false,
      code: "overallocated",
    });
    expect(vest(bad("0"), "2024-04-01")).toMatchObject({
      ok: false,
      code: "invalid_quantity",
    });
    expect(vest(lumen, "2025-12-01", "lumen-security-warrant")).toMatchObject({
      ok: false,
      code: "unsupported_security",
    });
  });
});
