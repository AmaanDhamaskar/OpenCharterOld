import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import golden from "../test/golden/award-vesting-balances.json" with { type: "json" };
import { reconcileAwardVesting } from "./award-vesting-balances.ts";
import { ExactValue } from "./exact-value.ts";
import { replayInstruments } from "./instrument-replay.ts";
import { decodeOcfPackage } from "./ocf/package-input.ts";
import { replayVesting } from "./vesting-replay.ts";

const start = "2024-01-31";
const cliff = "2024-03-31";
const price = { amount: "1", currency: "USD" };
const base = [
  {
    object_type: "ISSUER",
    id: "issuer",
    legal_name: "Fictional Issuer",
    country_of_formation: "US",
    formation_date: "2020-01-01",
  },
  ...["holder", "recipient"].map((id) => ({
    object_type: "STAKEHOLDER",
    id,
    name: { legal_name: `Fictional ${id}` },
    stakeholder_type: "INDIVIDUAL",
  })),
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
  {
    object_type: "STOCK_PLAN",
    id: "plan",
    plan_name: "Fictional Plan",
    initial_shares_reserved: "500",
    stock_class_ids: ["common"],
  },
];

const grant = {
  object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
  id: "issue-option",
  date: start,
  security_id: "option",
  stakeholder_id: "holder",
  stock_class_id: "common",
  stock_plan_id: "plan",
  custom_id: "O-1",
  early_exercisable: false,
  expiration_date: null as string | null,
  security_law_exemptions: [],
  termination_exercise_windows: [],
  quantity: golden.quantity,
};

const scheduleTerms = {
  vesting_start_date: start,
  vesting_template_id: "template",
};

const option = {
  ...grant,
  ...scheduleTerms,
  compensation_type: "OPTION_NSO",
  exercise_price: price,
};

const template = {
  object_type: "VESTING_TERMS",
  id: "template",
  statements: [
    {
      order: 1,
      percentage: "1",
      schedule: {
        occurrences: 4,
        period: 1,
        period_type: "MONTHS",
        cliff: { length: 2, period_type: "MONTHS", percentage: "0.5" },
      },
    },
  ],
};

const termination = {
  securityId: "option",
  date: cliff,
  reason: "INVOLUNTARY_OTHER",
  evidenceId: "fictional-recorded-decision",
};

const window = { reason: termination.reason, period: 1, period_type: "MONTHS" };

function stock(id: string, date: string, quantity: string, holder = "holder") {
  return {
    object_type: "TX_STOCK_ISSUANCE",
    id: `issue-${id}`,
    date,
    security_id: id,
    stakeholder_id: holder,
    stock_class_id: "common",
    custom_id: id,
    security_law_exemptions: [],
    stock_legend_ids: [],
    quantity,
    share_price: price,
  };
}

function exercise(
  id: string,
  date: string,
  quantity: string,
  award = option.security_id,
  holder = "holder",
  legacy = false,
) {
  const issue = stock(`${id}-stock`, date, quantity, holder);
  return [
    {
      object_type: legacy
        ? "TX_PLAN_SECURITY_EXERCISE"
        : "TX_EQUITY_COMPENSATION_EXERCISE",
      id,
      date,
      quantity,
      security_id: award,
      resulting_security_ids: [issue.security_id],
    },
    issue,
  ] as const;
}

function accepted<T>(
  result: { ok: true; value: T } | { ok: false; code: string },
) {
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

function balances(
  records: readonly unknown[],
  date: string,
  evidence?: Parameters<typeof reconcileAwardVesting>[1],
) {
  return reconcileAwardVesting(
    accepted(replayInstruments(records, date)),
    evidence,
  );
}

function expectQuantity(value: ExactValue, expected: string) {
  expect(value.compare(ExactValue.fromDecimal(expected))).toBe(0);
}

const exercises = golden.exercises.flatMap(({ date, quantity }, index) =>
  exercise(
    `exercise-${index}`,
    date,
    quantity,
    option.security_id,
    "holder",
    index === 1,
  ),
);

const repurchase = {
  object_type: "TX_STOCK_REPURCHASE",
  id: "repurchase",
  date: "2024-03-01",
  security_id: "exercise-0-stock",
  quantity: "15",
  price,
  consideration_text: "Fictional recorded full repurchase.",
};

describe("award vesting balances", () => {
  it.each(golden.positions)(
    "reconciles the early exercises on $date",
    (expected) => {
      const result = accepted(
        replayInstruments(
          [
            ...base,
            template,
            { ...option, early_exercisable: true },
            ...exercises,
            repurchase,
          ],
          expected.date,
        ),
      );
      const reconciliation = accepted(reconcileAwardVesting(result));
      const [position] = reconciliation.outstanding;
      expect(position.award.quantity).toBe(BigInt(expected.outstanding));
      expect(position.exercisableQuantity).toBe(position.award.quantity);
      expectQuantity(position.vestedQuantity, expected.vested);
      expectQuantity(position.unvestedQuantity, expected.unvested);
      expect(reconciliation.stockRestrictions).toHaveLength(
        expected.restricted.length,
      );
      for (const [
        index,
        restriction,
      ] of reconciliation.stockRestrictions.entries()) {
        expectQuantity(
          restriction.restrictedQuantity,
          expected.restricted[index],
        );
        expect(restriction.schedule).toMatchObject({
          securityId: "option",
          issuanceId: "issue-option",
          termsId: "template",
          asOf: expected.date,
        });
        expect(restriction.schedule.tranches[0].date).toBe(cliff);
        expect(restriction.issuance.security_id).toBe(
          `exercise-${index}-stock`,
        );
        expectQuantity(
          restriction.exercise.vestedQuantity,
          golden.exercises[index].vested,
        );
        expectQuantity(
          restriction.exercise.earlyExercisedQuantity,
          golden.exercises[index].early,
        );
      }
      expect(
        result.stock.positions.reduce(
          (sum, { quantity }) => sum + quantity,
          0n,
        ),
      ).toBe(BigInt(expected.issued));
      expect(
        reconciliation.settlements.reduce(
          (sum, { movement }) => sum + movement.quantity,
          position.award.quantity,
        ),
      ).toBe(BigInt(golden.quantity));
    },
  );

  it("rejects pre-cliff exercises and checks each partial against the remaining vested quantity", () => {
    const records = [...base, template, option];
    expect(
      balances([...records, ...exercise("too-soon", "2024-03-30", "1")], cliff),
    ).toMatchObject({
      ok: false,
      code: "insufficient_vested_award",
      sourceId: "too-soon",
    });
    const valid = [
      ...records,
      ...exercise("first", cliff, "20"),
      ...exercise("second", cliff, "39"),
    ];
    const [position] = accepted(balances(valid, cliff)).outstanding;
    expect(position.exercisableQuantity).toBe(1n);
    expectQuantity(position.vestedQuantity, "1");
    expectQuantity(position.unvestedQuantity, "60");
    expect(
      balances(
        [...valid, ...exercise("third", "2024-04-01", "2")],
        "2024-04-30",
      ),
    ).toMatchObject({
      ok: false,
      code: "insufficient_vested_award",
      sourceId: "third",
    });
  });

  it("preserves fractional materialized vesting while allowing only whole shares to be exercised", () => {
    const dated = {
      ...option,
      quantity: "5",
      vestings: [
        { date: cliff, amount: "2.5000" },
        { date: "2024-04-30", amount: "1.2" },
        { date: "2024-05-31", amount: "1.3" },
      ],
    };
    const records = [...base, template, dated];
    const [initial] = accepted(balances(records, cliff)).outstanding;
    expect(initial.exercisableQuantity).toBe(2n);
    expectQuantity(initial.vestedQuantity, "2.5");
    expectQuantity(initial.unvestedQuantity, "2.5");

    const exercised = [...records, ...exercise("first-two", cliff, "2")];
    const [position] = accepted(balances(exercised, cliff)).outstanding;
    expect(position.exercisableQuantity).toBe(0n);
    expectQuantity(position.vestedQuantity, "0.5");
    expectQuantity(position.unvestedQuantity, "2.5");
    expect(
      balances([...exercised, ...exercise("extra", cliff, "1")], cliff),
    ).toMatchObject({ ok: false, code: "insufficient_vested_award" });

    const [stopped] = accepted(
      balances(exercised, "2024-04-01", [
        { ...termination, date: "2024-04-01" },
      ]),
    ).outstanding;
    expect(stopped.exercisableQuantity).toBe(0n);
    expectQuantity(stopped.vestedQuantity, "0.5");
    expectQuantity(stopped.stoppedQuantity, "2.5");
  });

  it("uses finer template precision when rows fit a coarser scale", () => {
    const dates = ["2024-02-15", cliff];
    const events = dates.map((date, index) => ({
      object_type: "TX_VESTING_EVENT",
      id: `firing-${index}`,
      date,
      event_id: `event-${index}`,
      security_id: option.security_id,
    }));
    const terms = {
      ...template,
      statements: ["0.05", "0.05", "0.05", "0.85"].map((percentage, index) => ({
        order: index + 1,
        percentage,
        event_condition: { event_id: events[index % 2].event_id },
      })),
    };
    const dated = {
      ...option,
      quantity: "1",
      vestings: [
        { date: dates[0], amount: "0.1" },
        { date: dates[1], amount: "0.9" },
      ],
    };
    // At scale 1, both nonzero statement allocations fall on the second date.
    const [position] = accepted(
      balances([...base, terms, dated, ...events], cliff),
    ).outstanding;
    expectQuantity(position.vestedQuantity, "1");
    expect(position.exercisableQuantity).toBe(1n);
  });

  it("uses finer precision when rounding makes fired portions appear pending", () => {
    const eventIds = ["fired", "pending-first", "fired", "pending-second"];
    const terms = {
      ...template,
      statements: ["0.05", "0.05", "0.05", "0.85"].map((percentage, index) => ({
        order: index + 1,
        percentage,
        event_condition: { event_id: eventIds[index] },
      })),
    };
    const dated = {
      ...option,
      quantity: "1",
      vestings: [{ date: cliff, amount: "0.1" }],
    };
    const firing = {
      object_type: "TX_VESTING_EVENT",
      id: "milestone-fired",
      date: cliff,
      security_id: option.security_id,
      event_id: "fired",
    };
    // At scale 1, both fired portions round to zero and the row appears
    // attributable to two pending milestones. At scale 2, both portions vest.
    const [position] = accepted(
      balances([...base, terms, dated, firing], cliff),
    ).outstanding;
    expectQuantity(position.vestedQuantity, "0.1");
    expectQuantity(position.unvestedQuantity, "0.9");
    expect(position.exercisableQuantity).toBe(0n);
  });

  describe("precision for dated acceleration donors", () => {
    const donorDate = "2024-02-29";
    const accelerationDate = "2024-02-01";
    const terms = {
      ...template,
      statements: [
        {
          order: 1,
          percentage: "0.05",
          schedule: { occurrences: 1, period: 1, period_type: "MONTHS" },
        },
        {
          order: 2,
          percentage: "0.05",
          event_condition: { event_id: "pending" },
        },
        {
          order: 3,
          percentage: "0.05",
          schedule: { occurrences: 1, period: 0, period_type: "DAYS" },
        },
        {
          order: 4,
          percentage: "0.85",
          event_condition: { event_id: "pending" },
        },
      ],
    };
    const dated = {
      ...option,
      quantity: "1",
      vestings: [{ date: donorDate, amount: "0.10" }],
    };
    const acceleration = {
      object_type: "TX_VESTING_ACCELERATION",
      id: "template-acceleration",
      reason_text: "Fictional recorded acceleration.",
      date: accelerationDate,
      security_id: option.security_id,
      quantity: "0.10",
    };

    it.each([
      { quantity: "0.10", firstValidScale: 2 },
      { quantity: "0.20", firstValidScale: -1 },
    ])(
      "checks acceleration of $quantity against every supported scale",
      ({ quantity, firstValidScale }) => {
        const instruments = accepted(
          replayInstruments(
            [...base, terms, dated, { ...acceleration, quantity }],
            accelerationDate,
          ),
        );
        const { snapshot } = instruments.stock.history;
        const attempts = Array.from({ length: 11 }, (_, shareScale) =>
          replayVesting(snapshot, dated.security_id, { shareScale }),
        );
        const excess = {
          ok: false,
          code: "over_acceleration",
          sourceId: acceleration.id,
        };
        expect(attempts[1]).toMatchObject(excess);
        const matchedScale = attempts.findIndex(({ ok }) => ok);
        expect(matchedScale).toBe(firstValidScale);

        const result = reconcileAwardVesting(instruments);
        if (firstValidScale === -1) {
          for (const attempt of attempts.slice(1)) {
            expect(attempt).toMatchObject(excess);
          }
          expect(result).toEqual(attempts[10]);
          return;
        }

        const [position] = accepted(result).outstanding;
        expectQuantity(position.vestedQuantity, "0.10");
        expectQuantity(position.unvestedQuantity, "0.90");
        expect(position.exercisableQuantity).toBe(0n);
      },
    );

    it("keeps the original acceleration donors when a later milestone fires", () => {
      const firing = {
        object_type: "TX_VESTING_EVENT",
        id: "later-firing",
        date: "2024-02-15",
        event_id: "pending",
        security_id: option.security_id,
      };
      const issued = {
        ...dated,
        vestings: [...dated.vestings, { date: firing.date, amount: "0.90" }],
      };
      const records = [...base, terms, issued, acceleration, firing];
      const [position] = accepted(balances(records, firing.date)).outstanding;
      expectQuantity(position.vestedQuantity, "1");
      expect(position.exercisableQuantity).toBe(1n);
      expect(
        balances(
          [...records, ...exercise("before-firing", accelerationDate, "1")],
          firing.date,
        ),
      ).toMatchObject({ ok: false, code: "insufficient_vested_award" });
    });
  });

  it("rejects ambiguity at every scale without using later milestone evidence", () => {
    const terms = {
      ...template,
      statements: ["0.4", "0.6"].map((percentage, index) => ({
        order: index + 1,
        percentage,
        event_condition: { event_id: `gate-${index}` },
      })),
    };
    const dated = {
      ...option,
      early_exercisable: true,
      quantity: "1",
      vestings: [{ date: cliff, amount: "0.4" }],
    };
    const firing = {
      object_type: "TX_VESTING_EVENT",
      id: "later-milestone",
      date: cliff,
      security_id: option.security_id,
      event_id: "gate-0",
    };
    const records = [...base, terms, dated, firing];
    // Both pending amounts are positive and exact at every representable
    // scale. The later firing can reconcile the row only on its own date.
    const movements = exercise("before-firing", "2024-03-30", "1");
    expect(balances([...records, ...movements], cliff)).toMatchObject({
      ok: false,
      code: "unsupported_pending_materialization",
      sourceId: dated.id,
    });
    const [position] = accepted(balances(records, cliff)).outstanding;
    expectQuantity(position.vestedQuantity, "0.4");
  });

  it("keeps whole-share template rounding for integral materializations with trailing zeros", () => {
    const dated = {
      ...option,
      quantity: "5",
      vestings: [
        { date: cliff, amount: "2.000" },
        { date: "2024-04-30", amount: "1.00" },
        { date: "2024-05-31", amount: "2" },
      ],
    };
    const [position] = accepted(
      balances([...base, template, dated], cliff),
    ).outstanding;
    expect(position.exercisableQuantity).toBe(2n);
    expectQuantity(position.vestedQuantity, "2");
  });

  it("rejects early stock settlements with ambiguous lot allocations", () => {
    const date = "2024-02-10";
    const [movement] = exercise("mixed-results", date, "10");
    expect(
      balances(
        [
          ...base,
          template,
          { ...option, early_exercisable: true },
          {
            ...movement,
            resulting_security_ids: ["first-stock", "second-stock"],
          },
          stock("first-stock", date, "5"),
          stock("second-stock", date, "5"),
        ],
        date,
      ),
    ).toMatchObject({
      ok: false,
      code: "unsupported_stock_restriction_allocation",
      sourceId: movement.id,
    });
  });

  it("uses acceleration on its date and denies lookahead", () => {
    const date = "2024-02-29";
    const acceleration = {
      object_type: "TX_VESTING_ACCELERATION",
      id: "acceleration",
      reason_text: "Fictional recorded acceleration.",
      date,
      security_id: option.security_id,
      quantity: "20",
    };
    const records = [...base, template, option, acceleration];
    expect(
      balances([...records, ...exercise("too-soon", "2024-02-28", "20")], date),
    ).toMatchObject({ ok: false, code: "insufficient_vested_award" });
    const [position] = accepted(
      balances([...records, ...exercise("can-exercise", date, "20")], date),
    ).outstanding;
    expect(position.exercisableQuantity).toBe(0n);
    expectQuantity(
      accepted(
        balances([...records, ...exercise("can-exercise", date, "20")], cliff),
      ).outstanding[0].vestedQuantity,
      "40",
    );
  });

  it("uses fractional acceleration with integral materialized rows", () => {
    const date = "2024-02-29";
    const dated = {
      ...grant,
      compensation_type: option.compensation_type,
      exercise_price: price,
      quantity: "5",
      vestings: [{ date: cliff, amount: "5" }],
    };
    const acceleration = {
      object_type: "TX_VESTING_ACCELERATION",
      id: "fractional-acceleration",
      reason_text: "Fictional recorded acceleration.",
      date,
      security_id: option.security_id,
      quantity: "0.5",
    };
    const records = [...base, dated, acceleration];
    const [position] = accepted(balances(records, date)).outstanding;
    expectQuantity(position.vestedQuantity, "0.5");
    expectQuantity(position.unvestedQuantity, "4.5");
    expect(position.exercisableQuantity).toBe(0n);
    expect(
      balances([...records, ...exercise("extra", date, "1")], date),
    ).toMatchObject({ ok: false, code: "insufficient_vested_award" });
  });

  it("keeps the precision of an exercise before later fractional evidence", () => {
    const date = "2024-04-01";
    const acceleration = {
      object_type: "TX_VESTING_ACCELERATION",
      id: "later-acceleration",
      reason_text: "Fictional recorded acceleration.",
      date,
      security_id: option.security_id,
      quantity: "0.5",
    };
    const result = accepted(
      balances(
        [
          ...base,
          template,
          { ...option, quantity: "5", early_exercisable: true },
          ...exercise("early", cliff, "3"),
          acceleration,
        ],
        date,
      ),
    );
    expectQuantity(result.settlements[0].vestedQuantity, "2");
    expectQuantity(result.settlements[0].earlyExercisedQuantity, "1");
    expectQuantity(result.stockRestrictions[0].restrictedQuantity, "0");
  });

  it("uses milestone evidence only through the settlement movement date", () => {
    const gate = {
      ...template,
      statements: [
        { order: 1, percentage: "1", event_condition: { event_id: "gate" } },
      ],
    };
    const firing = {
      object_type: "TX_VESTING_EVENT",
      id: "milestone",
      security_id: option.security_id,
      date: cliff,
      event_id: "gate",
    };
    const records = [...base, gate, option, firing];
    expect(
      balances(
        [...records, ...exercise("before-event", "2024-03-30", "1")],
        cliff,
      ),
    ).toMatchObject({
      ok: false,
      code: "insufficient_vested_award",
      sourceId: "before-event",
    });
    const [position] = accepted(
      balances([...records, ...exercise("on-event", cliff, "12")], cliff),
    ).outstanding;
    expectQuantity(position.vestedQuantity, "108");
    expectQuantity(position.unvestedQuantity, "0");
  });

  it.each(["TX_EQUITY_COMPENSATION", "TX_PLAN_SECURITY"])(
    "tracks %s releases through delayed delivery",
    (alias) => {
      const rsu = {
        ...grant,
        ...scheduleTerms,
        object_type: `${alias}_ISSUANCE`,
        compensation_type: "RSU",
      };
      const settlement = "2024-04-15";
      const release = {
        object_type: `${alias}_RELEASE`,
        id: "release",
        date: cliff,
        security_id: rsu.security_id,
        quantity: "20",
        settlement_date: settlement,
        release_price: price,
        resulting_security_ids: ["delivered"],
      };
      const records = [
        ...base,
        template,
        rsu,
        release,
        stock("delivered", settlement, "20"),
      ];
      for (const date of [cliff, settlement]) {
        const result = accepted(replayInstruments(records, date));
        const resolved = accepted(reconcileAwardVesting(result));
        expect(resolved.outstanding[0].releasableQuantity).toBe(40n);
        expect(resolved.outstanding[0].exercisableQuantity).toBe(0n);
        expect(resolved.outstanding[0].award.quantity).toBe(100n);
        expect(resolved.settlements[0].movement.settlement.kind).toBe(
          date === cliff ? "pending" : "issued",
        );
        expect(result.stock.positions).toHaveLength(date === cliff ? 0 : 1);
      }
      const early = records.map((record) =>
        record.id === "release" ? { ...release, date: "2024-03-30" } : record,
      );
      expect(balances(early, settlement)).toMatchObject({
        ok: false,
        code: "insufficient_vested_award",
      });
    },
  );

  it("preserves the original schedule across a whole transfer and rejects ambiguous partitions", () => {
    const date = "2024-02-15";
    const successor = {
      ...option,
      id: "issue-successor",
      security_id: "successor",
      stakeholder_id: "recipient",
      custom_id: "O-2",
      date,
    };
    const transfer = {
      object_type: "TX_EQUITY_COMPENSATION_TRANSFER",
      id: "transfer",
      date,
      security_id: "option",
      quantity: "120",
      resulting_security_ids: [successor.security_id],
    };
    const whole = [...base, template, option, successor, transfer];
    const [position] = accepted(
      balances(
        [
          ...whole,
          ...exercise(
            "successor-exercise",
            cliff,
            "12",
            "successor",
            "recipient",
          ),
        ],
        cliff,
      ),
    ).outstanding;
    expect(position.award.issuance.security_id).toBe("successor");
    expect(position.award.originalIssuance.security_id).toBe("option");
    expectQuantity(position.vestedQuantity, "48");
    expectQuantity(position.unvestedQuantity, "60");

    const balance = {
      ...option,
      id: "issue-balance",
      security_id: "balance",
      custom_id: "O-3",
      date,
      quantity: "80",
    };
    const partition = [
      ...base,
      template,
      option,
      balance,
      { ...successor, quantity: "40" },
      { ...transfer, quantity: "40", balance_security_id: balance.security_id },
    ];
    expect(balances(partition, cliff)).toMatchObject({
      ok: false,
      code: "unsupported_award_allocation",
      sourceId: transfer.id,
    });
    const afterVesting = partition.map((record) =>
      [transfer.id, balance.id, successor.id].includes(record.id)
        ? { ...record, date: "2024-06-01" }
        : record,
    );
    expect(
      accepted(balances(afterVesting, "2024-06-01")).outstanding.map(
        ({ exercisableQuantity }) => exercisableQuantity,
      ),
    ).toEqual([80n, 40n]);

    expect(
      balances(
        [
          ...whole,
          {
            object_type: "TX_VESTING_ACCELERATION",
            id: "successor-acceleration",
            reason_text: "Fictional recorded acceleration.",
            date: cliff,
            security_id: "successor",
            quantity: "20",
          },
        ],
        cliff,
      ),
    ).toMatchObject({ ok: false, code: "unsupported_successor_vesting" });
  });

  it.each([
    {
      period: 0,
      unit: "DAYS",
      eventDate: cliff,
      last: cliff,
      next: "2024-04-01",
    },
    {
      period: 2,
      unit: "DAYS",
      eventDate: cliff,
      last: "2024-04-02",
      next: "2024-04-03",
    },
    {
      period: 1,
      unit: "MONTHS",
      eventDate: cliff,
      last: "2024-04-30",
      next: "2024-05-01",
    },
    {
      period: 1,
      unit: "YEARS",
      eventDate: "2024-02-29",
      last: "2025-02-28",
      next: "2025-03-01",
    },
  ])(
    "uses the inclusive $unit exercise window through $last",
    ({ period, unit, eventDate, last, next }) => {
      const legacy = {
        ...grant,
        compensation_type: option.compensation_type,
        exercise_price: price,
        vestings: [{ date: start, amount: "120" }],
        termination_exercise_windows: [
          { ...window, period, period_type: unit },
        ],
      };
      const evidence = [{ ...termination, date: eventDate }];
      const records = [...base, legacy];
      const lastDay = accepted(
        balances(
          [...records, ...exercise("last-day", last, "10")],
          last,
          evidence,
        ),
      );
      expect(lastDay.outstanding[0]).toMatchObject({
        expiresOn: last,
        exercisableQuantity: 110n,
      });
      const expired = accepted(balances(records, next, evidence));
      expect(expired.outstanding).toEqual([]);
      expect(expired.expired[0]).toMatchObject({
        expiresOn: last,
        exercisableQuantity: 0n,
      });
      expectQuantity(expired.expired[0].vestedQuantity, "120");
      expect(
        balances(
          [...records, ...exercise("too-late", next, "1")],
          next,
          evidence,
        ),
      ).toMatchObject({
        ok: false,
        code: "closed_exercise_window",
        sourceId: "too-late",
      });
    },
  );

  it("permits transfers through termination expiry and cancellations after it", () => {
    const last = "2024-02-29";
    const next = "2024-03-01";
    const evidence = [{ ...termination, date: last }];
    const vested = {
      ...grant,
      compensation_type: option.compensation_type,
      exercise_price: price,
      termination_exercise_windows: [
        { ...window, period: 0, period_type: "DAYS" },
      ],
    };
    const transfersOn = (date: string) => [
      ...base,
      vested,
      {
        ...vested,
        id: "issue-successor",
        security_id: "successor",
        stakeholder_id: "recipient",
        custom_id: "O-2",
        date,
      },
      {
        object_type: "TX_EQUITY_COMPENSATION_TRANSFER",
        id: "transfer",
        date,
        security_id: vested.security_id,
        quantity: vested.quantity,
        resulting_security_ids: ["successor"],
      },
    ];
    const [lastDay] = accepted(
      balances(transfersOn(last), last, evidence),
    ).outstanding;
    expect(lastDay.award.issuance.security_id).toBe("successor");
    expect(lastDay).toMatchObject({
      expiresOn: last,
      exercisableQuantity: 120n,
    });
    expect(balances(transfersOn(next), next, evidence)).toMatchObject({
      ok: false,
      code: "closed_exercise_window",
      sourceId: "transfer",
    });

    const cancellation = {
      object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
      id: "cancel-expired",
      date: next,
      security_id: vested.security_id,
      quantity: vested.quantity,
      reason_text: "Fictional cancellation after expiration.",
    };
    const retired = accepted(
      balances([...base, vested, cancellation], next, evidence),
    );
    expect(retired.outstanding).toEqual([]);
    expect(retired.expired).toEqual([]);
  });

  it("uses the earlier expiration, freezes stopped rights, and requires grant-specific evidence", () => {
    const dated = {
      ...option,
      early_exercisable: true,
      expiration_date: "2024-04-05",
      termination_exercise_windows: [window],
    };
    const status = {
      object_type: "CE_STAKEHOLDER_STATUS",
      id: "status",
      date: cliff,
      stakeholder_id: "holder",
      new_status: "TERMINATION_INVOLUNTARY_OTHER",
    };
    const records = [...base, template, dated, status];
    expect(
      accepted(balances(records, "2024-03-30", [termination])).outstanding[0]
        .exercisableQuantity,
    ).toBe(120n);
    expect(
      accepted(balances(records, "2024-04-05")).outstanding[0]
        .exercisableQuantity,
    ).toBe(120n);
    const [position] = accepted(
      balances(records, "2024-04-05", [termination]),
    ).outstanding;
    expect(position).toMatchObject({
      termination,
      expiresOn: "2024-04-05",
      exercisableQuantity: 60n,
    });
    expectQuantity(position.stoppedQuantity, "60");
    const [expired] = accepted(
      balances(records, "2024-06-01", [termination]),
    ).expired;
    expectQuantity(expired.vestedQuantity, "60");
    expectQuantity(expired.unvestedQuantity, "60");
    expect(
      balances(
        [...records, ...exercise("post-termination", cliff, "61")],
        cliff,
        [termination],
      ),
    ).toMatchObject({ ok: false, code: "insufficient_vested_award" });
    expect(
      balances(records, cliff, [{ ...termination, securityId: "wrong-award" }]),
    ).toMatchObject({ ok: false, code: "invalid_termination" });
    expect(balances(records, cliff, [termination, termination])).toMatchObject({
      ok: false,
      code: "invalid_termination",
    });
    expect(
      balances(records, cliff, [
        { ...termination, reason: "INVOLUNTARY_DEATH" },
      ]),
    ).toMatchObject({ ok: false, code: "unsupported_termination_window" });
    expect(
      balances(
        [
          ...base,
          template,
          { ...dated, termination_exercise_windows: [window, window] },
        ],
        cliff,
        [termination],
      ),
    ).toMatchObject({ ok: false, code: "unsupported_termination_window" });
  });

  it("reports the stopped balance before a cliff without requiring an exercise window", () => {
    const records = [...base, template, { ...option, early_exercisable: true }];
    const evidence = { ...termination, date: "2024-03-30" };
    const [position] = accepted(
      balances(records, cliff, [evidence]),
    ).outstanding;
    expect(position).toMatchObject({
      termination: evidence,
      exercisableQuantity: 0n,
      expiresOn: undefined,
    });
    expectQuantity(position.vestedQuantity, "0");
    expectQuantity(position.unvestedQuantity, "120");
    expectQuantity(position.stoppedQuantity, "120");
    expect(
      balances([...records, ...exercise("on-cliff", cliff, "1")], cliff, [
        evidence,
      ]),
    ).toMatchObject({
      ok: false,
      code: "insufficient_vested_award",
      sourceId: "on-cliff",
    });
  });

  it("keeps the stock lapse schedule past award expiration and stops it at recorded termination", () => {
    const dated = {
      ...option,
      early_exercisable: true,
      expiration_date: "2024-02-15",
    };
    const records = [
      ...base,
      template,
      dated,
      ...exercise("early", "2024-02-15", "80"),
    ];
    const open = accepted(balances(records, "2024-04-30"));
    expectQuantity(open.expired[0].vestedQuantity, "0");
    expectQuantity(open.stockRestrictions[0].restrictedQuantity, "0");
    const stopped = accepted(balances(records, "2024-04-30", [termination]));
    expectQuantity(stopped.stockRestrictions[0].restrictedQuantity, "20");
    expectQuantity(stopped.expired[0].stoppedQuantity, "0");
    expect(stopped.stockRestrictions[0].schedule.termination).toEqual(
      termination,
    );
  });

  it("rejects acceleration after verified termination even when the grant was fully exercised", () => {
    const early = {
      ...option,
      early_exercisable: true,
      termination_exercise_windows: [window],
    };
    const records = [
      ...base,
      template,
      early,
      ...exercise("full", "2024-02-10", "120"),
      {
        object_type: "TX_VESTING_ACCELERATION",
        id: "after-termination",
        reason_text: "Fictional purported acceleration.",
        date: "2024-04-01",
        security_id: option.security_id,
        quantity: "10",
      },
    ];
    expect(balances(records, "2024-04-02", [termination])).toMatchObject({
      ok: false,
      code: "invalid_acceleration",
      sourceId: "after-termination",
    });
  });

  it("rejects aggregate calendar work across grants that are each individually valid", () => {
    const contingent = {
      ...option,
      vesting_start_date: "9999-12-31",
    };
    const grants = Array.from({ length: 13 }, (_, index) => ({
      ...contingent,
      id: `grant-${index}`,
      security_id: `option-${index}`,
      custom_id: `option-${index}`,
    }));
    expect(
      accepted(balances([...base, template, grants[0]], start)).outstanding,
    ).toHaveLength(1);
    expect(balances([...base, template, ...grants], start)).toMatchObject({
      ok: false,
      code: "calculation_limit",
    });
  });

  it("charges every pending template attempt through scale ten", () => {
    const eventIds = ["fired", "pending-first", "fired", "pending-second"];
    const percentages = [
      "0.0000000001",
      "0.0999999999",
      "0.0999999999",
      "0.8000000001",
    ];
    const terms = {
      ...template,
      statements: percentages.map((percentage, index) => ({
        order: index + 1,
        percentage,
        event_condition: { event_id: eventIds[index] },
        ...(index === 3
          ? { schedule: { occurrences: 1, period: 1, period_type: "MONTHS" } }
          : {}),
      })),
    };
    const grants = Array.from({ length: 2 }, (_, index) => ({
      ...option,
      id: `grant-${index}`,
      security_id: `option-${index}`,
      custom_id: `option-${index}`,
      vesting_start_date: "9999-12-31",
      quantity: "1",
      vestings: [{ date: cliff, amount: "0.1" }],
    }));
    const events = grants.map(({ security_id }, index) => ({
      object_type: "TX_VESTING_EVENT",
      id: `firing-${index}`,
      date: cliff,
      security_id,
      event_id: "fired",
    }));
    // The firing allocates 0.1 minus one quantum at scales 1 through 9.
    // At scale 10 it matches the row. Each attempt on a contingent template
    // costs more than one million work units, so two grants exceed the budget.
    const [position] = accepted(
      balances([...base, terms, grants[0], events[0]], cliff),
    ).outstanding;
    expectQuantity(position.vestedQuantity, "0.1");
    expect(
      balances([...base, terms, ...grants, ...events], cliff),
    ).toMatchObject({
      ok: false,
      code: "calculation_limit",
      sourceId: grants[1].id,
    });
  });

  it("rejects aggregate legacy ancestry work across individually valid grants", () => {
    const conditions = 300;
    const terms = {
      object_type: "VESTING_TERMS",
      id: "legacy-terms",
      name: "Fictional legacy schedule",
      description: "A chain of absolute conditions with remainder allocations.",
      allocation_type: "CUMULATIVE_ROUND_DOWN",
      vesting_conditions: Array.from({ length: conditions }, (_, index) => ({
        id: `condition-${index}`,
        trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date: start },
        next_condition_ids:
          index + 1 < conditions ? [`condition-${index + 1}`] : [],
        portion: { numerator: "1", denominator: "1", remainder: true },
      })),
    };
    const grants = Array.from({ length: 56 }, (_, index) => ({
      ...grant,
      compensation_type: option.compensation_type,
      exercise_price: price,
      vesting_terms_id: terms.id,
      id: `grant-${index}`,
      security_id: `option-${index}`,
      custom_id: `option-${index}`,
    }));
    const [position] = accepted(
      balances([...base, terms, grants[0]], start),
    ).outstanding;
    expect(position.exercisableQuantity).toBe(120n);
    // Each 300-condition grant visits 89,700 ancestry edges, merges 45,150
    // descendants and scans 90,000 related entries. The 56 grants together
    // exceed the work budget even before the remaining schedule passes.
    expect(balances([...base, terms, ...grants], start)).toMatchObject({
      ok: false,
      code: "calculation_limit",
    });
  });

  it("reconciles the fictional Lumen ledger for the T20 dated cap table", () => {
    const directory = new URL(
      "../test/fixtures/lumen-labs-ocf/",
      import.meta.url,
    );
    const records = accepted(
      decodeOcfPackage(
        readdirSync(directory).map((name) => ({
          name,
          bytes: readFileSync(new URL(name, directory)),
        })),
      ),
    ).objects;

    const instruments = accepted(replayInstruments(records, golden.lumen.date));
    const result = accepted(reconcileAwardVesting(instruments));
    expect(result.outstanding).toHaveLength(1);
    expect(result.expired).toHaveLength(0);
    expect(result.stockRestrictions).toHaveLength(0);
    const [position] = result.outstanding;
    expect(position.award.issuance.security_id).toBe(
      "lumen-security-active-option",
    );
    expect(position.award.quantity).toBe(BigInt(golden.lumen.outstanding));
    expectQuantity(position.vestedQuantity, golden.lumen.vested);
    expectQuantity(position.unvestedQuantity, golden.lumen.unvested);
    expect(result.settlements).toHaveLength(1);
    expect(result.settlements[0].movement).toMatchObject({
      quantity: BigInt(golden.lumen.exercised),
      settlement: { kind: "issued" },
    });
    expect(
      instruments.stock.positions.reduce(
        (sum, { quantity }) => sum + quantity,
        0n,
      ),
    ).toBe(BigInt(golden.lumen.issued));
  });
});
