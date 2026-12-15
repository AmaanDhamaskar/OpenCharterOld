import {
  buildCapTable,
  buildOcfIndex,
  decodeOcfJsonBytes,
  previewEquityPosting,
  type PostingPreviewDraft,
} from "@opencharter/equity/server";
import { validateOcfObject } from "@opencharter/equity/validation";
import { describe, expect, it, vi } from "vitest";
import {
  buildNativeIssuanceBytes,
  type NativeIssuanceDraft,
} from "../issuance-builders";
import { buildEquitySetupProposal, EquitySetupError } from "./index";

vi.mock("server-only", () => ({}));

type Ledger = Parameters<typeof buildEquitySetupProposal>[0];
type Row = Ledger["snapshot"]["objects"][number];
const companyId = "30000000-0000-4000-8000-000000000001";
const selection = {
  companyId,
  userId: "30000000-0000-4000-8000-000000000002",
  membershipId: "30000000-0000-4000-8000-000000000003",
  membershipUpdatedAt: "2026-12-01T12:00:00.123456+00:00",
  role: "member" as const,
  workspaceScopes: ["equity"] as const,
  revision: "0",
};
const empty: Ledger = {
  selection,
  snapshot: { companyId, revision: "0", objects: [] },
};
const issuer = {
  object_type: "ISSUER",
  id: "issuer:fictional",
  legal_name: " Fictional Lunar Terns 🐦 ",
  formation_date: "2024-02-29",
  country_of_formation: "US",
  initial_shares_authorized: "NOT APPLICABLE",
};
const stakeholder = {
  object_type: "STAKEHOLDER",
  id: "holder:fictional",
  name: { legal_name: "Fictional Sparrow Trust" },
  stakeholder_type: "INSTITUTION",
  issuer_assigned_id: "holder-label",
  current_relationships: ["FOUNDER", "INVESTOR"],
  current_status: "ACTIVE",
};
const common = {
  object_type: "STOCK_CLASS",
  id: "class:common",
  name: "Fictional Common",
  class_type: "COMMON",
  default_id_prefix: "C-",
  initial_shares_authorized: "9007199254740993.0000000001",
  board_approval_date: "2024-02-29",
  votes_per_share: "+1.00000",
  seniority: "0",
  par_value: { amount: "0.0000000001", currency: "USD" },
};
const preferred = {
  ...common,
  id: "class:preferred",
  name: "Fictional Series A",
  class_type: "PREFERRED",
  default_id_prefix: "A-",
  initial_shares_authorized: "UNLIMITED",
  votes_per_share: "1",
  seniority: "+1",
  price_per_share: { amount: "12.0001000000", currency: "USD" },
  conversion_rights: [
    {
      type: "STOCK_CLASS_CONVERSION_RIGHT",
      converts_to_stock_class_id: common.id,
      converts_to_future_round: false,
      conversion_mechanism: {
        type: "RATIO_CONVERSION",
        conversion_price: { amount: "12.0001000000", currency: "USD" },
        ratio: { numerator: "+1.00", denominator: "1" },
        rounding_type: "FLOOR",
      },
    },
  ],
  liquidation_preference_multiple: "+1.000",
  participation_cap_multiple: "3.000",
};
const plan = {
  object_type: "STOCK_PLAN",
  id: "plan:fictional",
  plan_name: "Fictional Employee Plan",
  board_approval_date: "2024-03-01",
  stock_class_ids: [common.id, preferred.id],
  initial_shares_reserved: "+2000000.00",
  default_cancellation_behavior: "RETURN_TO_POOL",
};
const terms = {
  object_type: "VESTING_TERMS",
  id: "vesting:fictional",
  statements: [
    {
      order: 1,
      percentage: "0.7500000000",
      schedule: {
        occurrences: 48,
        period: 1,
        period_type: "MONTHS",
        vesting_day_of_month: "LAST_DAY_OF_MONTH",
        cliff: { length: 1, period_type: "YEARS", percentage: "0.2500" },
      },
    },
    {
      order: 2,
      percentage: "0.2500",
      event_condition: { event_id: "fictional-milestone" },
    },
  ],
};
const startCondition = {
  id: "rsa-start",
  quantity: "+0.000",
  next_condition_ids: ["rsa-installments"],
  trigger: { type: "VESTING_START_DATE" },
};
const monthlyPeriod = {
  type: "MONTHS",
  length: 1,
  occurrences: 4,
  cliff_installment: 2,
  day_of_month: "VESTING_START_DAY_OR_LAST_DAY_OF_MONTH",
};
const installmentCondition = {
  id: "rsa-installments",
  portion: { numerator: "+01.00", denominator: "1.000", remainder: false },
  next_condition_ids: [],
  trigger: {
    type: "VESTING_SCHEDULE_RELATIVE",
    relative_to_condition_id: startCondition.id,
    period: monthlyPeriod,
  },
};
const stockTerms = {
  object_type: "VESTING_TERMS",
  id: "vesting:rsa",
  name: "Fictional restricted stock schedule",
  description: "Four monthly installments with a two-installment cliff.",
  allocation_type: "CUMULATIVE_ROUND_DOWN",
  vesting_conditions: [installmentCondition, startCondition],
};
const valuation = {
  object_type: "VALUATION",
  id: "valuation:fictional",
  provider: "Fictional Valuation Service",
  stock_class_id: common.id,
  valuation_type: "409A",
  price_per_share: { amount: "0.1234567890", currency: "USD" },
  effective_date: "2024-02-29",
  board_approval_date: "2024-03-01",
};
const issuerAdjustment = {
  object_type: "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT",
  id: "issuer:authorization",
  issuer_id: issuer.id,
  date: "2024-03-01",
  new_shares_authorized: "+0009007199254740999.00",
  stockholder_approval_date: "2024-02-29",
};
const classAdjustment = {
  object_type: "TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT",
  id: "class:authorization",
  stock_class_id: common.id,
  date: "2024-03-01",
  new_shares_authorized: "+8000000.1234567890",
};
const planAdjustment = {
  object_type: "TX_STOCK_PLAN_POOL_ADJUSTMENT",
  id: "plan:amendment",
  stock_plan_id: plan.id,
  date: "2024-03-01",
  shares_reserved: "3000000.000",
};
const status = {
  object_type: "CE_STAKEHOLDER_STATUS",
  id: "holder:status-change",
  date: "2024-03-01",
  stakeholder_id: stakeholder.id,
  new_status: "LEAVE_OF_ABSENCE",
};
const relationship = {
  object_type: "CE_STAKEHOLDER_RELATIONSHIP",
  id: "holder:relationship-change",
  date: "2024-03-01",
  stakeholder_id: stakeholder.id,
  relationship_started: "ADVISOR",
  relationship_ended: "FOUNDER",
};

function decode(bytes: Uint8Array): Row["payload"][] {
  const decoded = decodeOcfJsonBytes(bytes);
  if (!decoded.ok || !Array.isArray(decoded.value)) {
    throw new Error("Invalid fictional native source");
  }
  return decoded.value.map((item) => {
    const result = validateOcfObject(item);
    if (!result.ok || typeof result.value.id !== "string") {
      throw new Error("Invalid fictional OCF setup record");
    }
    return { ...result.value, id: result.value.id };
  });
}

function ledgerAt(
  revision: string,
  payloads: readonly Row["payload"][],
): Ledger {
  return {
    selection: { ...selection, revision },
    snapshot: {
      companyId,
      revision,
      objects: payloads.map((payload, index): Row => ({
        company_id: companyId,
        id: `30000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`,
        ledger_revision: revision,
        position: index + 1,
        object_type: payload.object_type,
        ocf_id: payload.id,
        source: "native",
        payload,
      })),
    },
  };
}

function reject(
  ledger: Ledger,
  batch: unknown,
  code: EquitySetupError["code"],
) {
  expect(() => buildEquitySetupProposal(ledger, batch)).toThrow(
    expect.objectContaining({ name: "EquitySetupError", code }),
  );
}

describe("buildEquitySetupProposal", () => {
  it("preserves imported class references beyond the native ID length", () => {
    const importedId = ` \tCafé e\u0301 🐦 ${"x".repeat(140)}\n`;
    const ledger = ledgerAt("1", [issuer, { ...common, id: importedId }]);
    ledger.snapshot.objects[1]!.source = "external";
    const records = [
      { ...plan, stock_class_ids: [importedId] },
      { ...valuation, stock_class_id: importedId },
      { ...classAdjustment, stock_class_id: importedId },
    ];
    expect(decode(buildEquitySetupProposal(ledger, records).bytes)).toEqual(
      records,
    );
  });

  it("builds exact UTF-8 bytes from an empty ledger through setup", () => {
    const first = buildEquitySetupProposal(empty, [issuer]);
    expect(first.kind).toBe("native");
    expect(first.bytes).toEqual(
      new TextEncoder().encode(
        '[{"object_type":"ISSUER","id":"issuer:fictional","legal_name":" Fictional Lunar Terns 🐦 ","formation_date":"2024-02-29","country_of_formation":"US","initial_shares_authorized":"NOT APPLICABLE"}]',
      ),
    );
    const firstRecords = decode(first.bytes);
    const secondInputs = [preferred, common, stakeholder, issuerAdjustment];
    const second = buildEquitySetupProposal(
      ledgerAt("1", firstRecords),
      secondInputs,
    );
    const secondRecords = decode(second.bytes);
    expect(secondRecords).toEqual(secondInputs);

    const thirdInputs = [
      planAdjustment,
      plan,
      terms,
      valuation,
      classAdjustment,
      status,
      relationship,
    ];
    const earlier = [...firstRecords, ...secondRecords];
    const third = buildEquitySetupProposal(ledgerAt("2", earlier), thirdInputs);
    expect(decode(third.bytes)).toEqual(thirdInputs);
    const snapshot = buildOcfIndex(
      [...earlier, ...decode(third.bytes)],
      "2024-03-01",
    );
    expect(snapshot.ok).toBe(true);
  });

  it("resolves issuer and class references across the batch", () => {
    const input = [issuerAdjustment, plan, preferred, common, issuer];
    const proposal = buildEquitySetupProposal(empty, input);
    expect(decode(proposal.bytes)).toEqual(input);
  });

  it("preserves frozen input and gives each build its own bytes", () => {
    const original = JSON.stringify([issuer, common]);
    const input = Object.freeze([
      Object.freeze({ ...issuer }),
      Object.freeze({ ...common, par_value: Object.freeze(common.par_value) }),
    ]);
    const first = buildEquitySetupProposal(empty, input);
    first.bytes.fill(0);
    const second = buildEquitySetupProposal(empty, input);
    expect(JSON.stringify(input)).toBe(original);
    expect(decode(second.bytes)).toEqual(input);
    expect(decode(second.bytes)[0]).not.toHaveProperty("dba");
  });

  it("rejects missing issuers and reused object or security IDs", () => {
    const ledger = ledgerAt("1", [issuer]);
    reject(empty, [common], "issuer_conflict");
    reject(ledger, [{ ...issuer, id: "another-issuer" }], "issuer_conflict");
    reject(ledger, [{ ...common, id: issuer.id }], "identifier_conflict");
    reject(empty, [issuer, common, common], "identifier_conflict");
    reject(empty, [{ ...issuer, id: " " }], "invalid_input");

    const issuance = {
      id: "issuance:fictional",
      object_type: "TX_STOCK_ISSUANCE",
      security_id: "security:reserved",
      date: "2024-03-01",
      stakeholder_id: stakeholder.id,
      custom_id: "fictional-issuance-label",
      stock_class_id: common.id,
      quantity: "1",
      share_price: { amount: "1", currency: "USD" },
      stock_legend_ids: [],
      security_law_exemptions: [],
    };
    reject(
      ledgerAt("2", [issuer, stakeholder, common, issuance]),
      [{ ...common, id: issuance.security_id }],
      "identifier_conflict",
    );
  });

  it("rejects references outside the bound read or of the wrong type", () => {
    const ledger = ledgerAt("1", [issuer, common]);
    reject(ledger, [plan], "invalid_reference");
    reject(
      ledger,
      [{ ...valuation, stock_class_id: issuer.id }],
      "invalid_reference",
    );
    reject(ledger, [planAdjustment], "invalid_reference");
    reject(ledger, [status], "invalid_reference");
    reject(
      ledger,
      [{ ...issuerAdjustment, issuer_id: "not-ocf-id" }],
      "invalid_reference",
    );
    reject(
      ledger,
      [{ ...valuation, stock_class_id: ledger.snapshot.objects[1]!.id }],
      "invalid_reference",
    );
    const wrongCompany = {
      ...ledger,
      snapshot: { ...ledger.snapshot, companyId: "elsewhere" },
    };
    reject(wrongCompany, [valuation], "invalid_selection");
    reject(
      { ...ledger, selection: { ...selection, revision: "2" } },
      [valuation],
      "invalid_selection",
    );
  });

  it("rejects conflicts and transactions that predate targets", () => {
    reject(
      empty,
      [issuer, { ...issuerAdjustment, date: "2024-02-28" }],
      "invalid_date_order",
    );
    reject(
      empty,
      [issuer, { ...classAdjustment, date: "2024-02-28" }, common],
      "invalid_date_order",
    );
    reject(
      empty,
      [issuer, common, { ...plan, stock_class_ids: [common.id, common.id] }],
      "conflicting_input",
    );
    reject(
      empty,
      [issuer, issuerAdjustment, { ...issuerAdjustment, id: "duplicate-day" }],
      "conflicting_input",
    );
    reject(
      empty,
      [
        issuer,
        { ...terms, statements: [{ ...terms.statements[0], order: 2 }] },
      ],
      "conflicting_input",
    );
    reject(
      empty,
      [
        issuer,
        {
          ...preferred,
          conversion_rights: [
            {
              ...preferred.conversion_rights[0],
              converts_to_stock_class_id: preferred.id,
            },
          ],
        },
      ],
      "conflicting_input",
    );
    reject(
      empty,
      [issuer, stakeholder, { ...relationship, relationship_ended: "ADVISOR" }],
      "conflicting_input",
    );
  });

  it("rejects a v2 template that allocates less than the full grant", () => {
    const milestone = {
      order: 1,
      percentage: "0.75",
      event_condition: { event_id: "fictional-milestone" },
    };
    reject(
      empty,
      [issuer, { ...terms, statements: [milestone] }],
      "conflicting_input",
    );
  });

  it("rejects a daily schedule with a month-end vesting policy", () => {
    const statement = {
      order: 1,
      percentage: "1",
      schedule: {
        occurrences: 10,
        period: 1,
        period_type: "DAYS",
        vesting_day_of_month: "LAST_DAY_OF_MONTH",
      },
    };
    reject(
      empty,
      [issuer, { ...terms, statements: [statement] }],
      "conflicting_input",
    );
  });

  it("rejects different conversion ratios for the same explicit target", () => {
    const right = preferred.conversion_rights[0];
    const competing = {
      ...right,
      conversion_mechanism: {
        ...right.conversion_mechanism,
        ratio: { numerator: "2", denominator: "1" },
      },
    };
    const ledger = ledgerAt("1", [issuer, common]);
    reject(
      ledger,
      [{ ...preferred, conversion_rights: [right, competing] }],
      "conflicting_input",
    );
  });

  it("rejects a plan reserve replacement on a date already posted", () => {
    const ledger = ledgerAt("1", [
      issuer,
      common,
      preferred,
      plan,
      { ...planAdjustment, id: "z-existing" },
    ]);
    const replacement = {
      ...planAdjustment,
      id: "a-proposed",
      shares_reserved: "4000000",
    };
    reject(ledger, [replacement], "conflicting_input");

    const later = { ...replacement, date: "2024-03-02" };
    expect(decode(buildEquitySetupProposal(ledger, [later]).bytes)).toEqual([
      later,
    ]);
  });

  it.each([
    ["empty batch", []],
    ["non-array", issuer],
    ["invalid civil date", [{ ...issuer, formation_date: "2023-02-29" }]],
    ["numeric JS amount", [{ ...issuer, initial_shares_authorized: 10 }]],
    [
      "overspecified location",
      [
        {
          ...issuer,
          country_subdivision_of_formation: "US-DE",
          country_subdivision_name_of_formation: "Delaware",
        },
      ],
    ],
    [
      "overprecision",
      [issuer, { ...common, votes_per_share: "0.12345678901" }],
    ],
    [
      "fractional plan reserve",
      [issuer, common, { ...plan, initial_shares_reserved: "0.01" }],
    ],
    [
      "extra nested key",
      [
        issuer,
        {
          ...stakeholder,
          name: { ...stakeholder.name, nickname: "fictional" },
        },
      ],
    ],
    ["unsupported contact copy", [issuer, { ...stakeholder, tax_ids: [] }]],
    ["mixed terms versions", [issuer, { ...terms, vesting_conditions: [] }]],
    ["unknown tag", [issuer, { id: "fictional", object_type: "UNSUPPORTED" }]],
    ["oversized array", Array.from({ length: 65 }, () => issuer)],
    ["oversized text", [{ ...issuer, legal_name: "x".repeat(513) }]],
    ["invalid UTF-16", [{ ...issuer, legal_name: "\ud800" }]],
  ])("rejects %s", (_name, batch) => {
    reject(empty, batch, "invalid_input");
  });

  it("does not invoke accessors or disclose input in diagnostics", () => {
    const sample = "Fictional private setup value";
    const getter = vi.fn(() => sample);
    const item = { ...issuer };
    Object.defineProperty(item, "legal_name", { get: getter });
    const batch = [issuer];
    Object.defineProperty(batch, "0", { get: getter });
    reject(empty, [item], "invalid_input");
    reject(empty, batch, "invalid_input");
    reject(empty, new Proxy([issuer], { get: getter }), "invalid_input");
    expect(getter).not.toHaveBeenCalled();
    expect(() =>
      buildEquitySetupProposal(empty, [{ ...issuer, sample }]),
    ).toThrow(/^The Equity setup input is invalid or unsupported\.$/u);
  });
});

describe("native stock vesting terms", () => {
  it("preserves dates, daily intervals, exact amounts and edge order", () => {
    const fixed = {
      id: "rsa-fixed",
      quantity: "9007199254740993.0000000001",
      next_condition_ids: [],
      trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date: "2024-04-30" },
    };
    const daily = {
      ...installmentCondition,
      trigger: {
        ...installmentCondition.trigger,
        period: { type: "DAYS", length: 7, occurrences: 4 },
      },
    };
    const input = [
      issuer,
      {
        ...stockTerms,
        allocation_type: "FRACTIONAL",
        vesting_conditions: [
          fixed,
          { ...startCondition, next_condition_ids: [daily.id, fixed.id] },
          daily,
        ],
      },
    ];
    expect(decode(buildEquitySetupProposal(empty, input).bytes)).toEqual(input);
  });

  it.each([
    ["missing edge", { ...startCondition, next_condition_ids: ["missing"] }],
    [
      "missing relative anchor",
      {
        ...installmentCondition,
        trigger: {
          ...installmentCondition.trigger,
          relative_to_condition_id: "missing",
        },
      },
    ],
  ])("rejects a %s", (_name, changed) => {
    const input = stockTerms.vesting_conditions.map((condition) =>
      condition.id === changed.id ? changed : condition,
    );
    reject(
      empty,
      [issuer, { ...stockTerms, vesting_conditions: input }],
      "invalid_reference",
    );
  });

  it.each([
    [
      "duplicate condition ID",
      { ...installmentCondition, id: startCondition.id },
    ],
    [
      "cycle",
      { ...installmentCondition, next_condition_ids: [startCondition.id] },
    ],
    [
      "second start",
      { ...installmentCondition, trigger: startCondition.trigger },
    ],
    ["fractional fixed amount", { ...startCondition, quantity: "0.25" }],
    [
      "oversized portion",
      {
        ...installmentCondition,
        portion: { numerator: "1.0000000001", denominator: "1" },
      },
    ],
    [
      "cliff beyond the final installment",
      {
        ...installmentCondition,
        trigger: {
          ...installmentCondition.trigger,
          period: { ...monthlyPeriod, cliff_installment: 5 },
        },
      },
    ],
  ])("rejects a conflicting %s", (_name, changed) => {
    const other = "portion" in changed ? startCondition : installmentCondition;
    reject(
      empty,
      [issuer, { ...stockTerms, vesting_conditions: [changed, other] }],
      "conflicting_input",
    );
  });

  it.each([
    [
      "event trigger",
      { ...installmentCondition, trigger: { type: "VESTING_EVENT" } },
    ],
    ["oversized ID", { ...startCondition, id: "x".repeat(129) }],
    [
      "zero denominator",
      {
        ...installmentCondition,
        portion: { numerator: "1", denominator: "0" },
      },
    ],
    ["two quantity choices", { ...installmentCondition, quantity: "1" }],
  ])("rejects an unsupported %s", (_name, changed) => {
    reject(
      empty,
      [
        issuer,
        { ...stockTerms, vesting_conditions: [changed, startCondition] },
      ],
      "invalid_input",
    );
  });

  it("requires the start to precede a start-day monthly condition", () => {
    const absolute = {
      id: "rsa-absolute",
      quantity: "0",
      next_condition_ids: [],
      trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date: "2024-04-30" },
    };
    const monthly = {
      ...installmentCondition,
      trigger: {
        ...installmentCondition.trigger,
        relative_to_condition_id: absolute.id,
      },
    };
    const start = { ...startCondition, next_condition_ids: [] };
    const input = [
      issuer,
      { ...stockTerms, vesting_conditions: [monthly, start, absolute] },
    ];
    reject(empty, input, "conflicting_input");

    const linked = [
      issuer,
      {
        ...stockTerms,
        vesting_conditions: [
          monthly,
          { ...start, next_condition_ids: [absolute.id] },
          absolute,
        ],
      },
    ];
    const { bytes } = buildEquitySetupProposal(empty, linked);
    expect(decode(bytes)).toEqual(linked);
  });

  it.each(["direct", "transitive"] as const)(
    "checks the date order of %s fixed-date prerequisites",
    (path) => {
      const successorId = "rsa-fixed-successor";
      const prerequisite = {
        id: "rsa-fixed-prerequisite",
        quantity: "0",
        next_condition_ids: path === "direct" ? [successorId] : [],
        trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date: "2024-06-30" },
      };
      const intermediate = {
        id: "rsa-relative-intermediate",
        quantity: "0",
        next_condition_ids: [successorId],
        trigger: {
          type: "VESTING_SCHEDULE_RELATIVE",
          relative_to_condition_id: prerequisite.id,
          period: { type: "DAYS", length: 0, occurrences: 1 },
        },
      };
      function inputWithSuccessorDate(date: string) {
        return [
          issuer,
          {
            ...stockTerms,
            vesting_conditions: [
              {
                id: successorId,
                quantity: "0",
                next_condition_ids: [],
                trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date },
              },
              ...stockTerms.vesting_conditions,
              ...(path === "transitive" ? [intermediate] : []),
              prerequisite,
            ],
          },
        ];
      }

      reject(empty, inputWithSuccessorDate("2024-04-30"), "conflicting_input");
      for (const date of ["2024-06-30", "2024-07-31"]) {
        const input = inputWithSuccessorDate(date);
        const { bytes } = buildEquitySetupProposal(empty, input);
        expect(decode(bytes)).toEqual(input);
      }
    },
  );

  it.each([
    {
      period: { type: "DAYS", length: 20, occurrences: 2 },
      tooEarly: "2024-07-31",
      completion: "2024-08-09",
    },
    {
      period: {
        type: "MONTHS",
        length: 1,
        occurrences: 2,
        day_of_month: "31_OR_LAST_DAY_OF_MONTH",
      },
      tooEarly: "2024-08-30",
      completion: "2024-08-31",
    },
  ])(
    "requires a fixed successor to wait for all $period.type installments",
    ({ period, tooEarly, completion }) => {
      const anchor = {
        id: "rsa-fixed-anchor",
        quantity: "0",
        next_condition_ids: [],
        trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date: "2024-06-30" },
      };
      const relative = {
        id: "rsa-relative",
        quantity: "0",
        next_condition_ids: ["rsa-fixed-successor"],
        trigger: {
          type: "VESTING_SCHEDULE_RELATIVE",
          relative_to_condition_id: anchor.id,
          period,
        },
      };
      function inputWithSuccessorDate(date: string) {
        return [
          issuer,
          {
            ...stockTerms,
            vesting_conditions: [
              {
                id: "rsa-fixed-successor",
                quantity: "0",
                next_condition_ids: [],
                trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date },
              },
              relative,
              ...stockTerms.vesting_conditions,
              anchor,
            ],
          },
        ];
      }

      reject(empty, inputWithSuccessorDate(tooEarly), "conflicting_input");
      const input = inputWithSuccessorDate(completion);
      const { bytes } = buildEquitySetupProposal(empty, input);
      expect(decode(bytes)).toEqual(input);
    },
  );

  it("requires a positive remainder to be ordered with other payments", () => {
    const fixed = {
      id: "rsa-fixed",
      quantity: "1",
      next_condition_ids: [],
      trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date: "2024-04-30" },
    };
    const remainder = {
      ...installmentCondition,
      portion: { ...installmentCondition.portion, remainder: true },
    };
    const start = {
      ...startCondition,
      next_condition_ids: [fixed.id, remainder.id],
    };
    const input = [
      issuer,
      { ...stockTerms, vesting_conditions: [remainder, start, fixed] },
    ];
    reject(empty, input, "conflicting_input");

    const ordered = [
      issuer,
      {
        ...stockTerms,
        vesting_conditions: [
          remainder,
          start,
          { ...fixed, next_condition_ids: [remainder.id] },
        ],
      },
    ];
    const orderedSource = buildEquitySetupProposal(empty, ordered);
    expect(decode(orderedSource.bytes)).toEqual(ordered);

    const zeroRemainder = [
      issuer,
      {
        ...stockTerms,
        vesting_conditions: [
          {
            ...remainder,
            portion: { ...remainder.portion, numerator: "+0.000" },
          },
          start,
          fixed,
        ],
      },
    ];
    const zeroSource = buildEquitySetupProposal(empty, zeroRemainder);
    expect(decode(zeroSource.bytes)).toEqual(zeroRemainder);
  });

  it.each([
    [10_000, 999, true],
    [10_001, 1_000, false],
  ])("checks the aggregate limit at %i nominal installments", (_, last, ok) => {
    const schedules = Array.from({ length: 10 }, (_, index) => ({
      ...installmentCondition,
      id: `rsa-installments-${index}`,
      portion: { numerator: "1", denominator: "10" },
      trigger: {
        ...installmentCondition.trigger,
        period: { ...monthlyPeriod, occurrences: index === 9 ? last : 1_000 },
      },
    }));
    const start = { ...startCondition, next_condition_ids: [] };
    const input = [
      issuer,
      { ...stockTerms, vesting_conditions: [start, ...schedules] },
    ];
    if (ok) {
      const { bytes } = buildEquitySetupProposal(empty, input);
      expect(decode(bytes)).toEqual(input);
    } else {
      reject(empty, input, "conflicting_input");
    }
  });

  // These are the closest attainable products around 119,999 months.
  it.each([
    [119_997, 199, 603, true],
    [120_000, 200, 600, false],
  ])("bounds monthly duration at %i months", (_, length, occurrences, ok) => {
    const monthly = {
      ...installmentCondition,
      trigger: {
        ...installmentCondition.trigger,
        period: { ...monthlyPeriod, length, occurrences },
      },
    };
    const input = [
      issuer,
      { ...stockTerms, vesting_conditions: [startCondition, monthly] },
    ];
    if (ok) {
      const { bytes } = buildEquitySetupProposal(empty, input);
      expect(decode(bytes)).toEqual(input);
    } else {
      reject(empty, input, "conflicting_input");
    }
  });

  it("binds posted v1 terms to an RSA and replays dated restrictions", () => {
    const optionTerms = {
      ...terms,
      statements: [
        {
          order: 1,
          percentage: "1.0000000000",
          schedule: { occurrences: 2, period: 30, period_type: "DAYS" },
        },
      ],
    };
    const setup = [issuer, stakeholder, common, stockTerms, optionTerms];
    const originalSetup = structuredClone(setup);
    const source = buildEquitySetupProposal(empty, setup);
    const originalSource = source.bytes.slice();
    const exportDates = {
      as_of: "2024-07-31",
      generated_at: "2024-07-31T12:00:00Z",
    };
    function preview(
      ledger: Ledger["snapshot"],
      objects: PostingPreviewDraft["objects"],
      evidence: PostingPreviewDraft["evidence"] = [],
    ) {
      const result = previewEquityPosting(
        { ...ledger, postedEvidence: [] },
        {
          stage: "prepare",
          draft: {
            companyId,
            expectedRevision: ledger.revision,
            intent: "post_native",
            source: "native",
            objects,
            evidence,
            importContext: null,
          },
        },
        exportDates,
      );
      if (!result.ok) throw new Error(result.code);
      return result.value;
    }
    const setupRecords = decode(source.bytes);
    expect(setupRecords).toEqual(setup);
    const posted = preview(empty.snapshot, setupRecords);
    expect(posted.revision).toBe("1");
    const ledger = ledgerAt(posted.revision, setupRecords).snapshot;

    const details = {
      date: "2024-03-01",
      stakeholder_id: stakeholder.id,
      stock_class_id: common.id,
      security_law_exemptions: [],
    };
    const rsa = {
      ...details,
      kind: "rsa",
      id: "issue-rsa",
      security_id: "security-rsa",
      custom_id: "certificate-rsa",
      quantity: "+019.000",
      share_price: { amount: "0.0001000000", currency: "USD" },
      stock_legend_ids: [],
      vesting_terms_id: stockTerms.id,
    } satisfies NativeIssuanceDraft["issuances"][number];
    const option = {
      ...details,
      kind: "option",
      id: "issue-option",
      security_id: "security-option",
      custom_id: "grant-option",
      quantity: "7",
      option_grant_type: "NSO",
      exercise_price: { amount: "0.1250000000", currency: "USD" },
      early_exercisable: false,
      expiration_date: "2034-03-01",
      termination_exercise_windows: [],
      vesting_template_id: optionTerms.id,
      vesting_start_date: details.date,
    } satisfies NativeIssuanceDraft["issuances"][number];
    const start = {
      object_type: "TX_VESTING_START",
      id: "record-rsa-start",
      date: "2024-03-31",
      security_id: rsa.security_id,
      vesting_condition_id: startCondition.id,
    };
    function draftBytes(issuances: NativeIssuanceDraft["issuances"]) {
      return new TextEncoder().encode(
        JSON.stringify({
          companyId,
          revision: ledger.revision,
          issuances,
          financings: [],
        }),
      );
    }
    const inputBytes = draftBytes([rsa, option]);
    const originalBytes = inputBytes.slice();
    const originalLedger = structuredClone(ledger);
    for (const mismatch of [
      { ...rsa, vesting_terms_id: optionTerms.id },
      { ...option, vesting_template_id: stockTerms.id },
    ]) {
      expect(() =>
        buildNativeIssuanceBytes(ledger, start.date, draftBytes([mismatch])),
      ).toThrow(expect.objectContaining({ code: "invalid_references" }));
    }

    const issuanceBytes = buildNativeIssuanceBytes(
      ledger,
      start.date,
      inputBytes,
    );
    const originalIssuanceBytes = issuanceBytes.slice();
    const issuances = decode(issuanceBytes);
    expect(issuances).toMatchObject([
      {
        object_type: "TX_STOCK_ISSUANCE",
        issuance_type: "RSA",
        vesting_terms_id: stockTerms.id,
        quantity: rsa.quantity,
        share_price: rsa.share_price,
      },
      {
        object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
        vesting_template_id: optionTerms.id,
        vesting_start_date: details.date,
      },
    ]);
    const instrument = {
      document_id: "30000000-0000-4000-8000-000000000020",
      document_version_id: "30000000-0000-4000-8000-000000000021",
    };
    const consent = {
      document_id: "30000000-0000-4000-8000-000000000022",
      document_version_id: "30000000-0000-4000-8000-000000000023",
    };
    const evidence = [
      { kind: "instrument", transaction_id: rsa.id, ...instrument },
      { kind: "consent", transaction_id: rsa.id, ...consent },
    ] as const;
    const objects = [...issuances, start];
    const originalObjects = structuredClone(objects);
    const originalEvidence = structuredClone(evidence);
    const granted = preview(ledger, objects, evidence);
    expect(granted.transactionIds).toContain(start.id);
    expect(granted.objects).toContainEqual(start);
    expect(granted.evidence).toContainEqual({
      transaction_id: rsa.id,
      transaction_row_id: null,
      instrument,
      consent,
    });
    expect(granted.checks.findings).toContainEqual(
      expect.objectContaining({
        code: "restricted_stock_83b_review",
        date: rsa.date,
        subjectId: rsa.id,
        sourceIds: [rsa.id, stockTerms.id],
        calculation: {
          origin: "direct_stock",
          triggerId: rsa.id,
          securityId: rsa.security_id,
          issuedShares: "19",
          atTrigger: {
            kind: "resolved",
            vestedShares: "0",
            unvestedShares: "19",
          },
        },
      }),
    );
    expect(granted.effects.securities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: rsa.security_id,
          after: expect.objectContaining({
            vesting: {
              kind: "resolved",
              vestedShares: "0",
              unvestedShares: "19",
            },
          }),
        }),
        expect.objectContaining({
          id: option.security_id,
          after: expect.objectContaining({
            vestedShares: "3",
            unvestedShares: "4",
          }),
        }),
      ]),
    );
    const scheduleAt = (asOf: string) => {
      const table = buildCapTable(
        granted.objects,
        asOf,
        "include-available-reserves",
      );
      if (!table.ok) throw new Error(table.code);
      if (!table.value.vesting.ok) throw new Error(table.value.vesting.code);
      return table.value.vesting.value.originals[0].schedule;
    };
    expect(scheduleAt("2024-03-30")?.tranches).toEqual([]);
    expect(scheduleAt("2024-05-30")?.vestedQuantity).toBe("0");
    const cliff = scheduleAt("2024-05-31");
    expect(cliff).toMatchObject({
      termsId: stockTerms.id,
      vestedQuantity: "9",
      unvestedQuantity: "10",
    });
    const timeSource = {
      kind: "condition",
      conditionId: installmentCondition.id,
    };
    expect(cliff?.tranches).toEqual([
      { date: "2024-05-31", quantity: "9", source: timeSource },
      { date: "2024-06-30", quantity: "5", source: timeSource },
      { date: "2024-07-31", quantity: "5", source: timeSource },
    ]);
    expect(scheduleAt("2024-06-30")?.vestedQuantity).toBe("14");
    expect(scheduleAt("2024-07-31")?.unvestedQuantity).toBe("0");

    expect(setup).toEqual(originalSetup);
    expect(source.bytes).toEqual(originalSource);
    expect(inputBytes).toEqual(originalBytes);
    expect(issuanceBytes).toEqual(originalIssuanceBytes);
    expect(ledger).toEqual(originalLedger);
    expect(objects).toEqual(originalObjects);
    expect(evidence).toEqual(originalEvidence);
  });
});
