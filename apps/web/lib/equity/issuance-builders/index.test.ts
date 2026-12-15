import { buildCapTable, decodeOcfJsonBytes } from "@opencharter/equity/server";
import { validateOcfObject } from "@opencharter/equity/validation";
import { expect, it, vi } from "vitest";
import {
  buildNativeIssuanceBytes,
  EquityIssuanceError,
  type NativeIssuanceDraft,
} from "./index";

vi.mock("server-only", () => ({}));

type Ledger = Parameters<typeof buildNativeIssuanceBytes>[0];
type Payload = Ledger["objects"][number]["payload"];
const companyId = "00000000-0000-4000-8000-000000000001";
const issuedOn = "2024-02-29";
const closedOn = "2024-03-01";
const price = { amount: "0.1250000000", currency: "USD" };
const cap = { amount: "8000000.0000", currency: "USD" };
const exemptions = [
  { description: " Fictional exemption A ", jurisdiction: "US" },
  { description: "Fictional exemption B", jurisdiction: "Fictional region" },
];
const plan = {
  object_type: "STOCK_PLAN",
  id: "option-plan",
  plan_name: "Fictional equity plan",
  stock_class_ids: ["common"],
  initial_shares_reserved: "1000",
  board_approval_date: "2024-01-15",
};
const records: Payload[] = [
  {
    object_type: "ISSUER",
    id: "issuer",
    legal_name: "Fictional Example Issuer",
    formation_date: "2024-01-01",
    country_of_formation: "US",
  },
  ...["COMMON", "PREFERRED"].map((class_type) => ({
    object_type: "STOCK_CLASS",
    id: class_type.toLowerCase(),
    name: class_type,
    class_type,
    default_id_prefix: class_type,
    initial_shares_authorized: "UNLIMITED",
    votes_per_share: "1",
    seniority: "1",
    board_approval_date: "2024-01-10",
  })),
  ...["holder-a", "holder-b"].map((id) => ({
    object_type: "STAKEHOLDER",
    id,
    stakeholder_type: "INSTITUTION",
    name: { legal_name: "Fictional " + id },
  })),
  plan,
  {
    object_type: "VESTING_TERMS",
    id: "cliff",
    name: "Fictional cliff",
    description: "The schedule starts on a separately recorded event.",
    allocation_type: "CUMULATIVE_ROUND_DOWN",
    vesting_conditions: [
      {
        id: "start",
        trigger: { type: "VESTING_START_DATE" },
        next_condition_ids: ["first"],
        portion: { numerator: "0", denominator: "1" },
      },
      {
        id: "first",
        trigger: {
          type: "VESTING_SCHEDULE_RELATIVE",
          relative_to_condition_id: "start",
          period: {
            type: "MONTHS",
            length: 12,
            occurrences: 1,
            day_of_month: "01",
          },
        },
        next_condition_ids: [],
        portion: { numerator: "1", denominator: "1" },
      },
    ],
  },
];

function makeLedger(payloads = records): Ledger {
  return {
    companyId,
    revision: "1",
    objects: payloads.map((payload, index) => ({
      id: String(index),
      company_id: companyId,
      ledger_revision: "1",
      position: index,
      ocf_id: payload.id,
      object_type: payload.object_type,
      source: "native",
      payload,
    })),
  };
}

function identity(family: string, stakeholder_id = "holder-a") {
  return {
    id: "issue-" + family,
    security_id: "security-" + family,
    custom_id: "certificate-" + family,
    date: issuedOn,
    stakeholder_id,
    security_law_exemptions: exemptions,
  };
}

const common = {
  ...identity("common"),
  kind: "common",
  stock_class_id: "common",
  quantity: "9007199254740993",
  share_price: price,
  stock_legend_ids: [],
  consideration_text: "Cash per subscription agreement.",
} satisfies NativeIssuanceDraft["issuances"][number];
const preferred = {
  ...identity("preferred", "holder-b"),
  kind: "preferred",
  stock_class_id: "preferred",
  quantity: "3.00",
  share_price: { amount: "0.500000", currency: "GBP" },
  stock_legend_ids: [],
} satisfies NativeIssuanceDraft["issuances"][number];
const option = {
  ...identity("option"),
  kind: "option",
  stock_class_id: "common",
  stock_plan_id: "option-plan",
  option_grant_type: "ISO",
  early_exercisable: false,
  quantity: "20",
  exercise_price: price,
  expiration_date: "2034-02-28",
  termination_exercise_windows: [
    { reason: "INVOLUNTARY_DEATH", period: 12, period_type: "MONTHS" },
  ],
  vesting_terms_id: "cliff",
} satisfies NativeIssuanceDraft["issuances"][number];
const rsa = {
  ...identity("rsa"),
  kind: "rsa",
  stock_class_id: "common",
  quantity: "50",
  share_price: { amount: "0.0000", currency: "USD" },
  stock_legend_ids: [],
  vesting_terms_id: "cliff",
} satisfies NativeIssuanceDraft["issuances"][number];
const warrant = {
  ...identity("warrant"),
  kind: "warrant",
  stock_class_id: "preferred",
  quantity: "8.00",
  exercise_price: price,
  purchase_price: { amount: "3.4500", currency: "USD" },
  warrant_expiration_date: "2025-03-01",
  exercise_trigger: {
    trigger_id: "exercise",
    type: "ELECTIVE_IN_RANGE",
    start_date: issuedOn,
    end_date: "2025-03-01",
  },
} satisfies NativeIssuanceDraft["issuances"][number];
const safe = {
  ...identity("safe"),
  kind: "safe",
  investment_amount: { amount: "100000.230000", currency: "USD" },
  seniority: 2,
  pro_rata: "0.1000",
  conversion_triggers: [
    {
      trigger_id: "next-financing",
      type: "AUTOMATIC_ON_CONDITION",
      trigger_condition: "Closing of the next priced financing",
      conversion_right: {
        type: "CONVERTIBLE_CONVERSION_RIGHT",
        converts_to_future_round: true,
        conversion_mechanism: {
          type: "SAFE_CONVERSION",
          conversion_mfn: false,
          conversion_timing: "POST_MONEY",
          conversion_valuation_cap: cap,
          conversion_discount: "0.1500",
        },
      },
    },
  ],
} satisfies NativeIssuanceDraft["issuances"][number];
const note = {
  ...identity("note", "holder-b"),
  kind: "note",
  investment_amount: { amount: "250000.0000", currency: "GBP" },
  seniority: 1,
  conversion_triggers: [
    {
      trigger_id: "maturity",
      type: "AUTOMATIC_ON_DATE",
      trigger_date: "2025-02-28",
      conversion_right: {
        type: "CONVERTIBLE_CONVERSION_RIGHT",
        converts_to_future_round: false,
        converts_to_stock_class_id: "preferred",
        conversion_mechanism: {
          type: "CONVERTIBLE_NOTE_CONVERSION",
          interest_rates: [{ rate: "0.061250", accrual_start_date: issuedOn }],
          day_count_convention: "ACTUAL_365",
          interest_accrual_period: "DAILY",
          interest_payout: "DEFERRED",
          compounding_type: "SIMPLE",
        },
      },
    },
  ],
} satisfies NativeIssuanceDraft["issuances"][number];
const financing = {
  id: "completed-round",
  date: closedOn,
  name: "Fictional completed financing",
  issuance_ids: [safe.id, preferred.id, note.id, common.id, warrant.id],
};

function draft(issuances: unknown[], financings: unknown[] = []) {
  return { companyId, revision: "1", issuances, financings };
}

function encode(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

function checked<T>(
  result: { ok: true; value: T } | { ok: false; code: string },
) {
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

function objects(bytes: Uint8Array) {
  const value = checked(decodeOcfJsonBytes(bytes));
  if (!Array.isArray(value)) throw new Error("Expected a native array");
  return value.map((object) => checked(validateOcfObject(object)));
}

function expectRejected(
  input: unknown,
  code: EquityIssuanceError["code"],
  ledger = makeLedger(),
  asOf = closedOn,
) {
  expect(() => buildNativeIssuanceBytes(ledger, asOf, encode(input))).toThrow(
    expect.objectContaining({
      name: "EquityIssuanceError",
      code,
      message: new EquityIssuanceError(code).message,
    }),
  );
}

it("emits validating native source for all families and replays financing evidence", () => {
  const input = encode(
    draft([common, preferred, option, rsa, warrant, safe, note], [financing]),
  );
  const original = input.slice();
  const ledger = makeLedger();
  const before = structuredClone(ledger);
  Object.freeze(ledger.objects);
  Object.freeze(ledger);

  const first = buildNativeIssuanceBytes(ledger, closedOn, input);
  expect(buildNativeIssuanceBytes(ledger, closedOn, input)).toEqual(first);
  expect(input).toEqual(original);
  expect(ledger).toEqual(before);
  const proposed = objects(first);
  expect(
    proposed.slice(0, -1).map((record) => record.security_law_exemptions),
  ).toEqual(Array.from({ length: 7 }, () => exemptions));
  expect(proposed).toMatchObject([
    {
      id: common.id,
      object_type: "TX_STOCK_ISSUANCE",
      quantity: common.quantity,
      share_price: price,
      consideration_text: common.consideration_text,
    },
    {
      id: preferred.id,
      object_type: "TX_STOCK_ISSUANCE",
      quantity: "3.00",
      share_price: preferred.share_price,
    },
    {
      object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
      compensation_type: "OPTION",
      stock_plan_id: "option-plan",
      option_grant_type: "ISO",
      early_exercisable: false,
      termination_exercise_windows: option.termination_exercise_windows,
      vesting_terms_id: "cliff",
    },
    {
      object_type: "TX_STOCK_ISSUANCE",
      issuance_type: "RSA",
      share_price: rsa.share_price,
      vesting_terms_id: "cliff",
    },
    {
      object_type: "TX_WARRANT_ISSUANCE",
      quantity_source: "INSTRUMENT_FIXED",
      exercise_triggers: [
        {
          ...warrant.exercise_trigger,
          conversion_right: {
            type: "WARRANT_CONVERSION_RIGHT",
            converts_to_stock_class_id: "preferred",
            conversion_mechanism: {
              type: "FIXED_AMOUNT_CONVERSION",
              converts_to_quantity: "8.00",
            },
          },
        },
      ],
    },
    {
      object_type: "TX_CONVERTIBLE_ISSUANCE",
      convertible_type: "SAFE",
      pro_rata: safe.pro_rata,
      conversion_triggers: safe.conversion_triggers,
    },
    {
      object_type: "TX_CONVERTIBLE_ISSUANCE",
      convertible_type: "NOTE",
      conversion_triggers: note.conversion_triggers,
    },
    { ...financing, object_type: "FINANCING" },
  ]);
  expect(proposed.every((record) => !Object.hasOwn(record, "kind"))).toBe(true);

  const combined = [...records, ...proposed];
  const table = checked(
    buildCapTable(combined, closedOn, "include-available-reserves"),
  );
  expect(table.plans.ok).toBe(true);
  expect(table.vesting.ok).toBe(true);
  expect(checked(table.warrants).outstanding).toMatchObject([
    { targetStockClassId: "preferred", quantity: { shares: "8" } },
  ]);
  const history = checked(table.financings);
  expect(history.financings).toEqual([
    {
      financingId: financing.id,
      date: closedOn,
      name: financing.name,
      issuanceIds: [common.id, note.id, preferred.id, safe.id, warrant.id],
    },
  ]);
  expect(history.issuances).toMatchObject([
    {
      issuanceId: common.id,
      securityId: common.security_id,
      investor: { id: "holder-a" },
      date: issuedOn,
      quantity: common.quantity,
      recordedAmounts: [{ field: "share_price", ...price }],
      sharePriceTimesQuantity: {
        amount: "1125899906842624.1250000000",
        currency: "USD",
      },
    },
    {
      issuanceId: note.id,
      investor: { id: "holder-b" },
      instrument: { convertibleType: "NOTE" },
      recordedAmounts: [
        { field: "investment_amount", ...note.investment_amount },
      ],
    },
    {
      issuanceId: preferred.id,
      investor: { id: "holder-b" },
      recordedAmounts: [{ field: "share_price", ...preferred.share_price }],
    },
    {
      issuanceId: safe.id,
      investor: { id: "holder-a" },
      instrument: { convertibleType: "SAFE" },
      recordedAmounts: [
        { field: "investment_amount", ...safe.investment_amount },
      ],
    },
    {
      issuanceId: warrant.id,
      recordedAmounts: [
        { field: "purchase_price", ...warrant.purchase_price },
        { field: "exercise_price", ...price },
      ],
    },
  ]);
  const prior = checked(
    buildCapTable(combined, issuedOn, "include-available-reserves"),
  );
  expect(checked(prior.financings).financings).toEqual([]);
});

it("uses v2 option templates and rejects references to the wrong vesting version", () => {
  const template: Payload = {
    id: "current-template",
    object_type: "VESTING_TERMS",
    statements: [
      {
        order: 1,
        percentage: "1",
        schedule: { occurrences: 1, period: 1, period_type: "DAYS" },
      },
    ],
  };
  const ledger = makeLedger([...records, template]);
  const { vesting_terms_id, ...grant } = option;
  const withTemplate = {
    ...grant,
    vesting_template_id: template.id,
    vesting_start_date: issuedOn,
  };
  const proposed = objects(
    buildNativeIssuanceBytes(ledger, closedOn, encode(draft([withTemplate]))),
  );
  expect(proposed).toMatchObject([
    {
      object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
      vesting_template_id: template.id,
      vesting_start_date: issuedOn,
    },
  ]);
  expect(proposed[0]?.security_law_exemptions).toEqual(exemptions);
  expect(proposed[0]).not.toHaveProperty("vesting_terms_id");
  expect(
    checked(
      buildCapTable(
        [...records, template, ...proposed],
        closedOn,
        "include-available-reserves",
      ),
    ).vesting.ok,
  ).toBe(true);
  expectRejected(
    draft([{ ...withTemplate, vesting_template_id: vesting_terms_id }]),
    "invalid_references",
    ledger,
  );
  expectRejected(
    draft([{ ...option, vesting_terms_id: template.id }]),
    "invalid_references",
    ledger,
  );
  expectRejected(
    draft([{ ...rsa, vesting_terms_id: template.id }]),
    "invalid_references",
    ledger,
  );
});

it("links a completed financing to a retained authorized issuance", () => {
  const [retained] = objects(
    buildNativeIssuanceBytes(
      makeLedger(),
      closedOn,
      encode(draft([{ ...common, security_law_exemptions: [] }])),
    ),
  );
  expect(retained?.security_law_exemptions).toEqual([]);
  const input = draft([], [{ ...financing, issuance_ids: [common.id] }]);
  const result = objects(
    buildNativeIssuanceBytes(
      makeLedger([...records, { ...retained, id: common.id }]),
      closedOn,
      encode(input),
    ),
  );
  expect(result).toMatchObject([
    { object_type: "FINANCING", issuance_ids: [common.id] },
  ]);
});

it.each([
  ["unknown holder", draft([{ ...common, stakeholder_id: "foreign" }])],
  ["wrong holder type", draft([{ ...common, stakeholder_id: "common" }])],
  ["wrong class type", draft([{ ...common, stock_class_id: "preferred" }])],
  ["wrong plan class", draft([{ ...option, stock_class_id: "preferred" }])],
  ["missing vesting terms", draft([{ ...rsa, vesting_terms_id: "missing" }])],
  [
    "missing warrant target",
    draft([{ ...warrant, stock_class_id: "foreign" }]),
  ],
  ["reused object ID", draft([{ ...common, id: "holder-a" }])],
  [
    "reused security ID",
    draft([common, { ...rsa, security_id: common.security_id }]),
  ],
  [
    "object and security collision",
    draft([{ ...common, security_id: common.id }]),
  ],
  ["repeated issuance ID", draft([common, common])],
  [
    "financing before issuance",
    draft(
      [common],
      [{ ...financing, date: "2024-02-28", issuance_ids: [common.id] }],
    ),
  ],
  [
    "financing uses security ID",
    draft([common], [{ ...financing, issuance_ids: [common.security_id] }]),
  ],
  [
    "financing repeats issuance",
    draft([common], [{ ...financing, issuance_ids: [common.id, common.id] }]),
  ],
])("rejects a conflicting reference for %s", (_label, input) => {
  expectRejected(input, "invalid_references");
});

it("rejects stale revision, foreign company and class or plan inactive at issuance", () => {
  const input = draft([option]);
  const ledger = makeLedger();
  expectRejected(input, "changed", { ...ledger, revision: "2" });
  expectRejected(input, "changed", {
    ...ledger,
    companyId: "00000000-0000-4000-8000-000000000003",
  });
  for (const id of ["common", "option-plan"]) {
    expectRejected(
      input,
      "invalid_references",
      makeLedger(
        records.map((record) =>
          record.id === id
            ? { ...record, board_approval_date: closedOn }
            : record,
        ),
      ),
    );
  }
});

it.each([
  ["invalid civil date", draft([{ ...common, date: "2023-02-29" }])],
  ["future issuance", draft([{ ...common, date: "2024-03-02" }])],
  ["fractional shares", draft([{ ...common, quantity: "1.25" }])],
  [
    "numeric price",
    draft([{ ...common, share_price: { ...price, amount: 0.125 } }]),
  ],
  ["expired grant", draft([{ ...option, expiration_date: "2024-02-28" }])],
  [
    "ambiguous vesting",
    draft([
      {
        ...option,
        vesting_template_id: "cliff",
        vesting_start_date: issuedOn,
      },
    ]),
  ],
  [
    "wrong warrant deadline",
    draft([{ ...warrant, warrant_expiration_date: issuedOn }]),
  ],
  [
    "combined SAFE and note terms",
    draft([{ ...safe, conversion_triggers: note.conversion_triggers }]),
  ],
  [
    "unsupported compensation",
    draft([{ ...option, option_grant_type: "RSU" }]),
  ],
  [
    "extraneous price field",
    draft([{ ...common, share_price: { ...price, extra: true } }]),
  ],
  [
    "extraneous transaction field",
    draft([{ ...common, quantity_source: "INSTRUMENT_FIXED" }]),
  ],
  ["empty batch", draft([])],
  ["oversized batch", draft(Array.from({ length: 129 }, () => common))],
])("rejects malformed or unsupported input for %s", (_label, input) => {
  expectRejected(input, "invalid_input");
});

it.each([
  ["missing jurisdiction", [{ description: "Fictional exemption" }]],
  ["blank description", [{ description: " ", jurisdiction: "US" }]],
  ["extra field", [{ ...exemptions[0], extra: true }]],
  [
    "overlong jurisdiction",
    [{ description: "Fictional exemption", jurisdiction: "a".repeat(4097) }],
  ],
  ["overlong array", Array.from({ length: 33 }, () => exemptions[0])],
])("rejects invalid exemptions with %s", (_label, security_law_exemptions) => {
  expectRejected(
    draft([{ ...common, security_law_exemptions }]),
    "invalid_input",
  );
});

it.each([
  ["DAYS", 36_600],
  ["MONTHS", 1200],
  ["YEARS", 100],
] as const)("bounds option exercise windows in %s", (period_type, limit) => {
  const window = { reason: "INVOLUNTARY_DEATH", period_type };
  const grant = {
    ...option,
    termination_exercise_windows: [{ ...window, period: limit }],
  };
  const [issued] = objects(
    buildNativeIssuanceBytes(makeLedger(), closedOn, encode(draft([grant]))),
  );
  expect(issued?.termination_exercise_windows).toEqual(
    grant.termination_exercise_windows,
  );
  expectRejected(
    draft([
      {
        ...grant,
        termination_exercise_windows: [{ ...window, period: limit + 1 }],
      },
    ]),
    "invalid_input",
  );
});

it.each([
  ["DAYS", "9999-12-30"],
  ["MONTHS", "9999-11-30"],
  ["YEARS", "9998-12-31"],
] as const)(
  "rejects an option window in %s that would end after 9999",
  (period_type, expiration_date) => {
    const grant = {
      ...option,
      expiration_date,
      termination_exercise_windows: [
        { reason: "INVOLUNTARY_DEATH", period: 1, period_type },
      ],
    };
    expect(
      objects(
        buildNativeIssuanceBytes(
          makeLedger(),
          closedOn,
          encode(draft([grant])),
        ),
      ),
    ).toHaveLength(1);
    expectRejected(
      draft([{ ...grant, expiration_date: "9999-12-31" }]),
      "invalid_input",
    );
  },
);

it("checks the issuance date for an option with no expiration", () => {
  const grant = {
    ...option,
    date: "9999-12-31",
    expiration_date: null,
    termination_exercise_windows: [
      { reason: "INVOLUNTARY_DEATH", period: 1, period_type: "DAYS" },
    ],
  };
  expectRejected(draft([grant]), "invalid_input", makeLedger(), grant.date);
});

it("rejects unhealthy source bytes without disclosing draft content", () => {
  const ledger = makeLedger();
  const valid = JSON.stringify(draft([common]));
  const duplicate = '{"revision":"1",' + valid.slice(1);
  for (const bytes of [
    new Uint8Array(256 * 1024 + 1),
    Uint8Array.of(0xff),
    new TextEncoder().encode(duplicate),
  ]) {
    expect(() => buildNativeIssuanceBytes(ledger, closedOn, bytes)).toThrow(
      "The Equity issuance details are invalid.",
    );
  }
});
