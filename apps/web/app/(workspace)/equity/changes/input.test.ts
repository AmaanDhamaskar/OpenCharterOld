import { expect, it, vi } from "vitest";
import { stockChoiceKey } from "../../../../lib/equity/successor-fields/contract";
import { changeChoices } from "./choices";
import type { ChangeKind } from "./contract";
import { readChangeInput } from "./input";

vi.mock("server-only", () => ({}));

const target = {
  companyId: "00000000-0000-4000-8000-000000000001",
  revision: "1",
};
const date = "2024-03-01";
const settlement = {
  trigger_id: "settlement",
};
const objects = [
  {
    id: "stock",
    object_type: "TX_STOCK_ISSUANCE",
    security_id: "stock-cert",
    vesting_terms_id: "vesting",
  },
  {
    id: "award",
    object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
    security_id: "award-cert",
  },
  {
    id: "warrant",
    object_type: "TX_WARRANT_ISSUANCE",
    security_id: "warrant-cert",
    exercise_triggers: [settlement],
  },
  {
    id: "note",
    object_type: "TX_CONVERTIBLE_ISSUANCE",
    security_id: "note-cert",
    conversion_triggers: [settlement],
  },
  {
    id: "vesting",
    object_type: "VESTING_TERMS",
    vesting_conditions: [{ id: "start" }],
  },
  { id: "plan", object_type: "STOCK_PLAN" },
  {
    id: "holder",
    object_type: "STAKEHOLDER",
    name: { legal_name: "Fictional holder" },
  },
  { id: "common", object_type: "STOCK_CLASS" },
].map((payload, index) => ({
  id: String(index),
  company_id: target.companyId,
  ocf_id: payload.id,
  ledger_revision: "1",
  source: "native" as const,
  position: index + 1,
  object_type: payload.object_type,
  payload,
}));
const choices = changeChoices({ ...target, objects });

function form(
  kind: ChangeKind,
  source: string,
  values: Record<string, string>,
) {
  const data = new FormData();
  for (const [name, value] of Object.entries({
    kind,
    source: stockChoiceKey(source),
    date,
    evidence: '{"instrument":null,"consent":null}',
    ...values,
  }))
    data.append(name, value);
  return data;
}

const result = {
  id: "result-object",
  security_id: "result-security",
  stakeholder_id: "holder",
  stock_class_id: "common",
  security_law_exemptions: [],
  stock_legend_ids: [],
  custom_id: "C-101",
  quantity: "9007199254740993.000",
  share_price: { amount: "0.1250000000", currency: "USD" },
  object_type: "TX_STOCK_ISSUANCE",
  date,
};
const advanced = {
  mode: "advanced",
  advanced: JSON.stringify({ results: [result] }),
};

it.each([
  {
    kind: "exercise",
    source: "award",
    values: { ...advanced, quantity: "3.00" },
    type: "TX_EQUITY_COMPENSATION_EXERCISE",
  },
  {
    kind: "exercise",
    source: "warrant",
    values: { ...advanced, reference: stockChoiceKey("settlement") },
    type: "TX_WARRANT_EXERCISE",
  },
  {
    kind: "transfer",
    source: "stock",
    values: { ...advanced, quantity: result.quantity },
    type: "TX_STOCK_TRANSFER",
  },
  {
    kind: "cancellation",
    source: "stock",
    values: { quantity: "2", reason: "Recorded cancellation." },
    type: "TX_STOCK_CANCELLATION",
  },
  {
    kind: "repurchase",
    source: "stock",
    values: { quantity: "2", amount: "0.1250000000", currency: "USD" },
    type: "TX_STOCK_REPURCHASE",
  },
  {
    kind: "conversion",
    source: "note",
    values: {
      ...advanced,
      reference: stockChoiceKey("settlement"),
      reason: "Recorded conversion.",
    },
    type: "TX_CONVERTIBLE_CONVERSION",
  },
  {
    kind: "start",
    source: "stock",
    values: { reference: stockChoiceKey("start") },
    type: "TX_VESTING_START",
  },
  {
    kind: "acceleration",
    source: "stock",
    values: { quantity: "2.00", reason: "Recorded acceleration." },
    type: "TX_VESTING_ACCELERATION",
  },
  {
    kind: "reserve",
    source: "plan",
    values: { shares_reserved: "100.000", board_approval_date: date },
    type: "TX_STOCK_PLAN_POOL_ADJUSTMENT",
  },
] as const)(
  "constructs $type from the selected source",
  ({ kind, source, values, type }) => {
    const input = readChangeInput(
      form(kind, source, values),
      choices,
      target,
      "event",
    );
    expect(input.draft.events).toMatchObject([{ object_type: type, date }]);
    expect(input.transactionIds).toEqual(["event"]);
  },
);

it("preserves exact amounts and opts in to successor evidence", () => {
  const data = form("transfer", "stock", {
    ...advanced,
    quantity: result.quantity,
    successor_evidence: "on",
  });
  const input = readChangeInput(data, choices, target, "event");
  expect(input.transactionIds).toEqual(["event", result.id]);
  expect(input.draft.events).toMatchObject([
    { security_id: "stock-cert", quantity: result.quantity, results: [result] },
  ]);
});

it("rejects substituted sources, triggers and tampered fields", () => {
  const duplicate = form("reserve", "plan", { shares_reserved: "10" });
  duplicate.append("shares_reserved", "20");
  for (const data of [
    duplicate,
    form("reserve", "stock", { shares_reserved: "10" }),
    form("exercise", "warrant", {
      ...advanced,
      reference: stockChoiceKey("missing"),
    }),
    form("conversion", "note", {
      ...advanced,
      reference: stockChoiceKey("settlement"),
      reason: "Recorded conversion.",
      advanced: JSON.stringify({ results: [result], security_id: "other" }),
    }),
    form("transfer", "stock", {
      ...advanced,
      quantity: "2",
      advanced: JSON.stringify({
        results: [{ ...result, date: "2024-03-02" }],
      }),
    }),
  ]) {
    expect(() => readChangeInput(data, choices, target, "event")).toThrow();
  }
});
