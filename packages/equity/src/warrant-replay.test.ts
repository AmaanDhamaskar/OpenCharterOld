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
import golden from "../test/golden/warrant-replay.json";
import { replayStock } from "./stock-replay.ts";
import { replayWarrants } from "./warrant-replay.ts";

const first = "2024-03-01";
const second = "2024-03-02";
const third = "2024-03-03";
const fourth = "2024-03-04";
const expiry = "2024-03-05";
const after = "2024-03-06";
const price = { currency: "USD", amount: "1.25" };
const base = [
  ...classHistory.records.slice(0, 3),
  ...["a", "b", "c"].map((id) => ({
    id,
    object_type: "STAKEHOLDER",
    stakeholder_type: "INSTITUTION",
    name: { legal_name: `Fictional holder ${id}` },
  })),
];

function trigger(
  quantity: string,
  type = "ELECTIVE_AT_WILL",
  stockClassId = "common",
) {
  return {
    type,
    trigger_id: "elect",
    conversion_right: {
      type: "WARRANT_CONVERSION_RIGHT",
      converts_to_stock_class_id: stockClassId,
      conversion_mechanism: {
        type: "FIXED_AMOUNT_CONVERSION",
        converts_to_quantity: quantity,
      },
    },
  };
}

function issue(
  security_id: string,
  quantity: string,
  date = first,
  stakeholder_id = "a",
) {
  return {
    object_type: "TX_WARRANT_ISSUANCE",
    id: `issue-${security_id}`,
    security_id,
    stakeholder_id,
    custom_id: `certificate-${security_id}`,
    security_law_exemptions: [],
    date,
    quantity,
    quantity_source: "INSTRUMENT_FIXED",
    exercise_price: price,
    purchase_price: price,
    warrant_expiration_date: expiry,
    exercise_triggers: [trigger(quantity)],
  };
}

function stockIssue(
  security_id: string,
  quantity: string,
  date = third,
  stakeholder_id = "a",
  stock_class_id = "common",
) {
  return {
    object_type: "TX_STOCK_ISSUANCE",
    id: `issue-${security_id}`,
    date,
    security_id,
    stakeholder_id,
    custom_id: `certificate-${security_id}`,
    security_law_exemptions: [],
    stock_class_id,
    quantity,
    share_price: price,
    stock_legend_ids: [],
  };
}

function exercise(
  security_id: string,
  resulting_security_ids: string[],
  date = third,
) {
  return {
    object_type: "TX_WARRANT_EXERCISE",
    id: "exercise",
    security_id,
    date,
    resulting_security_ids,
    trigger_id: "elect",
  };
}

function accept(security_id: string, date: string, id = "accept") {
  return { object_type: "TX_WARRANT_ACCEPTANCE", id, security_id, date };
}

function transfer(
  quantity: string,
  resulting_security_ids: string[],
  balance_security_id?: string,
) {
  return {
    object_type: "TX_WARRANT_TRANSFER",
    id: "transfer",
    security_id: "initial",
    date: second,
    quantity,
    resulting_security_ids,
    ...(balance_security_id === undefined ? {} : { balance_security_id }),
  };
}

function cancel(
  quantity: string,
  security_id = "initial",
  date = second,
  balance_security_id?: string,
) {
  return {
    object_type: "TX_WARRANT_CANCELLATION",
    id: "cancel",
    security_id,
    date,
    quantity,
    reason_text: "Fictional cancellation",
    ...(balance_security_id === undefined ? {} : { balance_security_id }),
  };
}

function run(records: unknown[], asOf = third) {
  const stock = replayStock([...base, ...records], asOf);
  if (!stock.ok) return stock;
  return replayWarrants(stock.value, asOf);
}

function success<T>(
  result: { ok: true; value: T } | { ok: false; code: string },
): T {
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

const initial = issue("initial", golden.initial);
const stocked = stockIssue("exercised", "5");
const sold = transfer(golden.transferred, ["to-b", "to-c"], "remainder");
const toB = issue("to-b", golden.recipients[0], second, "b");
const toC = issue("to-c", golden.recipients[1], second, "c");
const remainder = issue("remainder", golden.transferBalance, second);
const reduced = issue("reduced", golden.cancellationBalance, third);
const exactInitial = issue("initial", "5");

function omit<T extends object, K extends keyof T>(
  record: T,
  ...keys: K[]
): Omit<T, K> {
  const copy = { ...record };
  for (const key of keys) Reflect.deleteProperty(copy, key);
  return copy;
}

function resultWith(
  warranty: unknown = exactInitial,
  result = stocked,
  movement = exercise("initial", ["exercised"]),
) {
  return [warranty, result, movement];
}

describe("dated warrant replay", () => {
  it("conserves a large synthetic transfer, cancellation, exercise and resulting stock history", () => {
    const records = [
      initial,
      toB,
      toC,
      remainder,
      reduced,
      sold,
      accept("initial", second, "z-accept"),
      accept("to-b", second, "accept-result"),
      cancel(golden.cancelled, "remainder", third, "reduced"),
      exercise("to-b", ["whole", "small"], fourth),
      stockIssue("whole", golden.exerciseResults[0], fourth, "b"),
      stockIssue("small", golden.exerciseResults[1], fourth, "b"),
      stockIssue("moved", golden.stockAfterLaterTransfer[1], expiry, "c"),
      {
        ...transfer("2", ["moved"]),
        object_type: "TX_STOCK_TRANSFER",
        id: "stock-transfer",
        security_id: "small",
        date: expiry,
      },
    ];
    const unmodified = structuredClone(records);
    const before = success(run(records, first));
    expect(before.outstanding.map((position) => position.quantity)).toEqual([
      { kind: "exact", shares: BigInt(golden.initial) },
    ]);
    expect(before.movements).toEqual([]);

    const atTransfer = success(run(records, second));
    expect(
      atTransfer.outstanding.map(({ holderId, quantity }) => [
        holderId,
        quantity,
      ]),
    ).toEqual([
      ["a", { kind: "exact", shares: BigInt(golden.transferBalance) }],
      ["b", { kind: "exact", shares: BigInt(golden.recipients[0]) }],
      ["c", { kind: "exact", shares: BigInt(golden.recipients[1]) }],
    ]);
    expect(
      atTransfer.acceptances.map(
        ({ position }) => position.issuance.security_id,
      ),
    ).toEqual(["to-b", "initial"]);

    const beforeExercise = success(run(records, third));
    expect(
      beforeExercise.movements.map(({ shares }) => shares.toString()),
    ).toEqual([golden.transferred, golden.cancelled]);
    const exerciseDay = success(run(records, fourth));
    const duringExpiry = success(run(records, expiry));
    expect(
      duringExpiry.outstanding.map(({ quantity, targetStockClassId }) => [
        quantity,
        targetStockClassId,
      ]),
    ).toEqual([
      [{ kind: "exact", shares: BigInt(golden.cancellationBalance) }, "common"],
      [{ kind: "exact", shares: BigInt(golden.recipients[1]) }, "common"],
    ]);
    const [exerciseEvent] = duringExpiry.movements.filter(
      (movement) => movement.kind === "exercise",
    );
    expect(exerciseEvent).toEqual({
      ...exerciseDay.movements[2],
      kind: "exercise",
      shares: BigInt(golden.recipients[0]),
      stockClassId: "common",
      stockResults: [
        {
          securityId: "whole",
          issuanceId: "issue-whole",
          shares: BigInt(golden.exerciseResults[0]),
        },
        {
          securityId: "small",
          issuanceId: "issue-small",
          shares: BigInt(golden.exerciseResults[1]),
        },
      ],
      trigger: trigger(golden.recipients[0]),
      source: {
        ...exerciseEvent.source,
        originalIssuance: initial,
        issuance: toB,
        holderId: "b",
      },
    });
    const stock = success(replayStock([...base, ...records], after));
    expect(stock.positions.map(({ quantity }) => quantity.toString())).toEqual(
      [...golden.stockAfterLaterTransfer].reverse(),
    );
    expect(stock.positions.map(({ securityId }) => securityId)).toEqual([
      "moved",
      "whole",
    ]);
    const end = success(replayWarrants(stock, after));
    expect(end.outstanding).toEqual([]);
    expect(end.expired).toEqual(duringExpiry.outstanding);
    expect(end.movements).toEqual(duringExpiry.movements);
    expect(success(run([...records].reverse(), after))).toEqual(end);
    expect(records).toEqual(unmodified);
    expect(Object.isFrozen(end.expired[0].originalIssuance)).toBe(true);
  });

  it.each(["a-accept", "z-accept"])(
    "records same-day acceptance %s despite stock settlement order",
    (id) => {
      const result = success(
        run([...resultWith(), accept("initial", third, id)]),
      );
      expect(
        result.acceptances.map(({ transaction }) => transaction.id),
      ).toEqual([id]);
      expect(result.outstanding).toEqual([]);
    },
  );

  it("uses the existing fictional warrant settlement and precedes it at the prior cutoff", () => {
    const ledger = [
      manifest.issuer,
      ...classes.items,
      ...stakeholders.items,
      ...legends.items,
      ...plans.items,
      ...transactions.items,
      ...valuations.items,
      ...vesting.items,
      ...financings.items,
    ];
    const before = success(replayStock(ledger, "2025-06-11"));
    expect(
      success(replayWarrants(before, "2025-06-11")).outstanding[0].quantity,
    ).toEqual({ kind: "exact", shares: 25_000n });
    const closing = success(replayStock(ledger, "2025-06-12"));
    const result = success(replayWarrants(closing, "2025-06-12"));
    expect(result.outstanding).toEqual([]);
    expect(result.movements[0]).toMatchObject({
      kind: "exercise",
      shares: 25_000n,
      stockResults: [
        { issuanceId: "lumen-tx-issue-from-warrant", shares: 25_000n },
      ],
    });
    expect(
      closing.positions.filter(
        ({ securityId }) => securityId === "lumen-security-from-warrant",
      ),
    ).toHaveLength(1);
  });

  it("rejects incompatible cutoffs on a stock replay", () => {
    const early = success(replayStock([...base, exactInitial], first));
    expect(replayWarrants(early, second)).toMatchObject({
      ok: false,
      code: "invalid_cutoff",
    });
    const closing = success(replayStock([...base, ...resultWith()], third));
    expect(replayWarrants(closing, second)).toMatchObject({
      ok: false,
      code: "invalid_cutoff",
    });
    expect(replayWarrants(closing, "2024-02-30")).toMatchObject({
      ok: false,
      code: "invalid_cutoff",
    });
  });

  it("requires the same cutoff across a class approval with no intervening transactions", () => {
    const laterClass = {
      ...classHistory.records[1],
      id: "later-class",
      board_approval_date: third,
    };
    const records = [...base, exactInitial, laterClass];
    const before = success(replayStock(records, second));
    const afterApproval = success(replayStock(records, third));
    expect(before.history.snapshot.transactions).toEqual(
      afterApproval.history.snapshot.transactions,
    );
    expect(before.history.stockClassAt(laterClass.id)).toBeUndefined();
    expect(afterApproval.history.stockClassAt(laterClass.id)).toBeDefined();
    expect(success(replayWarrants(before, second)).outstanding).toHaveLength(1);
    expect(
      success(replayWarrants(afterApproval, third)).outstanding,
    ).toHaveLength(1);
    expect(replayWarrants(afterApproval, second)).toMatchObject({
      ok: false,
      code: "invalid_cutoff",
    });
  });
});

describe("quantity provenance", () => {
  const missing = omit(exactInitial, "quantity", "quantity_source");
  it("keeps missing quantities and target classes explicit", () => {
    const future = trigger("5");
    const unknown = {
      ...missing,
      exercise_triggers: [
        {
          ...future,
          conversion_right: {
            ...future.conversion_right,
            converts_to_future_round: true,
          },
        },
      ],
    };
    const [position] = success(run([unknown])).outstanding;
    expect(position.quantity).toEqual({ kind: "missing", source: undefined });
    expect(position.targetStockClassId).toBeUndefined();
    expect(position.issuance).toEqual(unknown);
    expect(
      run([unknown, stocked, exercise("initial", ["exercised"])]),
    ).toMatchObject({
      ok: false,
      code: "unsupported_warrant_trigger",
      sourceId: "exercise",
    });
  });

  it.each([
    "HUMAN_ESTIMATED",
    "MACHINE_ESTIMATED",
    "INSTRUMENT_MIN",
    "INSTRUMENT_MAX",
    "UNSPECIFIED",
  ])("keeps %s figures out of exact outstanding rights", (source) => {
    const amount =
      source === "INSTRUMENT_MAX" ? "5.5000000000" : "3.5000000000";
    const reported = {
      ...exactInitial,
      quantity: amount,
      quantity_source: source,
    };
    expect(success(run([reported])).outstanding[0].quantity).toEqual({
      kind: "reported",
      source,
      decimal: amount,
    });
    expect(run([reported, cancel("3")])).toMatchObject({
      ok: false,
      code: "unresolved_warrant_quantity",
    });
  });

  it("treats an omitted quantity source as unspecified", () => {
    expect(
      success(run([{ ...missing, quantity: "5" }])).outstanding[0].quantity,
    ).toEqual({ kind: "reported", source: "UNSPECIFIED", decimal: "5" });
  });

  it("matches exercise to the independent fixed mechanism when the issued quantity is missing or estimated", () => {
    for (const warrant of [
      missing,
      { ...exactInitial, quantity: "99", quantity_source: "HUMAN_ESTIMATED" },
    ]) {
      const records = [warrant, stocked, exercise("initial", ["exercised"])];
      const { outstanding, movements } = success(run(records));
      expect(outstanding).toEqual([]);
      expect(movements[0]).toMatchObject({
        shares: 5n,
        source: {
          quantity: expect.objectContaining({
            kind: warrant === missing ? "missing" : "reported",
          }),
        },
      });
      expect(
        run([warrant, { ...stocked, quantity: "99" }, records[2]]),
      ).toMatchObject({ ok: false, code: "warrant_result_mismatch" });
    }
  });

  it.each([
    ["INSTRUMENT_FIXED", "4"],
    ["INSTRUMENT_MIN", "6"],
    ["INSTRUMENT_MAX", "4"],
  ])("denies a fixed mechanism in conflict with %s", (source, amount) => {
    expect(
      run([{ ...exactInitial, quantity: amount, quantity_source: source }]),
    ).toMatchObject({ ok: false, code: "inconsistent_warrant_quantity" });
  });

  it.each(["0", "-1", "1.1"])(
    "denies invalid exact quantity %s",
    (quantity) => {
      expect(run([issue("initial", quantity)])).toMatchObject({
        ok: false,
        code: "invalid_warrant_quantity",
      });
    },
  );

  it("bounds exact parsing", () => {
    expect(run([issue("initial", "5".repeat(129))])).toMatchObject({
      ok: false,
      code: "numeric_limit",
    });
  });
});

describe("exercise timing and reference denials", () => {
  it("uses an inclusive expiration day", () => {
    const sameDay = resultWith(
      exactInitial,
      { ...stocked, date: expiry },
      exercise("initial", ["exercised"], expiry),
    );
    expect(success(run(sameDay, expiry)).movements[0]).toMatchObject({
      kind: "exercise",
      shares: 5n,
    });
    const tooLate = resultWith(
      exactInitial,
      { ...stocked, date: after },
      exercise("initial", ["exercised"], after),
    );
    expect(run(tooLate, after)).toMatchObject({
      ok: false,
      code: "expired_warrant",
    });
    expect(
      run([exactInitial, cancel("5", "initial", after)], after),
    ).toMatchObject({ ok: false, code: "expired_warrant" });
    expect(run([exactInitial, accept("initial", after)], after)).toMatchObject({
      ok: false,
      code: "expired_warrant",
    });
  });

  it("uses an inclusive elective range and recognizes expiration from a lone finite range", () => {
    const issuance = omit(exactInitial, "warrant_expiration_date");
    const ranged = {
      ...issuance,
      exercise_triggers: [
        {
          ...trigger("5", "ELECTIVE_IN_RANGE"),
          start_date: second,
          end_date: third,
        },
      ],
    };
    for (const date of [second, third]) {
      expect(
        success(
          run(
            resultWith(
              ranged,
              { ...stocked, date },
              exercise("initial", ["exercised"], date),
            ),
            date,
          ),
        ).movements,
      ).toHaveLength(1);
    }
    expect(
      run(
        [
          ranged,
          { ...stocked, date: first },
          exercise("initial", ["exercised"], first),
        ],
        first,
      ),
    ).toMatchObject({ ok: false, code: "warrant_trigger_date_mismatch" });
    expect(success(run([ranged], fourth)).expired[0].eligibleThrough).toBe(
      third,
    );
    const open = {
      ...ranged,
      exercise_triggers: [
        ...ranged.exercise_triggers,
        { ...trigger("5"), trigger_id: "at-will" },
      ],
    };
    expect(success(run([open], fourth)).outstanding).toHaveLength(1);
  });

  const automatic = {
    ...exactInitial,
    exercise_triggers: [
      { ...trigger("5", "AUTOMATIC_ON_DATE"), trigger_date: third },
    ],
  };

  it("includes recorded automatic settlement on the cutoff and expiration day", () => {
    const records = resultWith({
      ...automatic,
      warrant_expiration_date: third,
    });
    const before = success(replayStock([...base, ...records], second));
    expect(before.positions).toEqual([]);
    expect(success(replayWarrants(before, second)).outstanding).toHaveLength(1);

    const closing = success(replayStock([...base, ...records], third));
    expect(closing.positions).toMatchObject([
      { securityId: "exercised", quantity: 5n },
    ]);
    const result = success(replayWarrants(closing, third));
    expect(result.outstanding).toEqual([]);
    expect(result.movements).toMatchObject([
      {
        kind: "exercise",
        shares: 5n,
        stockResults: [{ issuanceId: "issue-exercised", shares: 5n }],
      },
    ]);
  });

  it.each([
    [second, "warrant_trigger_date_mismatch"],
    [fourth, "unresolved_automatic_warrant_settlement"],
  ])("denies automatic exercise on the wrong date %s", (date, code) => {
    expect(
      run(
        resultWith(
          automatic,
          { ...stocked, date },
          exercise("initial", ["exercised"], date),
        ),
        date,
      ),
    ).toMatchObject({ ok: false, code, sourceId: "exercise" });
  });

  it("rejects missing automatic settlement on the cutoff and after expiration without creating stock", () => {
    for (const date of [third, after]) {
      const stock = success(replayStock([...base, automatic], date));
      expect(stock.positions).toEqual([]);
      expect(replayWarrants(stock, date)).toMatchObject({
        ok: false,
        code: "unresolved_automatic_warrant_settlement",
        sourceId: "issue-initial",
      });
    }
  });

  it("rejects a later transfer or cancellation after a missed automatic trigger", () => {
    const assignment = { ...transfer("5", ["assignee"]), date: fourth };
    const assignee = {
      ...issue("assignee", "5", fourth, "b"),
      exercise_triggers: automatic.exercise_triggers,
    };
    expect(run([automatic, assignment, assignee], fourth)).toMatchObject({
      ok: false,
      code: "unresolved_automatic_warrant_settlement",
      sourceId: "transfer",
    });
    expect(
      run([automatic, cancel("5", "initial", fourth)], fourth),
    ).toMatchObject({
      ok: false,
      code: "unresolved_automatic_warrant_settlement",
      sourceId: "cancel",
    });
  });

  it("carries the automatic obligation to a same-day transfer recipient", () => {
    const records = [
      automatic,
      { ...transfer("5", ["assignee"]), date: third },
      {
        ...issue("assignee", "5", third, "b"),
        exercise_triggers: automatic.exercise_triggers,
      },
    ];
    expect(run(records)).toMatchObject({
      ok: false,
      code: "unresolved_automatic_warrant_settlement",
      sourceId: "issue-assignee",
    });
    const settled = success(
      run([
        ...records,
        stockIssue("exercised", "5", third, "b"),
        exercise("assignee", ["exercised"]),
      ]),
    );
    expect(settled.outstanding).toEqual([]);
    expect(settled.movements.map(({ kind }) => kind)).toEqual([
      "transfer",
      "exercise",
    ]);
  });

  it("uses the first automatic date while the warrant remains active", () => {
    const warrant = {
      ...automatic,
      exercise_triggers: [
        {
          ...trigger("5", "AUTOMATIC_ON_DATE"),
          trigger_id: "later",
          trigger_date: fourth,
        },
        ...automatic.exercise_triggers,
      ],
    };
    expect(run([warrant], third)).toMatchObject({
      ok: false,
      code: "unresolved_automatic_warrant_settlement",
      sourceId: "issue-initial",
    });
    const cancelled = success(
      run([warrant, cancel("5", "initial", third)], after),
    );
    expect(cancelled.outstanding).toEqual([]);
    expect(cancelled.movements).toMatchObject([{ kind: "cancellation" }]);
  });

  it.each([
    {
      ...trigger("5", "ELECTIVE_IN_RANGE"),
      start_date: fourth,
      end_date: expiry,
    },
    {
      ...trigger("5", "ELECTIVE_IN_RANGE"),
      start_date: "2024-02-28",
      end_date: "2024-02-29",
    },
    { ...trigger("5", "AUTOMATIC_ON_DATE"), trigger_date: "2024-02-29" },
    { ...trigger("5", "AUTOMATIC_ON_DATE"), trigger_date: fourth },
  ])("rejects $type triggers outside the warrant's lifetime", (entry) => {
    expect(
      run([
        {
          ...exactInitial,
          warrant_expiration_date: third,
          exercise_triggers: [entry],
        },
      ]),
    ).toMatchObject({
      ok: false,
      code: "invalid_warrant_dates",
      sourceId: "issue-initial",
    });
  });

  it("rejects reversed dates and does not parse unstructured conditions", () => {
    expect(
      run([{ ...exactInitial, warrant_expiration_date: "2024-02-29" }]),
    ).toMatchObject({ ok: false, code: "invalid_warrant_dates" });
    const reversed = {
      ...exactInitial,
      exercise_triggers: [
        {
          ...trigger("5", "ELECTIVE_IN_RANGE"),
          start_date: fourth,
          end_date: third,
        },
      ],
    };
    expect(run([reversed])).toMatchObject({
      ok: false,
      code: "invalid_warrant_dates",
    });
    for (const type of [
      "ELECTIVE_ON_CONDITION",
      "AUTOMATIC_ON_CONDITION",
      "UNSPECIFIED",
    ]) {
      const entry = {
        ...trigger("5", type),
        ...(type === "UNSPECIFIED"
          ? {}
          : { trigger_condition: "Fictional milestone" }),
      };
      const warrant = { ...exactInitial, exercise_triggers: [entry] };
      expect(run(resultWith(warrant))).toMatchObject({
        ok: false,
        code: "unsupported_warrant_trigger",
      });
    }
  });

  it("checks the selected trigger when others target a different class", () => {
    const warrant = {
      ...exactInitial,
      exercise_triggers: [
        trigger("5"),
        {
          ...trigger("5", "ELECTIVE_AT_WILL", "preferred"),
          trigger_id: "seed",
        },
      ],
    };
    expect(
      success(run([warrant])).outstanding[0].targetStockClassId,
    ).toBeUndefined();
    expect(success(run(resultWith(warrant))).movements[0]).toMatchObject({
      stockClassId: "common",
    });
    expect(
      run(
        resultWith(warrant, stocked, {
          ...exercise("initial", ["exercised"]),
          trigger_id: "seed",
        }),
      ),
    ).toMatchObject({ ok: false, code: "inconsistent_edge" });
  });

  it("resolves the outstanding class after an alternative election ends", () => {
    const preferredElection = {
      ...trigger("5", "ELECTIVE_IN_RANGE", "preferred"),
      trigger_id: "seed",
      start_date: second,
      end_date: second,
    };
    const warrant = {
      ...exactInitial,
      exercise_triggers: [trigger("5"), preferredElection],
    };
    for (const date of [first, second]) {
      expect(success(run([warrant], date)).outstanding).toMatchObject([
        {
          quantity: { kind: "exact", shares: 5n },
          targetStockClassId: undefined,
        },
      ]);
    }
    expect(success(run([warrant], third)).outstanding).toMatchObject([
      {
        quantity: { kind: "exact", shares: 5n },
        targetStockClassId: "common",
        issuance: warrant,
        originalIssuance: warrant,
      },
    ]);
    expect(success(run(resultWith(warrant), third)).movements).toMatchObject([
      { kind: "exercise", stockClassId: "common", shares: 5n },
    ]);
    expect(
      run(
        resultWith(
          warrant,
          { ...stocked, stock_class_id: "preferred" },
          { ...exercise("initial", ["exercised"]), trigger_id: "seed" },
        ),
        third,
      ),
    ).toMatchObject({ ok: false, code: "warrant_trigger_date_mismatch" });
  });

  it.each([
    [
      "missing_reference",
      [{ ...exercise("initial", ["exercised"]), trigger_id: "wrong" }, stocked],
    ],
    [
      "inconsistent_edge",
      [exercise("initial", ["exercised"]), { ...stocked, stakeholder_id: "b" }],
    ],
    [
      "invalid_date_order",
      [exercise("initial", ["exercised"]), { ...stocked, date: second }],
    ],
  ] as const)("leaves %s reference checks to T15", (code, records) => {
    expect(run([exactInitial, ...records])).toMatchObject({ ok: false, code });
  });

  it("rejects duplicate results, double exercise and acceptance on a later date", () => {
    const movement = exercise("initial", ["exercised"]);
    expect(
      run([
        exactInitial,
        stocked,
        { ...movement, resulting_security_ids: ["exercised", "exercised"] },
      ]),
    ).toMatchObject({ ok: false, code: "duplicate_edge" });
    expect(
      run([...resultWith(), { ...movement, id: "other-exercise" }]),
    ).toMatchObject({ ok: false, code: "inconsistent_edge" });
    expect(
      run([
        ...resultWith(),
        {
          ...movement,
          id: "other-exercise",
          resulting_security_ids: ["other-result"],
        },
        stockIssue("other-result", "5"),
      ]),
    ).toMatchObject({
      ok: false,
      code: "inactive_warrant",
      sourceId: "other-exercise",
    });
    expect(
      run([...resultWith(), accept("initial", fourth)], fourth),
    ).toMatchObject({ ok: false, code: "inactive_warrant" });
    expect(
      run(resultWith(exactInitial, { ...stocked, quantity: "4" })),
    ).toMatchObject({ ok: false, code: "warrant_result_mismatch" });
    expect(
      run(resultWith(exactInitial, { ...stocked, quantity: "4.5" })),
    ).toMatchObject({ ok: false, code: "invalid_stock_quantity" });
  });
});

describe("remaining exercise window", () => {
  const days = [first, second, third, fourth, expiry, after];
  const boundaryDays = [second, third, fourth];
  const ranges = boundaryDays.flatMap((start, index) =>
    boundaryDays
      .slice(index)
      .map((end) => ({ start, end, type: "ELECTIVE_IN_RANGE" })),
  );
  const dates = boundaryDays.map((date) => ({
    start: date,
    end: date,
    type: "AUTOMATIC_ON_DATE",
  }));
  const scenarios = ["automatic", "expiration"].flatMap((limit) =>
    (limit === "automatic" ? [...ranges, ...dates] : ranges).flatMap((entry) =>
      ["preferred", undefined].map((target) => ({ ...entry, limit, target })),
    ),
  );

  it.each(scenarios)(
    "matches enumerated exercise days for $type from $start to $end targeting $target with an $limit limit",
    ({ limit, start, end, type, target }) => {
      const withAutomatic = limit === "automatic";
      const automatic = type === "AUTOMATIC_ON_DATE";
      const primary = withAutomatic
        ? { ...trigger("5", "AUTOMATIC_ON_DATE"), trigger_date: third }
        : trigger("5");
      const expiration = withAutomatic ? expiry : third;
      const right = trigger("5", type, target);
      const alternative = {
        ...right,
        trigger_id: "alternative",
        conversion_right:
          target === undefined
            ? { ...right.conversion_right, converts_to_future_round: true }
            : right.conversion_right,
        ...(automatic
          ? { trigger_date: start }
          : { start_date: start, end_date: end }),
      };
      const automaticDays = withAutomatic ? [third] : [];
      if (automatic) automaticDays.push(start);
      const alternativeDays = days.slice(
        days.indexOf(start),
        days.indexOf(end) + 1,
      );
      const permitted = new Map<string, Set<string | undefined>>();
      for (const day of days) {
        const targets = new Set<string | undefined>();
        if (!withAutomatic || day === third) targets.add("common");
        if (alternativeDays.includes(day)) targets.add(target);
        permitted.set(day, targets);
        if (automaticDays.includes(day) || day === expiration) break;
      }
      const lastDay = [...permitted.keys()].at(-1)!;
      const invalidTerms = !withAutomatic && start === fourth;

      for (const exercise_triggers of [
        [primary, alternative],
        [alternative, primary],
      ]) {
        const warrant = {
          ...exactInitial,
          warrant_expiration_date: expiration,
          exercise_triggers,
        };
        for (const [index, cutoff] of days.entries()) {
          const result = run([warrant], cutoff);
          if (invalidTerms) {
            expect(result, cutoff).toMatchObject({
              ok: false,
              code: "invalid_warrant_dates",
            });
          } else if (
            withAutomatic &&
            (cutoff === lastDay || !permitted.has(cutoff))
          ) {
            expect(result, cutoff).toMatchObject({
              ok: false,
              code: "unresolved_automatic_warrant_settlement",
            });
          } else if (!permitted.has(cutoff)) {
            expect(success(result).expired, cutoff).toHaveLength(1);
          } else {
            const possible = new Set(
              days
                .slice(index)
                .flatMap((day) => [...(permitted.get(day) ?? [])]),
            );
            expect(success(result).outstanding, cutoff).toMatchObject([
              {
                issuance: warrant,
                originalIssuance: warrant,
                quantity: { kind: "exact", shares: 5n },
                targetStockClassId:
                  possible.size === 1 ? [...possible][0] : undefined,
              },
            ]);
          }
        }

        if (target === undefined || invalidTerms) continue;
        for (const day of boundaryDays) {
          const outcome = run(
            resultWith(
              warrant,
              stockIssue("exercised", "5", day, "a", target),
              {
                ...exercise("initial", ["exercised"], day),
                trigger_id: "alternative",
              },
            ),
            day,
          );
          if (permitted.get(day)?.has(target)) {
            expect(success(outcome).movements, day).toMatchObject([
              { kind: "exercise", stockClassId: target, shares: 5n },
            ]);
          } else {
            expect(outcome, day).toMatchObject({
              ok: false,
              code: permitted.has(day)
                ? "warrant_trigger_date_mismatch"
                : withAutomatic
                  ? "unresolved_automatic_warrant_settlement"
                  : "expired_warrant",
            });
          }
        }
      }
    },
  );

  it.each([
    "ELECTIVE_AT_WILL",
    "ELECTIVE_ON_CONDITION",
    "AUTOMATIC_ON_CONDITION",
    "UNSPECIFIED",
  ])("retains an eligible undated %s alternative", (type) => {
    const choice = trigger("5", type);
    const warrant = {
      ...exactInitial,
      exercise_triggers: [
        { ...trigger("5", "AUTOMATIC_ON_DATE"), trigger_date: third },
        {
          ...choice,
          trigger_id: "unknown",
          ...(type.endsWith("_ON_CONDITION")
            ? { trigger_condition: "Fictional milestone" }
            : {}),
          conversion_right: {
            ...choice.conversion_right,
            converts_to_future_round: true,
          },
        },
      ],
    };
    expect(success(run([warrant], second)).outstanding).toMatchObject([
      { issuance: warrant, targetStockClassId: undefined },
    ]);
  });

  it("uses the same window for split successors carrying differently ordered terms", () => {
    const terms = (quantity: string) => [
      {
        ...trigger(quantity, "ELECTIVE_IN_RANGE", "preferred"),
        trigger_id: "elapsed",
        start_date: first,
        end_date: first,
      },
      { ...trigger(quantity, "AUTOMATIC_ON_DATE"), trigger_date: fourth },
      {
        ...trigger(quantity, "AUTOMATIC_ON_DATE", "preferred"),
        trigger_id: "later",
        trigger_date: expiry,
      },
    ];
    const warrant = { ...exactInitial, exercise_triggers: terms("5") };
    const balance = {
      ...issue("balance", "3", second),
      exercise_triggers: terms("3").reverse(),
    };
    const assignee = {
      ...issue("assignee", "2", second, "b"),
      exercise_triggers: terms("2").reverse(),
    };
    const records = [
      warrant,
      transfer("2", ["assignee"], "balance"),
      balance,
      assignee,
    ];
    expect(success(run(records, first)).outstanding).toMatchObject([
      { issuance: warrant, targetStockClassId: undefined },
    ]);
    for (const cutoff of [second, third]) {
      expect(
        success(run([...records].reverse(), cutoff)).outstanding,
      ).toMatchObject([
        {
          issuance: assignee,
          originalIssuance: warrant,
          holderId: "b",
          targetStockClassId: "common",
          quantity: { kind: "exact", shares: 2n },
        },
        {
          issuance: balance,
          originalIssuance: warrant,
          holderId: "a",
          targetStockClassId: "common",
          quantity: { kind: "exact", shares: 3n },
        },
      ]);
    }
    expect(run(records, fourth)).toMatchObject({
      ok: false,
      code: "unresolved_automatic_warrant_settlement",
      sourceId: "issue-assignee",
    });
    const settled = success(
      run(
        [
          ...records,
          stockIssue("to-b", "2", fourth, "b"),
          stockIssue("to-a", "3", fourth),
          exercise("assignee", ["to-b"], fourth),
          { ...exercise("balance", ["to-a"], fourth), id: "exercise-balance" },
        ],
        expiry,
      ),
    );
    expect(settled.outstanding).toEqual([]);
    expect(settled.movements.slice(1)).toMatchObject([
      { kind: "exercise", stockClassId: "common", shares: 2n },
      { kind: "exercise", stockClassId: "common", shares: 3n },
    ]);
  });
});

describe("changes to warrant terms", () => {
  it("replays a full cancellation and denies reuse", () => {
    expect(success(run([exactInitial, cancel("5")])).outstanding).toEqual([]);
    expect(
      run([exactInitial, cancel("5"), ...resultWith().slice(1)]),
    ).toMatchObject({ ok: false, code: "inactive_warrant" });
  });

  it("denies overspend, missing or extra balances, and wrong recipient totals", () => {
    expect(run([exactInitial, cancel("6")])).toMatchObject({
      ok: false,
      code: "warrant_balance_mismatch",
    });
    expect(run([exactInitial, cancel("4")])).toMatchObject({
      ok: false,
      code: "warrant_balance_mismatch",
    });
    expect(
      run([
        exactInitial,
        cancel("4", "initial", second, "remainder"),
        issue("remainder", "2", second),
      ]),
    ).toMatchObject({ ok: false, code: "warrant_balance_mismatch" });
    expect(
      run([
        exactInitial,
        cancel("5", "initial", second, "remainder"),
        issue("remainder", "1", second),
      ]),
    ).toMatchObject({ ok: false, code: "warrant_balance_mismatch" });
    expect(
      run([
        initial,
        sold,
        toB,
        { ...toC, quantity: "5", exercise_triggers: [trigger("5")] },
        remainder,
      ]),
    ).toMatchObject({ ok: false, code: "warrant_result_mismatch" });
  });

  it.each([
    { exercise_price: { ...price, amount: "0.25" } },
    { warrant_expiration_date: fourth },
    { exercise_triggers: [trigger("5", "ELECTIVE_AT_WILL", "preferred")] },
    {
      exercise_triggers: [
        {
          ...trigger("5", "ELECTIVE_IN_RANGE"),
          start_date: first,
          end_date: expiry,
        },
      ],
    },
    { exercise_triggers: [{ ...trigger("5"), trigger_id: "new-right" }] },
  ])("rejects changes to successor warrant rights %#", (change) => {
    const reassigned = { ...issue("assignee", "5", second, "b"), ...change };
    expect(
      run([exactInitial, transfer("5", ["assignee"]), reassigned]),
    ).toMatchObject({ ok: false, code: "warrant_terms_mismatch" });
  });

  it("allows equivalent price decimals and trigger IDs carried in another order", () => {
    const other = { ...trigger("5"), trigger_id: "another" };
    const warrant = {
      ...exactInitial,
      exercise_triggers: [trigger("5"), other],
    };
    const assignee = {
      ...issue("assignee", "5", second, "b"),
      exercise_price: { ...price, amount: "1.2500" },
      exercise_triggers: [other, trigger("5")],
    };
    const records = [warrant, transfer("5", ["assignee"]), assignee];
    const [position] = success(run(records)).outstanding;
    expect(position).toMatchObject({
      issuance: assignee,
      originalIssuance: warrant,
    });
    expect(
      run([
        warrant,
        records[1],
        { ...assignee, quantity_source: "HUMAN_ESTIMATED" },
      ]),
    ).toMatchObject({ ok: false, code: "unresolved_warrant_quantity" });
  });

  it("preserves an elapsed elective window when another trigger allows a transfer", () => {
    const exercise_triggers = [
      trigger("5"),
      {
        ...trigger("5", "ELECTIVE_IN_RANGE"),
        trigger_id: "initial-day",
        start_date: first,
        end_date: first,
      },
    ];
    const warrant = { ...exactInitial, exercise_triggers };
    const assignee = {
      ...issue("assignee", "5", second, "b"),
      exercise_triggers,
    };
    const result = success(
      run([warrant, transfer("5", ["assignee"]), assignee]),
    );
    expect(result.outstanding).toMatchObject([{ issuance: assignee }]);
  });

  it("preserves unvested and nonfixed rights and rejects operations that cannot reconcile them", () => {
    const active = {
      ...exactInitial,
      vestings: [{ date: fourth, amount: "5" }],
    };
    expect(success(run([active])).outstanding[0].issuance).toEqual(active);
    expect(run(resultWith(active))).toMatchObject({
      ok: false,
      code: "unsupported_warrant_vesting",
    });
    expect(
      run([
        active,
        transfer("5", ["assignee"]),
        issue("assignee", "5", second, "b"),
      ]),
    ).toMatchObject({ ok: false, code: "unsupported_warrant_vesting" });
    const fixed = trigger("5");
    const terms = [
      {
        ...fixed,
        conversion_right: {
          ...fixed.conversion_right,
          conversion_mechanism: {
            type: "CUSTOM_CONVERSION",
            custom_conversion_description: "Fictional formula",
          },
        },
      },
    ];
    const variable = { ...exactInitial, exercise_triggers: terms };
    expect(
      run([variable, stocked, exercise("initial", ["exercised"])]),
    ).toMatchObject({ ok: false, code: "unsupported_warrant_trigger" });
    expect(
      run([
        variable,
        cancel("2", "initial", second, "remainder"),
        { ...issue("remainder", "3", second), exercise_triggers: terms },
      ]),
    ).toMatchObject({ ok: false, code: "unsupported_warrant_division" });
    expect(
      success(
        run([
          variable,
          transfer("5", ["assignee"]),
          { ...issue("assignee", "5", second, "b"), exercise_triggers: terms },
        ]),
      ).outstanding,
    ).toHaveLength(1);
  });
});
