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
    const preIssuanceRow = {
      ...v2Award,
      vestings: [{ date: "2024-01-09", amount: "103" }],
    };
    expect(
      vest([...base, milestone, preIssuanceRow], "2024-02-29"),
    ).toMatchObject({
      ok: false,
      code: "materialization_mismatch",
      sourceId: "issuance",
    });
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

  it("rejects materialized shares split across dates for one pending milestone", () => {
    const grant = {
      ...v2Award,
      vestings: [
        { date: "2024-03-01", amount: "50" },
        { date: "2024-03-02", amount: "53" },
      ],
    };
    expect(vest([...base, milestone, grant], "2024-02-29")).toMatchObject({
      ok: false,
      code: "materialization_mismatch",
      sourceId: "issuance",
    });
  });

  it("checks pending materialized quantities against each known installment date", () => {
    const gatedTemplate = {
      ...template,
      statements: [
        { ...template.statements[0], event_condition: { event_id: "gate" } },
      ],
    };
    for (const vestings of [
      [{ date: "2024-02-01", amount: "103" }],
      [{ date: "2024-02-29", amount: "35" }],
      [
        { date: "2024-02-29", amount: "34" },
        { date: "2024-03-30", amount: "1" },
      ],
      [
        { date: "2024-03-01", amount: "34" },
        { date: "2024-04-01", amount: "34" },
        { date: "2024-05-01", amount: "35" },
      ],
    ]) {
      expect(
        vest([...base, gatedTemplate, { ...v2Award, vestings }], "2024-02-10"),
      ).toMatchObject({
        ok: false,
        code: "materialization_mismatch",
        sourceId: "issuance",
      });
    }

    const records = [
      ...base,
      gatedTemplate,
      { ...v2Award, vestings: rows },
      { ...firing, date: "2024-02-15" },
    ];
    const pending = accepted(vest(records, "2024-02-10"));
    expect(pending.materialization).toBe("pending");
    expect(pending.vestedQuantity).toEqual(quantity("0"));
    expect(pending.tranches).toEqual([]);
    const resolved = accepted(vest(records, "2024-04-30"));
    expect(resolved.materialization).toBe("matched");
    expect(resolved.vestedQuantity).toEqual(quantity("103"));
  });

  it("uses one firing date for a milestone and a monthly schedule sharing a gate", () => {
    const sharedTemplate = {
      ...template,
      statements: [
        { ...milestone.statements[0], percentage: "0.5" },
        {
          order: 2,
          percentage: "0.5",
          schedule: { period_type: "MONTHS", period: 1, occurrences: 2 },
          event_condition: { event_id: "gate" },
        },
      ],
    };
    // The gate combines the 51-share milestone and the 26-share February
    // installment on March 1. The 26-share March installment stays in place.
    const grant = {
      ...v2Award,
      vestings: [
        { date: "2024-03-31", amount: "26" },
        { date: "2024-03-01", amount: "77" },
      ],
    };
    const records = [...base, sharedTemplate, grant, firing];
    const pending = accepted(vest(records, "2024-02-29"));
    expect(pending.materialization).toBe("pending");
    expect(pending.vestedQuantity).toEqual(quantity("0"));
    const matched = accepted(vest(records, "2024-03-01"));
    expect(matched.materialization).toBe("matched");
    expect(matched.vestedQuantity).toEqual(quantity("77"));
    expect(matched.unvestedQuantity).toEqual(quantity("26"));
    const wronglySplitGrant = {
      ...grant,
      vestings: [
        { date: "2024-02-29", amount: "26" },
        { date: "2024-03-01", amount: "51" },
        { date: "2024-03-31", amount: "26" },
      ],
    };
    expect(
      vest([...base, sharedTemplate, wronglySplitGrant], "2024-02-28"),
    ).toMatchObject({
      ok: false,
      code: "materialization_mismatch",
      sourceId: "issuance",
    });
  });

  it("rejects pending rows that require guessing multiple events or a contingent start", () => {
    const twoEventTemplate = {
      ...template,
      statements: [
        { ...milestone.statements[0], percentage: "0.5" },
        { order: 2, percentage: "0.5", event_condition: { event_id: "other" } },
      ],
    };
    const cases = [
      [twoEventTemplate, v2Award],
      [template, { ...v2Award, vesting_start_date: "9999-12-31" }],
    ] as const;
    for (const [terms, grant] of cases) {
      expect(
        accepted(vest([...base, terms, grant], "2024-02-28")).tranches,
      ).toEqual([]);
      expect(
        vest([...base, terms, { ...grant, vestings: rows }], "2024-02-28"),
      ).toMatchObject({
        ok: false,
        code: "unsupported_pending_materialization",
        sourceId: "issuance",
      });
    }
  });

  it("keeps a historical donor when a later milestone adds earlier vesting", () => {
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
    const afterEvent = accepted(vest([...records, firing], "2024-03-01"));
    expect(afterEvent.vestedQuantity).toEqual(quantity("53"));
    expect(afterEvent.unvestedQuantity).toEqual(quantity("50"));
    expect(afterEvent.tranches).toEqual([
      {
        date: "2024-02-28",
        quantity: quantity("1"),
        source: {
          kind: "acceleration",
          transactionId: "early",
          allocations: [
            {
              date: "2024-03-31",
              quantity: quantity("1"),
              source: { kind: "statement", statementOrder: 1 },
            },
          ],
        },
      },
      {
        date: "2024-03-01",
        quantity: quantity("52"),
        source: {
          kind: "statement",
          statementOrder: 2,
          eventId: "gate",
          eventTransactionId: "firing",
        },
      },
      {
        date: "2024-03-31",
        quantity: quantity("50"),
        source: { kind: "statement", statementOrder: 1 },
      },
    ]);
    const later = accepted(
      vest(
        [...records, firing, acceleration("later", "2024-03-01", "50")],
        "2024-03-01",
      ),
    );
    expect(later.vestedQuantity).toEqual(quantity("103"));
    expect(later.unvestedQuantity).toEqual(quantity("0"));
    expect(later.tranches.map(({ source }) => source)).toMatchObject([
      afterEvent.tranches[0].source,
      afterEvent.tranches[1].source,
      {
        transactionId: "later",
        allocations: [{ date: "2024-03-31", quantity: quantity("50") }],
      },
    ]);
    expect(
      vest(
        [...records, firing, acceleration("later", "2024-03-01", "51")],
        "2024-03-01",
      ),
    ).toMatchObject({
      ok: false,
      code: "over_acceleration",
      sourceId: "later",
    });
  });

  it("reconciles materialized rows at the effective cutoff and resolves earlier donors from dated evidence", () => {
    const mixedTemplate = {
      ...template,
      statements: [
        {
          order: 1,
          percentage: "0.5",
          schedule: { period_type: "MONTHS", period: 2, occurrences: 1 },
        },
        { ...milestone.statements[0], order: 2, percentage: "0.25" },
        {
          order: 3,
          percentage: "0.25",
          event_condition: { event_id: "other" },
        },
      ],
    };
    const grant = {
      ...v2Award,
      vestings: [
        { date: "2024-03-31", amount: "51" },
        { date: "2024-03-01", amount: "26" },
        { date: "2024-03-02", amount: "26" },
      ],
    };
    const records = [
      ...base,
      mixedTemplate,
      grant,
      acceleration("early", "2024-02-28", "1"),
      firing,
      { ...firing, id: "other-firing", event_id: "other", date: "2024-03-02" },
    ];
    const pending = accepted(vest(records, "2024-03-01"));
    expect(pending.materialization).toBe("pending");
    expect(pending.vestedQuantity).toEqual(quantity("27"));
    const matched = accepted(vest(records, "2024-03-02"));
    expect(matched.materialization).toBe("matched");
    expect(matched.vestedQuantity).toEqual(quantity("53"));
    expect(matched.unvestedQuantity).toEqual(quantity("50"));
    expect(matched.tranches[0]).toMatchObject({
      date: "2024-02-28",
      source: {
        transactionId: "early",
        allocations: [
          {
            date: "2024-03-31",
            source: { statementOrder: 1 },
            quantity: quantity("1"),
          },
        ],
      },
    });
  });

  it("freezes the acceleration basis at termination even when later v1 evidence changes rounding", () => {
    function condition(id: string, date: string, numerator: string) {
      return {
        id,
        trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date },
        next_condition_ids: [],
        portion: { numerator, denominator: "10" },
      };
    }
    const terms = {
      object_type: "VESTING_TERMS",
      id: "legacy",
      name: "Fictional vesting terms",
      description: "Test the cumulative rounding order",
      allocation_type: "CUMULATIVE_ROUND_DOWN",
      vesting_conditions: [
        condition("first", "2024-02-29", "3"),
        condition("donor", "2024-03-31", "1"),
        condition("last", "2024-04-30", "5"),
        {
          id: "gate",
          trigger: { type: "VESTING_EVENT" },
          next_condition_ids: [],
          portion: { numerator: "1", denominator: "10" },
        },
      ],
    };
    const records = [
      ...base,
      terms,
      { ...award, quantity: "3", vesting_terms_id: "legacy" },
      acceleration("early", "2024-02-28", "1"),
      {
        object_type: "TX_VESTING_EVENT",
        id: "legacy-firing",
        security_id: "award",
        vesting_condition_id: "gate",
        date: "2024-03-01",
      },
    ];
    expect(
      accepted(vest(records, "2024-02-28")).tranches[0].source,
    ).toMatchObject({
      allocations: [
        { source: { conditionId: "donor" }, quantity: quantity("1") },
      ],
    });
    expect(vest(records, "2024-03-01")).toMatchObject({
      ok: false,
      code: "changed_acceleration_basis",
      sourceId: "early",
    });
    const termination = {
      securityId: "award",
      date: "2024-02-29",
      evidenceId: "fictional-termination",
    };
    const on = accepted(vest(records, "2024-02-29", "award", { termination }));
    const after = accepted(
      vest(records, "2024-03-01", "award", { termination }),
    );
    expect(after).toEqual({ ...on, asOf: "2024-03-01" });
    expect(after.vestedQuantity).toEqual(quantity("1"));
    expect(after.unvestedQuantity).toEqual(quantity("2"));
    expect(after.stoppedQuantity).toEqual(quantity("2"));
    expect(after.tranches).toMatchObject([
      {
        date: "2024-02-28",
        source: {
          transactionId: "early",
          allocations: [
            {
              date: "2024-03-31",
              source: { conditionId: "donor" },
              quantity: quantity("1"),
            },
          ],
        },
      },
    ]);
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

  it("applies termination separately to two awards of the same holder", () => {
    const records = [
      ...base,
      template,
      v2Award,
      {
        ...v2Award,
        id: "other-issuance",
        security_id: "other",
        custom_id: "RSU-02",
      },
      {
        object_type: "CE_STAKEHOLDER_STATUS",
        id: "holder-exit",
        date: "2024-02-29",
        new_status: "TERMINATION_VOLUNTARY_GOOD_CAUSE",
        stakeholder_id: "holder",
      },
    ];
    const termination = {
      securityId: "award",
      date: "2024-02-29",
      evidenceId: "approved-award-termination",
      reason: "VOLUNTARY_GOOD_CAUSE",
    };
    const holderStatusOnly = accepted(vest(records, "2024-04-30"));
    expect(holderStatusOnly.termination).toBeUndefined();
    expect(holderStatusOnly.vestedQuantity).toEqual(quantity("103"));

    const stopped = accepted(
      vest(records, "2024-04-30", "award", { termination }),
    );
    expect(stopped.termination).toEqual(termination);
    expect(stopped.vestedQuantity).toEqual(quantity("34"));
    expect(stopped.stoppedQuantity).toEqual(quantity("69"));
    const continued = accepted(vest(records, "2024-04-30", "other"));
    expect(continued.termination).toBeUndefined();
    expect(continued.vestedQuantity).toEqual(quantity("103"));
    expect(continued.stoppedQuantity).toEqual(quantity("0"));

    const otherTermination = {
      securityId: "other",
      date: "2024-03-31",
      evidenceId: "approved-other-award-termination",
    };
    const later = accepted(
      vest(records, "2024-04-30", "other", { termination: otherTermination }),
    );
    expect(later.termination).toEqual(otherTermination);
    expect(later.vestedQuantity).toEqual(quantity("68"));
    expect(later.stoppedQuantity).toEqual(quantity("35"));
    expect(vest(records, "2024-04-30", "other", { termination })).toMatchObject(
      {
        ok: false,
        code: "invalid_termination",
      },
    );
    expect(
      vest(records, "2024-04-30", "award", {
        termination: { ...termination, date: "2024-01-09" },
      }),
    ).toMatchObject({ ok: false, code: "invalid_termination" });
  });

  it.each([
    ["2024-02-29", "103", "0"],
    ["2024-03-01", "0", "103"],
  ])(
    "uses a firing dated %s only if visible at termination",
    (date, vested, stopped) => {
      const termination = {
        securityId: "award",
        date: "2024-02-29",
        evidenceId: "fictional-termination",
      };
      const result = accepted(
        vest(
          [...base, milestone, v2Award, { ...firing, date }],
          "2024-03-01",
          "award",
          {
            termination,
          },
        ),
      );
      expect(result.vestedQuantity).toEqual(quantity(vested));
      expect(result.unvestedQuantity).toEqual(quantity(stopped));
      expect(result.stoppedQuantity).toEqual(quantity(stopped));
    },
  );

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
