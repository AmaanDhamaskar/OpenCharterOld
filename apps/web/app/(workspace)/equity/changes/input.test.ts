import {
  decodeOcfJsonBytes,
  type PostingPreviewSnapshot,
} from "@opencharter/equity/server";
import type { OcfJsonObject } from "@opencharter/equity/validation";
import { expect, it, vi } from "vitest";
import {
  prepareNativeLifecycle,
  type NativeLifecycleDraft,
} from "../../../../lib/equity/lifecycle-builders";
import {
  includeBalanceField,
  stockChoiceKey,
  stockField,
  type StockSlot,
} from "../../../../lib/equity/successor-fields/contract";
import { changeChoices } from "./choices";
import type { ChangeKind } from "./contract";
import { readChangeInput } from "./input";

vi.mock("server-only", () => ({}));

// Approved synthetic records use the same terms as the lifecycle replay cases.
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

function form(
  kind: ChangeKind,
  source: string,
  values: Record<string, string> = {},
) {
  const data = new FormData();
  for (const [name, value] of Object.entries({
    kind,
    source: stockChoiceKey(source),
    date: second,
    evidence: '{"instrument":null,"consent":null}',
    ...values,
  }))
    data.append(name, value);
  return data;
}

function lot(
  slot: StockSlot,
  security: string,
  quantity: string,
  holder = "holder-a",
) {
  const fields = {
    id: "issue-" + security,
    security_id: security,
    custom_id: security,
    quantity,
    price: price.amount,
    currency: price.currency,
    stakeholder_id: stockChoiceKey(holder),
    stock_class_id: stockChoiceKey("common"),
  };
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      stockField(slot, key),
      value,
    ]),
  );
}

const source = stock("source", "10");
const scheduled = {
  ...stock("scheduled", "10"),
  vesting_terms_id: terms.id,
  issuance_type: "RSA",
};
const restricted = {
  ...stock("restricted", "10"),
  issuance_type: "RSA",
  vestings: [{ date: "2025-02-28", amount: "10" }],
};

function draft(data: FormData, ledger: PostingPreviewSnapshot) {
  const { companyId, revision } = ledger;
  return readChangeInput(
    data,
    changeChoices(ledger),
    { companyId, revision },
    "event",
  );
}

function prepare(ledger: PostingPreviewSnapshot, draft: NativeLifecycleDraft) {
  return prepareNativeLifecycle(
    ledger,
    dates,
    new TextEncoder().encode(JSON.stringify(draft)),
  );
}

function preview(data: FormData, ledger: PostingPreviewSnapshot) {
  const prepared = prepare(ledger, draft(data, ledger).draft);
  expect(prepared.ok).toBe(true);
  if (!prepared.ok) {
    const code =
      prepared.code === "replay_failed" ? prepared.failure.code : prepared.code;
    throw new Error(code);
  }
  const records = decodeOcfJsonBytes(prepared.bytes);
  if (!records.ok || !Array.isArray(records.value))
    throw new Error("Invalid batch");
  return { records: records.value, ...prepared.preview };
}

it("exercises options and preserves the award's unexercised balance", () => {
  const data = form("exercise", option.id, {
    quantity: "3.00",
    ...lot("result", "exercised", "3.000"),
  });
  const result = preview(data, snapshot(option));
  expect(result.records).toMatchObject([
    {
      object_type: "TX_EQUITY_COMPENSATION_EXERCISE",
      quantity: "3.00",
      resulting_security_ids: ["exercised"],
    },
    { quantity: "3.000", share_price: price },
  ]);
  expect(result.effects.securities).toMatchObject([
    { id: "exercised", before: null, after: { shares: "3" } },
    { id: "option", before: { shares: "20" }, after: { shares: "17" } },
  ]);
});

it("transfers exact shares and records a separate retained stock issuance", () => {
  const data = form("transfer", source.id, {
    quantity: "9007199254740993.00",
    ...lot("result", "recipient", "9007199254740993.000", "holder-b"),
    [includeBalanceField]: "on",
    ...lot("balance", "balance", "7.00"),
  });
  const ledger = snapshot({ ...source, quantity: "9007199254741000" });
  const result = preview(data, ledger);
  expect(result.effects.securities).toMatchObject([
    { id: "balance", after: { holderId: "holder-a", shares: "7" } },
    {
      id: "recipient",
      after: { holderId: "holder-b", shares: "9007199254740993" },
    },
    { id: "source", after: null },
  ]);
  data.set("quantity", "9007199254741001");
  expect(prepare(ledger, draft(data, ledger).draft)).toMatchObject({
    ok: false,
    code: "replay_failed",
    failure: { code: "stock_overspend" },
  });
});

it("cancels a full lot and keeps an explicit balance after a repurchase", () => {
  const cancel = preview(
    form("cancellation", source.id, {
      quantity: "10",
      reason: "Recorded retirement.",
    }),
    snapshot(source),
  );
  expect(cancel.records).toMatchObject([
    { object_type: "TX_STOCK_CANCELLATION", quantity: "10" },
  ]);
  expect(cancel.effects.securities).toMatchObject([
    { id: "source", after: null },
  ]);
  const repurchase = preview(
    form("repurchase", source.id, {
      quantity: "3.0",
      amount: price.amount,
      currency: price.currency,
      [includeBalanceField]: "on",
      ...lot("balance", "retained", "7.00"),
    }),
    snapshot(source),
  );
  expect(repurchase.records).toMatchObject([
    { object_type: "TX_STOCK_REPURCHASE", price },
    { security_id: "retained", quantity: "7.00" },
  ]);
});

it("converts a note into explicitly issued stock using its recorded trigger", () => {
  const data = form("conversion", note.id, {
    reference: stockChoiceKey("closing"),
    reason: "Recorded closing.",
    mode: "advanced",
    advanced: JSON.stringify({
      results: [stock("converted", "12.000", second)],
    }),
  });
  const result = preview(data, snapshot(note));
  expect(result.records).toMatchObject([
    { object_type: "TX_CONVERTIBLE_CONVERSION", trigger_id: "closing" },
    { security_id: "converted", quantity: "12.000" },
  ]);
  expect(result.effects.securities).toMatchObject([
    { id: "converted", after: { shares: "12" } },
    { id: "note", after: null },
  ]);
});

it("starts and accelerates vesting using the recorded conditions and quantity", () => {
  const start = preview(
    form("start", scheduled.id, { reference: stockChoiceKey("start") }),
    snapshot(terms, scheduled),
  );
  expect(start.effects.securities).toMatchObject([
    { id: "scheduled", after: { vesting: { vestedShares: "10" } } },
  ]);
  const acceleration = preview(
    form("acceleration", restricted.id, {
      quantity: "4.00",
      reason: "Recorded acceleration.",
    }),
    snapshot(restricted),
  );
  expect(acceleration.effects.securities).toMatchObject([
    {
      id: "restricted",
      after: { vesting: { vestedShares: "4", unvestedShares: "6" } },
    },
  ]);
});

it("adjusts a reserve and rejects a second change on the same date", () => {
  const data = form("reserve", "plan", {
    shares_reserved: "120.00",
    board_approval_date: first,
  });
  const ledger = snapshot(option);
  expect(preview(data, ledger).effects.plans).toMatchObject([
    {
      id: "plan",
      before: { authorizedShares: "100", availableShares: "80" },
      after: { authorizedShares: "120", availableShares: "100" },
    },
  ]);
  const prior = {
    id: "prior",
    object_type: "TX_STOCK_PLAN_POOL_ADJUSTMENT",
    date: second,
    stock_plan_id: "plan",
    shares_reserved: "110",
  };
  const sameDate = snapshot(option, prior);
  const proposed = draft(data, ledger).draft;
  expect(prepare(sameDate, proposed)).toMatchObject({
    ok: false,
    code: "duplicate_plan_adjustment",
  });
  expect(prepare({ ...sameDate, revision: "2" }, proposed)).toEqual({
    ok: false,
    code: "changed",
  });
});

it("binds distinct evidence pairs to the exact resulting issuance IDs", () => {
  const data = form("transfer", source.id, {
    quantity: "3",
    ...lot("result", "recipient", "3", "holder-b"),
    [includeBalanceField]: "on",
    ...lot("balance", "balance", "7"),
    evidence: JSON.stringify({
      instrument: { documentId: uuid(10), versionId: uuid(11), page: 0 },
      consent: null,
    }),
    successor_evidence: "on",
    "issuance.0": stockChoiceKey("issue-balance"),
    "evidence.0": JSON.stringify({
      instrument: null,
      consent: { documentId: uuid(12), versionId: uuid(13), page: 1 },
    }),
  });
  const ledger = snapshot(source);
  const parsed = draft(data, ledger);
  expect(parsed.transactionIds).toEqual([
    "event",
    "issue-recipient",
    "issue-balance",
  ]);
  const versions = parsed.evidenceChoices.map(({ instrument, consent }) => [
    instrument?.versionId,
    consent?.versionId,
  ]);
  expect(versions).toEqual([
    [uuid(11), undefined],
    [uuid(11), undefined],
    [undefined, uuid(13)],
  ]);
  data.set("issuance.0", stockChoiceKey("unrelated"));
  expect(() => draft(data, ledger)).toThrow();
  data.set("issuance.0", "issue-balance");
  expect(() => draft(data, ledger)).toThrow();
});

it("rejects substituted sources, triggers and contradictory form fields", () => {
  const duplicate = form("reserve", "plan", { shares_reserved: "10" });
  duplicate.append("shares_reserved", "20");
  const ledger = snapshot(source, note);
  for (const data of [
    duplicate,
    form("reserve", source.id, { shares_reserved: "10" }),
    form("transfer", source.id, {
      quantity: "2",
      mode: "advanced",
      advanced: JSON.stringify({
        results: [stock("invalid", "2", second, "holder-b")],
        security_id: "other",
      }),
    }),
    form("conversion", note.id, {
      reference: stockChoiceKey("missing"),
      mode: "advanced",
      advanced: JSON.stringify({
        results: [stock("invalid", "2", second, "holder-b")],
      }),
    }),
  ]) {
    expect(() => draft(data, ledger)).toThrow();
  }
});
