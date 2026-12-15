import {
  decodeOcfJsonBytes,
  type PostingPreviewSnapshot,
} from "@opencharter/equity/server";
import {
  validateOcfObject,
  type OcfJsonObject,
} from "@opencharter/equity/validation";
import { expect, it, vi } from "vitest";
import { prepareNativeLifecycle, type NativeLifecycleDraft } from "./index";

vi.mock("server-only", () => ({}));

const uuid = (number: number) =>
  "00000000-0000-4000-8000-" + number.toString(16).padStart(12, "0");
const companyId = uuid(1);
const first = "2024-02-29";
const second = "2024-03-01";
const dates = { as_of: second, generated_at: "2024-03-01T12:00:00Z" };
const price = { amount: "0.1250000000", currency: "USD" };

const base = [
  {
    id: "issuer",
    object_type: "ISSUER",
    legal_name: "Fictional Issuer",
    formation_date: "2024-01-01",
    country_of_formation: "US",
  },
  {
    id: "common",
    object_type: "STOCK_CLASS",
    name: "Fictional Common",
    class_type: "COMMON",
    default_id_prefix: "C-",
    initial_shares_authorized: "UNLIMITED",
    votes_per_share: "1",
    seniority: "1",
  },
  {
    id: "plan",
    object_type: "STOCK_PLAN",
    plan_name: "Fictional plan",
    stock_class_ids: ["common"],
    initial_shares_reserved: "100",
  },
  ...["holder-a", "holder-b"].map((id) => ({
    id,
    object_type: "STAKEHOLDER",
    name: { legal_name: "Fictional " + id },
    stakeholder_type: "INSTITUTION",
  })),
];

function identity(
  security_id: string,
  date: string,
  stakeholder_id = "holder-a",
) {
  return {
    id: "issue-" + security_id,
    security_id,
    custom_id: security_id,
    date,
    stakeholder_id,
    security_law_exemptions: [],
  };
}

function stock(
  id: string,
  quantity: string,
  date = first,
  holder = "holder-a",
) {
  return {
    ...identity(id, date, holder),
    object_type: "TX_STOCK_ISSUANCE",
    stock_class_id: "common",
    stock_legend_ids: [],
    share_price: price,
    quantity,
  };
}

const option = {
  ...identity("option", first),
  object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
  stock_plan_id: "plan",
  stock_class_id: "common",
  compensation_type: "OPTION",
  option_grant_type: "NSO",
  exercise_price: price,
  early_exercisable: false,
  quantity: "20",
  expiration_date: null,
  termination_exercise_windows: [],
};

const note = {
  ...identity("note", first),
  object_type: "TX_CONVERTIBLE_ISSUANCE",
  convertible_type: "NOTE",
  seniority: 1,
  investment_amount: { amount: "1234567890123456.7890", currency: "USD" },
  conversion_triggers: [
    {
      trigger_id: "closing",
      type: "ELECTIVE_AT_WILL",
      conversion_right: {
        type: "CONVERTIBLE_CONVERSION_RIGHT",
        converts_to_stock_class_id: "common",
        conversion_mechanism: {
          type: "CUSTOM_CONVERSION",
          custom_conversion_description: "Recorded closing terms.",
        },
      },
    },
  ],
};

const terms = {
  id: "vesting-terms",
  object_type: "VESTING_TERMS",
  name: "Fictional schedule",
  description: "All shares vest on the recorded start.",
  allocation_type: "CUMULATIVE_ROUND_DOWN",
  vesting_conditions: [
    {
      id: "start",
      trigger: { type: "VESTING_START_DATE" },
      next_condition_ids: [],
      portion: { numerator: "1", denominator: "1" },
    },
  ],
};

function snapshot(
  ...records: (OcfJsonObject & { id: string; object_type: string })[]
): PostingPreviewSnapshot {
  const objects = [...base, ...records].map((payload, index) => ({
    company_id: companyId,
    id: uuid(index + 100),
    ledger_revision: "1",
    position: index + 1,
    source: "native" as const,
    ocf_id: payload.id,
    object_type: payload.object_type,
    payload,
  }));
  return {
    companyId,
    revision: "1",
    objects,
    postedEvidence: objects.flatMap((row) =>
      row.object_type.startsWith("TX_")
        ? [
            {
              transaction_id: row.ocf_id,
              transaction_row_id: row.id,
              instrument: null,
              consent: null,
            },
          ]
        : [],
    ),
  };
}

type Event = NativeLifecycleDraft["events"][number];
const evidence: NativeLifecycleDraft["evidence"] = [
  {
    transaction_id: "transfer",
    kind: "instrument",
    document_id: uuid(10),
    document_version_id: uuid(11),
  },
];

function prepare(
  ledger: PostingPreviewSnapshot,
  events: Event[],
  overrides: Partial<NativeLifecycleDraft> = {},
) {
  const draft = {
    companyId,
    revision: "1",
    events,
    evidence: [],
    ...overrides,
  };
  return prepareNativeLifecycle(ledger, dates, encode(draft));
}

function encode(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value));
}

function accepted(result: ReturnType<typeof prepare>) {
  if (!result.ok) {
    if (result.code === "replay_failed") throw new Error(result.failure.code);
    throw new Error(result.code);
  }
  const decoded = decodeOcfJsonBytes(result.bytes);
  expect(decoded.ok).toBe(true);
  if (!decoded.ok || !Array.isArray(decoded.value))
    throw new Error("Invalid source");
  for (const object of decoded.value)
    expect(validateOcfObject(object).ok).toBe(true);
  expect(decoded.value).toEqual(
    result.preview.objects.slice(-decoded.value.length),
  );
  return { ...result, objects: decoded.value };
}

const transfer = {
  id: "transfer",
  object_type: "TX_STOCK_TRANSFER",
  date: second,
  security_id: "source",
  quantity: "9007199254740993.00",
  results: [stock("recipient", "9007199254740993.000", second, "holder-b")],
  balance: stock("balance", "7.00", second),
} satisfies Event;
const source = stock("source", "9007199254741000");

it("builds an exact stock transfer and balance with separate evidence findings", () => {
  const result = accepted(prepare(snapshot(source), [transfer], { evidence }));
  expect(result.evidence).toEqual(evidence);
  expect(result.objects).toEqual([
    {
      id: "transfer",
      object_type: "TX_STOCK_TRANSFER",
      date: second,
      security_id: "source",
      quantity: "9007199254740993.00",
      resulting_security_ids: ["recipient"],
      balance_security_id: "balance",
    },
    transfer.results[0],
    transfer.balance,
  ]);
  expect(result.preview.effects.securities).toMatchObject([
    {
      id: "balance",
      before: null,
      after: { shares: "7", holderId: "holder-a" },
    },
    {
      id: "recipient",
      before: null,
      after: { shares: "9007199254740993", holderId: "holder-b" },
    },
    { id: "source", before: { shares: "9007199254741000" }, after: null },
  ]);
  const codes = (id: string) =>
    result.preview.checks.findings
      .filter(({ subjectId }) => subjectId === id)
      .map(({ code }) => code);
  expect(codes("transfer")).toEqual([
    "corporate_consent_missing",
    "posting_approval_missing",
  ]);
  expect(codes("issue-recipient")).toEqual([
    "corporate_consent_missing",
    "instrument_evidence_missing",
    "posting_approval_missing",
  ]);
});

it("replays an option exercise through the surviving award and stock issuance", () => {
  const event = {
    id: "exercise",
    object_type: "TX_EQUITY_COMPENSATION_EXERCISE",
    date: second,
    security_id: "option",
    quantity: "3.0",
    consideration_text: "Recorded exercise consideration.",
    results: [stock("exercised", "3.000", second)],
  } satisfies Event;
  const result = accepted(prepare(snapshot(option), [event]));
  expect(result.preview.effects.securities).toMatchObject([
    { id: "exercised", before: null, after: { kind: "stock", shares: "3" } },
    {
      id: "option",
      before: { shares: "20" },
      after: { shares: "17", exercisableShares: "17" },
    },
  ]);
  expect(result.preview.effects.plans).toEqual([]);
});

it("rejects either order of a same-day exercise and retirement of one award", () => {
  const exercise = {
    id: "exercise",
    object_type: "TX_EQUITY_COMPENSATION_EXERCISE",
    date: second,
    security_id: "option",
    quantity: "3",
    results: [stock("exercised", "3", second)],
  } satisfies Event;
  const cancel = {
    id: "cancel",
    object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
    date: second,
    security_id: "option",
    quantity: "17",
    reason_text: "Recorded cancellation of the remaining options.",
  } satisfies Event;

  for (const events of [
    [cancel, exercise],
    [exercise, cancel],
  ]) {
    expect(prepare(snapshot(option), events)).toEqual({
      ok: false,
      code: "event_order",
    });
  }

  const { results, ...exerciseFields } = exercise;
  const exerciseRecord = {
    ...exerciseFields,
    resulting_security_ids: [results[0]!.security_id],
  };
  expect(
    prepare(snapshot(option, exerciseRecord, ...results), [cancel]),
  ).toEqual({ ok: false, code: "event_order" });

  const earlierExercise = {
    ...exercise,
    date: first,
    results: [stock("exercised", "3", first)],
  };
  const result = accepted(prepare(snapshot(option), [earlierExercise, cancel]));
  expect(result.preview.transactionIds).toEqual([
    "exercise",
    "issue-exercised",
    "cancel",
  ]);
});

it("replays a partial cancellation without an implicit return to the pool", () => {
  const event = {
    id: "cancel",
    object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
    date: second,
    security_id: "option",
    quantity: "5",
    reason_text: "Recorded cancellation.",
    balance: {
      ...option,
      ...identity("option-balance", second),
      quantity: "15.0",
    },
  } satisfies Event;
  const result = accepted(prepare(snapshot(option), [event]));
  expect(result.preview.effects.securities).toMatchObject([
    { id: "option", before: { shares: "20" }, after: null },
    { id: "option-balance", before: null, after: { shares: "15" } },
  ]);
  expect(result.preview.effects.plans).toEqual([]);
});

it("replays a stock repurchase with its exact per-share price and remaining certificate", () => {
  const repurchase = {
    id: "repurchase",
    object_type: "TX_STOCK_REPURCHASE",
    date: second,
    security_id: "source",
    quantity: "3.0",
    price,
    balance: stock("balance", "7.00", second),
  } satisfies Event;
  const ledger = snapshot(stock("source", "10"));
  const result = accepted(prepare(ledger, [repurchase]));
  expect(result.objects[0]).toMatchObject({
    price,
    balance_security_id: "balance",
  });
  expect(result.preview.effects.securities).toMatchObject([
    { id: "balance", after: { shares: "7" } },
    { id: "source", before: { shares: "10" }, after: null },
  ]);
});

it("retires convertible principal and records the explicit closing stock", () => {
  const event = {
    id: "convert-note",
    object_type: "TX_CONVERTIBLE_CONVERSION",
    date: second,
    security_id: "note",
    trigger_id: "closing",
    reason_text: "Recorded closing.",
    results: [stock("converted", "12.000", second)],
  } satisfies Event;
  const result = accepted(prepare(snapshot(note), [event]));
  expect(result.preview.effects.securities).toMatchObject([
    { id: "converted", after: { shares: "12" } },
    {
      id: "note",
      before: { principal: "1234567890123456789/1000", currency: "USD" },
      after: null,
    },
  ]);
});

it("reconciles the selected fixed conversion amount through T69 preparation", () => {
  const fixedNote = {
    ...note,
    conversion_triggers: [
      ...note.conversion_triggers,
      {
        trigger_id: "fixed",
        type: "ELECTIVE_AT_WILL",
        conversion_right: {
          type: "CONVERTIBLE_CONVERSION_RIGHT",
          converts_to_stock_class_id: "common",
          conversion_mechanism: {
            type: "FIXED_AMOUNT_CONVERSION",
            converts_to_quantity: "+05.0000000000",
          },
        },
      },
    ],
  };
  const event = {
    id: "convert-fixed-note",
    object_type: "TX_CONVERTIBLE_CONVERSION",
    date: second,
    security_id: "note",
    trigger_id: "fixed",
    reason_text: "Recorded closing.",
    results: [stock("converted", "5.000", second)],
  } satisfies Event;
  const ledger = snapshot(fixedNote);
  const single = accepted(prepare(ledger, [event]));
  expect(single.preview.effects.securities).toMatchObject([
    { id: "converted", after: { shares: "5" } },
    {
      id: "note",
      before: { principal: "1234567890123456789/1000", currency: "USD" },
      after: null,
    },
  ]);
  expect(single.objects[1]).toMatchObject({ quantity: "5.000" });

  const split = accepted(
    prepare(ledger, [
      {
        ...event,
        results: [
          stock("converted-a", "2.000", second),
          stock("converted-b", "3.000", second),
        ],
      },
    ]),
  );
  expect(split.preview.effects.securities).toMatchObject([
    { id: "converted-a", after: { shares: "2" } },
    { id: "converted-b", after: { shares: "3" } },
    { id: "note", after: null },
  ]);

  expect(
    prepare(ledger, [{ ...event, results: [stock("converted", "6", second)] }]),
  ).toMatchObject({
    ok: false,
    code: "replay_failed",
    failure: {
      code: "invalid_conversion_quantity",
      sourceId: event.id,
    },
  });
});

it("checks inclusive elective convertible trigger boundaries and the selected automatic date", () => {
  const start = "2024-02-27";
  const end = "2024-02-28";
  const conversionRight = note.conversion_triggers[0]!.conversion_right;
  const triggers: OcfJsonObject[] = [
    ...note.conversion_triggers,
    {
      trigger_id: "window",
      type: "ELECTIVE_IN_RANGE",
      start_date: start,
      end_date: end,
      conversion_right: conversionRight,
    },
    {
      trigger_id: "automatic",
      type: "AUTOMATIC_ON_DATE",
      trigger_date: end,
      conversion_right: conversionRight,
    },
  ];
  const rangedNote = {
    ...note,
    date: "2024-02-26",
    conversion_triggers: triggers,
  };
  const ledger = snapshot(rangedNote);
  const conversion = (date: string, trigger_id: string): Event => ({
    id: "convert-note",
    object_type: "TX_CONVERTIBLE_CONVERSION",
    date,
    security_id: "note",
    trigger_id,
    reason_text: "Recorded closing.",
    results: [stock("converted", "12", date)],
  });

  for (const event of [
    conversion(start, "window"),
    conversion(end, "window"),
    conversion(end, "automatic"),
  ]) {
    const result = accepted(prepare(ledger, [event]));
    expect(result.preview.effects.securities).toMatchObject([
      { id: "converted", after: { shares: "12" } },
      { id: "note", after: null },
    ]);
  }

  for (const event of [
    conversion(rangedNote.date, "window"),
    conversion(first, "window"),
    conversion(start, "automatic"),
    conversion(first, "automatic"),
  ]) {
    expect(prepare(ledger, [event])).toEqual({
      ok: false,
      code: "conversion_trigger_date_mismatch",
      sourceId: event.id,
    });
  }
});

it("starts v1 vesting on the chosen condition and accelerates only the recorded shares", () => {
  const rsa = {
    ...stock("scheduled", "10"),
    vesting_terms_id: terms.id,
    issuance_type: "RSA",
  };
  const event = {
    id: "start-vesting",
    object_type: "TX_VESTING_START",
    date: second,
    security_id: "scheduled",
    vesting_condition_id: "start",
  } satisfies Event;
  const start = accepted(prepare(snapshot(terms, rsa), [event]));
  expect(start.preview.effects.securities).toMatchObject([
    {
      id: "scheduled",
      before: { vesting: { vestedShares: "0", unvestedShares: "10" } },
      after: { vesting: { vestedShares: "10", unvestedShares: "0" } },
    },
  ]);

  const restricted = {
    ...stock("restricted", "10"),
    issuance_type: "RSA",
    vestings: [{ date: "2025-02-28", amount: "10" }],
  };
  const acceleration = {
    id: "accelerate",
    object_type: "TX_VESTING_ACCELERATION",
    date: second,
    security_id: "restricted",
    quantity: "4.00",
    reason_text: "Recorded acceleration election.",
  } satisfies Event;
  const accelerated = accepted(prepare(snapshot(restricted), [acceleration]));
  expect(accelerated.preview.effects.securities).toMatchObject([
    {
      id: "restricted",
      before: { vesting: { vestedShares: "0", unvestedShares: "10" } },
      after: { vesting: { vestedShares: "4", unvestedShares: "6" } },
    },
  ]);
});

it("rejects an intermediate unresolved stock allocation even when both successors retire", () => {
  const partial = {
    ...transfer,
    quantity: "4",
    results: [stock("recipient", "4", second, "holder-b")],
    balance: stock("balance", "6", second),
  } satisfies Event;
  const retire = (security_id: string, quantity: string): Event => ({
    id: "retire-" + security_id,
    object_type: "TX_STOCK_CANCELLATION",
    date: second,
    security_id,
    quantity,
    reason_text: "Recorded cancellation of the entire lot.",
  });
  const events = [partial, retire("balance", "6"), retire("recipient", "4")];
  const restricted = {
    ...stock("source", "10"),
    issuance_type: "RSA",
    vestings: [
      { date: first, amount: "5" },
      { date: "2025-02-28", amount: "5" },
    ],
  };

  expect(prepare(snapshot(restricted), events)).toEqual({
    ok: false,
    code: "unsupported_vesting",
    sourceId: partial.id,
  });

  const fullyVested = {
    ...restricted,
    vestings: [{ date: first, amount: "10" }],
  };
  const result = accepted(prepare(snapshot(fullyVested), events));
  expect(result.preview.effects.securities).toMatchObject([
    { id: "source", before: { shares: "10" }, after: null },
  ]);
});

it("rejects acceleration of inherited vesting even when the successor retires", () => {
  const restricted = {
    ...stock("source", "10"),
    issuance_type: "RSA",
    vestings: [{ date: "2025-02-28", amount: "10" }],
  };
  const wholeLotTransfer = {
    id: "transfer",
    object_type: "TX_STOCK_TRANSFER",
    date: second,
    security_id: "source",
    quantity: "10",
    results: [stock("recipient", "10", second, "holder-b")],
  } satisfies Event;
  const accelerate = {
    id: "accelerate",
    object_type: "TX_VESTING_ACCELERATION",
    date: second,
    security_id: "recipient",
    quantity: "4",
    reason_text: "Recorded acceleration election.",
  } satisfies Event;
  const cancel = {
    id: "cancel",
    object_type: "TX_STOCK_CANCELLATION",
    date: second,
    security_id: "recipient",
    quantity: "10",
    reason_text: "Recorded cancellation of the entire lot.",
  } satisfies Event;
  const ledger = snapshot(restricted);

  accepted(prepare(ledger, [wholeLotTransfer, cancel]));
  expect(prepare(ledger, [wholeLotTransfer, accelerate, cancel])).toEqual({
    ok: false,
    code: "unsupported_vesting",
    sourceId: accelerate.id,
  });

  const { results, ...transferFields } = wholeLotTransfer;
  const postedTransfer = {
    ...transferFields,
    resulting_security_ids: results.map(({ security_id }) => security_id),
  };
  const independent = { ...restricted, ...identity("independent", first) };
  for (const id of ["a-cancel", "z-cancel"]) {
    const postedCancel = { ...cancel, id };
    for (const records of [
      [postedTransfer, ...results, postedCancel],
      [postedCancel, ...results, postedTransfer],
    ]) {
      const posted = snapshot(restricted, independent, ...records);
      expect(prepare(posted, [accelerate])).toEqual({
        ok: false,
        code: "unsupported_vesting",
        sourceId: accelerate.id,
      });
      const control = accepted(
        prepare(posted, [
          { ...accelerate, security_id: independent.security_id },
        ]),
      );
      expect(control.preview.effects.securities).toMatchObject([
        {
          id: independent.security_id,
          after: { vesting: { vestedShares: "4", unvestedShares: "6" } },
        },
      ]);
    }
  }
});

it("rejects a same-day vesting start on every source of an approved consolidation", () => {
  const consolidation = {
    id: "consolidate",
    object_type: "TX_STOCK_CONSOLIDATION",
    date: second,
    security_ids: ["left", "right"],
    resulting_security_id: "consolidated",
  };
  const inputs = consolidation.security_ids.map((id) => ({
    ...stock(id, "10"),
    issuance_type: "RSA",
    vesting_terms_id: terms.id,
  }));
  const ledger = snapshot(
    terms,
    ...inputs,
    consolidation,
    stock("consolidated", "20", second),
  );
  for (const security_id of consolidation.security_ids) {
    const start = {
      id: "start-vesting",
      object_type: "TX_VESTING_START",
      date: second,
      security_id,
      vesting_condition_id: "start",
    } satisfies Event;
    expect(prepare(ledger, [start])).toEqual({
      ok: false,
      code: "unsupported_vesting",
      sourceId: start.id,
    });
    accepted(prepare(ledger, [{ ...start, date: first }]));
  }
});

it("rejects vesting on an award fully cancelled or exercised in the approved ledger that day", () => {
  const scheduled = {
    ...option,
    early_exercisable: true,
    vestings: [{ date: "2025-02-28", amount: "20" }],
  };
  const cancel = {
    id: "cancel-award",
    object_type: "TX_EQUITY_COMPENSATION_CANCELLATION",
    date: second,
    security_id: scheduled.security_id,
    quantity: "20",
    reason_text: "Recorded cancellation of the entire award.",
  };
  const exercise = {
    id: "exercise-award",
    object_type: "TX_EQUITY_COMPENSATION_EXERCISE",
    date: second,
    security_id: scheduled.security_id,
    quantity: "20",
    resulting_security_ids: ["exercised"],
  };
  const accelerate = {
    id: "accelerate",
    object_type: "TX_VESTING_ACCELERATION",
    date: second,
    security_id: scheduled.security_id,
    quantity: "4",
    reason_text: "Recorded acceleration election.",
  } satisfies Event;

  for (const ledger of [
    snapshot(scheduled, cancel),
    snapshot(scheduled, exercise, stock("exercised", "20", second)),
  ]) {
    expect(prepare(ledger, [accelerate])).toEqual({
      ok: false,
      code: "unsupported_vesting",
      sourceId: accelerate.id,
    });
  }

  const partial = snapshot(
    scheduled,
    { ...exercise, quantity: "3" },
    stock("exercised", "3", second),
  );
  accepted(prepare(partial, [accelerate]));
});

it("rejects a competing early exercise stock schedule even when the stock retires", () => {
  const ledger = snapshot({
    ...option,
    early_exercisable: true,
    vestings: [{ date: "2025-02-28", amount: "20" }],
  });
  const delivered = stock("exercised", "3", second);
  const exercise = {
    id: "exercise",
    object_type: "TX_EQUITY_COMPENSATION_EXERCISE",
    date: second,
    security_id: "option",
    quantity: "3",
    results: [delivered],
  } satisfies Event;
  const cancel = {
    id: "cancel",
    object_type: "TX_STOCK_CANCELLATION",
    date: second,
    security_id: delivered.security_id,
    quantity: "3",
    reason_text: "Recorded cancellation of the entire lot.",
  } satisfies Event;
  const competing = {
    ...delivered,
    vestings: [{ date: "2025-02-28", amount: "3" }],
  };

  const result = accepted(prepare(ledger, [exercise]));
  expect(result.preview.effects.securities).toMatchObject([
    {
      id: delivered.security_id,
      after: { vesting: { vestedShares: "0", unvestedShares: "3" } },
    },
    { id: "option", after: { shares: "17" } },
  ]);
  accepted(prepare(ledger, [exercise, cancel]));

  expect(
    prepare(ledger, [{ ...exercise, results: [competing] }, cancel]),
  ).toEqual({
    ok: false,
    code: "unsupported_vesting",
    sourceId: competing.id,
  });
});

const adjust = {
  id: "amend-plan",
  object_type: "TX_STOCK_PLAN_POOL_ADJUSTMENT",
  date: second,
  stock_plan_id: "plan",
  board_approval_date: first,
  shares_reserved: "120.00",
} satisfies Event;

it("shows plan authorization and the exact available reserve after replay", () => {
  const result = accepted(prepare(snapshot(option), [adjust]));
  expect(result.objects).toEqual([adjust]);
  expect(result.preview.effects.plans).toMatchObject([
    {
      id: "plan",
      before: {
        authorizedShares: "100",
        committedShares: "20",
        availableShares: "80",
      },
      after: {
        authorizedShares: "120",
        committedShares: "20",
        availableShares: "100",
        sourceId: adjust.id,
      },
    },
  ]);
});

it("rejects a second plan adjustment for the same plan and date", () => {
  const replacement = {
    ...adjust,
    id: "replace-plan",
    shares_reserved: "130",
  };
  const expected = {
    ok: false,
    code: "duplicate_plan_adjustment",
    sourceId: replacement.id,
  };
  expect(prepare(snapshot(adjust), [replacement])).toEqual(expected);
  expect(prepare(snapshot(), [adjust, replacement])).toEqual(expected);
});

it("rejects overspending, mismatched successors, missing balances and invalid dates", () => {
  const ledger = snapshot(source);
  for (const invalid of [
    { ...transfer, quantity: "9007199254741001" },
    { ...transfer, results: [stock("recipient", "1", second, "holder-b")] },
    { ...transfer, balance: undefined },
    { ...transfer, balance: stock("balance", "7", second, "holder-b") },
    {
      ...transfer,
      results: [stock("recipient", "9007199254740993", first, "holder-b")],
    },
  ]) {
    expect(prepare(ledger, [invalid])).toMatchObject({
      ok: false,
      code: "replay_failed",
    });
  }
  expect(prepare(ledger, [{ ...transfer, date: "2024-02-30" }])).toEqual({
    ok: false,
    code: "invalid_input",
  });
  expect(prepare(ledger, [{ ...transfer, date: "2024-03-02" }])).toEqual({
    ok: false,
    code: "invalid_input",
  });
});

it("binds drafts to exact company and revision and requires the replay order", () => {
  const ledger = snapshot(source);
  expect(prepare(ledger, [transfer], { revision: "0" })).toEqual({
    ok: false,
    code: "changed",
  });
  expect(prepare(ledger, [transfer], { companyId: uuid(9) })).toEqual({
    ok: false,
    code: "changed",
  });
  expect(prepare(ledger, [transfer, adjust])).toEqual({
    ok: false,
    code: "event_order",
  });
  const ordered = accepted(prepare(ledger, [adjust, transfer]));
  expect(ordered.preview.transactionIds).toEqual([
    "amend-plan",
    "transfer",
    "issue-balance",
    "issue-recipient",
  ]);
});

it("rejects unchecked totals, unsupported partial conversions and malformed payloads", () => {
  const ledger = snapshot(note, source);
  const invalidResult = {
    ...transfer,
    results: [{ ...transfer.results[0], extra: true }],
  };
  const partial = {
    id: "partial-conversion",
    object_type: "TX_CONVERTIBLE_CONVERSION",
    date: second,
    security_id: "note",
    trigger_id: "closing",
    reason_text: "Recorded closing.",
    results: [stock("converted", "2", second)],
    balance: { ...note, ...identity("balance-note", second) },
  };
  const invalidDrafts = [
    [],
    [{ ...transfer, totalShares: "10" }],
    [{ ...transfer, quantity: 7 }],
    [invalidResult],
    [partial],
  ];
  for (const events of invalidDrafts) {
    const bytes = encode({ companyId, revision: "1", events, evidence: [] });
    expect(prepareNativeLifecycle(ledger, dates, bytes)).toEqual({
      ok: false,
      code: "invalid_input",
    });
  }
  const oversized = new Uint8Array(256 * 1024 + 1);
  const duplicate = new TextEncoder().encode('{"revision":"1","revision":"2"}');
  for (const bytes of [oversized, duplicate]) {
    expect(prepareNativeLifecycle(ledger, dates, bytes)).toEqual({
      ok: false,
      code: "invalid_input",
    });
  }
});

it("exercises a fixed warrant through its selected trigger", () => {
  const warrant = {
    ...identity("warrant", first),
    object_type: "TX_WARRANT_ISSUANCE",
    quantity: "5",
    quantity_source: "INSTRUMENT_FIXED",
    exercise_price: price,
    purchase_price: price,
    exercise_triggers: [
      {
        trigger_id: "window",
        type: "ELECTIVE_IN_RANGE",
        start_date: second,
        end_date: second,
        conversion_right: {
          type: "WARRANT_CONVERSION_RIGHT",
          converts_to_stock_class_id: "common",
          conversion_mechanism: {
            type: "FIXED_AMOUNT_CONVERSION",
            converts_to_quantity: "5",
          },
        },
      },
    ],
  };
  const exercise = {
    id: "exercise-warrant",
    object_type: "TX_WARRANT_EXERCISE",
    date: second,
    security_id: "warrant",
    trigger_id: "window",
    results: [stock("delivered", "5.000", second)],
  } satisfies Event;
  const ledger = snapshot(warrant);
  const result = accepted(prepare(ledger, [exercise]));
  expect(result.preview.effects.securities).toMatchObject([
    { id: "delivered", after: { shares: "5" } },
    { id: "warrant", before: { quantity: { shares: "5" } }, after: null },
  ]);
  const partial = { ...exercise, results: [stock("delivered", "4", second)] };
  expect(prepare(ledger, [partial])).toMatchObject({
    ok: false,
    code: "replay_failed",
    failure: { code: "warrant_result_mismatch" },
  });
});

it("uses the dated stock conversion ratio and validates the surrendered balance", () => {
  const preferred = {
    id: "preferred",
    object_type: "STOCK_CLASS",
    name: "Fictional Preferred",
    class_type: "PREFERRED",
    default_id_prefix: "P-",
    initial_shares_authorized: "UNLIMITED",
    votes_per_share: "1",
    seniority: "2",
    conversion_rights: [
      {
        type: "STOCK_CLASS_CONVERSION_RIGHT",
        converts_to_stock_class_id: "common",
        conversion_mechanism: {
          type: "RATIO_CONVERSION",
          ratio: { numerator: "3", denominator: "2" },
          conversion_price: price,
          rounding_type: "FLOOR",
        },
      },
    ],
  };
  const source = {
    ...stock("preferred-lot", "5"),
    stock_class_id: preferred.id,
  };
  const convert = {
    id: "convert-stock",
    object_type: "TX_STOCK_CONVERSION",
    date: second,
    security_id: "preferred-lot",
    quantity_converted: "3.0",
    results: [stock("converted", "4.0", second)],
    balance: {
      ...stock("preferred-balance", "2", second),
      stock_class_id: preferred.id,
    },
  } satisfies Event;
  const result = accepted(prepare(snapshot(preferred, source), [convert]));
  expect(result.preview.effects.securities).toMatchObject([
    { id: "converted", after: { shares: "4", stockClassId: "common" } },
    {
      id: "preferred-balance",
      after: { shares: "2", stockClassId: "preferred" },
    },
    { id: "preferred-lot", before: { shares: "5" }, after: null },
  ]);
});
