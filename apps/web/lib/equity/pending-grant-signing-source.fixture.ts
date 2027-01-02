import type { NativeIssuanceDraft } from "./issuance-builders";
import type { preparePendingGrantSigningSource } from "./pending-grant-signing-source";

export type Context = Parameters<typeof preparePendingGrantSigningSource>[1];
type Snapshot = Context["current"]["snapshot"];
type Payload = Snapshot["objects"][number]["payload"];
type Issuance = NativeIssuanceDraft["issuances"][number];

const uuid = (n: number) =>
  "00000000-0000-4000-8000-" + n.toString(16).padStart(12, "0");
const companyId = uuid(1);
const cutoff = "2024-03-01T10:10:11.123456Z";
const actor: Context["original"]["selection"] = {
  companyId,
  userId: uuid(2),
  membershipId: uuid(3),
  membershipUpdatedAt: "2024-02-29T00:00:00.987654+00:00",
  role: "admin",
  workspaceScopes: [],
  revision: "1",
};

const issuer = {
  id: "émission-issuer",
  object_type: "ISSUER",
  legal_name: "Fictional Grant Issuer",
  formation_date: "2024-01-01",
  country_of_formation: "US",
};
const holder = {
  id: "持株者",
  object_type: "STAKEHOLDER",
  stakeholder_type: "INDIVIDUAL",
  name: { legal_name: "Fictional Original Holder" },
};
const records: Payload[] = [
  issuer,
  holder,
  {
    id: "common",
    object_type: "STOCK_CLASS",
    name: "Fictional Common",
    class_type: "COMMON",
    default_id_prefix: "C-",
    initial_shares_authorized: "10000",
    votes_per_share: "1",
    seniority: "1",
  },
  {
    id: "plan",
    object_type: "STOCK_PLAN",
    plan_name: "Fictional Plan",
    stock_class_ids: ["common"],
    initial_shares_reserved: "1000",
  },
  {
    id: "cliff",
    object_type: "VESTING_TERMS",
    name: "Fictional Cliff",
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

const terms = {
  id: "octroi-🚀",
  security_id: "増資-security",
  custom_id: "certificate",
  date: "2024-02-29",
  stakeholder_id: holder.id,
  stock_class_id: "common",
  security_law_exemptions: [],
  vesting_terms_id: "cliff",
  quantity: "20.0000",
};
const option = {
  ...terms,
  kind: "option",
  stock_plan_id: "plan",
  option_grant_type: "NSO",
  exercise_price: { amount: "0.1250000000", currency: "USD" },
  early_exercisable: false,
  expiration_date: "2034-02-28",
  termination_exercise_windows: [
    { reason: "INVOLUNTARY_DEATH", period: 12, period_type: "MONTHS" },
  ],
} satisfies Issuance;
const rsa = {
  ...terms,
  kind: "rsa",
  share_price: { amount: "0.0000", currency: "USD" },
  stock_legend_ids: [],
} satisfies Issuance;

function snapshot(payloads: readonly Payload[]): Snapshot {
  const objects: Snapshot["objects"] = payloads.map((payload, index) => ({
    id: uuid(100 + index),
    company_id: companyId,
    ledger_revision: "1",
    position: index + 1,
    source: "native",
    ocf_id: payload.id,
    object_type: payload.object_type,
    payload: structuredClone(payload),
  }));
  return {
    companyId,
    revision: "1",
    objects,
    postedEvidence: objects
      .filter((row) => row.object_type.startsWith("TX_"))
      .map((row) => ({
        transaction_id: row.ocf_id,
        transaction_row_id: row.id,
        instrument: null,
        consent: null,
      })),
  };
}

function encode(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value));
}

function draft(issuances: unknown[], financings: unknown[] = []) {
  return encode({ companyId, revision: "1", issuances, financings });
}

function fixture(
  issuance: Issuance = option,
  retained: readonly Payload[] = records,
) {
  const instrument = { document_id: uuid(20), document_version_id: uuid(21) };
  const consent = { document_id: uuid(22), document_version_id: uuid(23) };
  const evidence = [
    { ...instrument, kind: "instrument", transaction_id: issuance.id },
    { ...consent, kind: "consent", transaction_id: issuance.id },
  ];
  const catalog = {
    company_id: companyId,
    workspace_scope: "equity",
    privileged: false,
  } as const;
  const sources: Context["original"]["sources"] = [
    { ...instrument, ...catalog, kind: "instrument" },
    { ...consent, ...catalog, kind: "consent" },
  ];
  const request = {
    action: "prepare_pending_grant_signing_source",
    companyId,
    grantId: uuid(4),
    grantRevisionId: uuid(5),
    grantRevisionNumber: 2,
    proposer: structuredClone(actor),
    cutoff,
    draftBytes: draft([issuance]),
    evidence,
  };
  const context: Context = {
    cutoff,
    original: {
      selection: structuredClone(actor),
      sources: structuredClone(sources),
    },
    current: {
      selection: structuredClone(actor),
      sources: structuredClone(sources),
      snapshot: snapshot(retained),
    },
  };
  return { request, context };
}

export {
  actor,
  cutoff,
  draft,
  encode,
  fixture,
  holder,
  issuer,
  option,
  records,
  rsa,
  snapshot,
  terms,
  uuid,
};
