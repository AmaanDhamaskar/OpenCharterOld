import { buildOcfIndex, decodeOcfJsonBytes } from "@opencharter/equity/server";
import { validateOcfObject } from "@opencharter/equity/validation";
import { describe, expect, it, vi } from "vitest";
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
    [
      "unsupported terms version",
      [issuer, { ...terms, vesting_conditions: [] }],
    ],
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
