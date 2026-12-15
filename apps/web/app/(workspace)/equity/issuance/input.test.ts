import { validateOcfObject } from "@opencharter/equity/validation";
import { expect, it, vi } from "vitest";
import { buildNativeIssuanceBytes } from "../../../../lib/equity/issuance-builders";
import { dashboardFixture } from "../../../../e2e/equity-dashboard-fixture";
import { issuanceChoices } from "./choices";
import type { IssuanceChoices, IssuanceKind } from "./contract";
import { readIssuanceInput } from "./input";

vi.mock("server-only", () => ({}));

const companyId = "00000000-0000-4000-8000-000000000001";
const ids = {
  issuance: "proposed-issuance",
  security: "proposed-security",
  financing: "proposed-financing",
};
const issuedOn = "2020-02-29";
const [issuer, common, preferred, holderA, holderB] = dashboardFixture.objects;
type Ledger = Parameters<typeof buildNativeIssuanceBytes>[0];
const records: Ledger["objects"][number]["payload"][] = [
  issuer,
  { ...common, initial_shares_authorized: "UNLIMITED" },
  preferred,
  holderA,
  holderB,
  {
    object_type: "VESTING_TERMS",
    id: "conditions-v1",
    name: "Fictional conditions",
    description: "A separate event begins the schedule.",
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
  {
    object_type: "VESTING_TERMS",
    id: "template-v2",
    statements: [
      {
        order: 1,
        percentage: "1",
        schedule: { occurrences: 1, period: 1, period_type: "DAYS" },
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
const choices: IssuanceChoices = {
  holders: [
    { id: holderA.id, value: "3", label: "Fictional holder" },
    { id: holderB.id, value: "4", label: "Fictional holder" },
  ],
  classes: [
    { id: common.id, value: "1", label: "Common", classType: "COMMON" },
    {
      id: preferred.id,
      value: "2",
      label: "Preferred",
      classType: "PREFERRED",
    },
  ],
  plans: [],
  conditions: [
    { id: "conditions-v1", value: "31", label: "Fictional vesting" },
  ],
  templates: [{ id: "template-v2", value: "32", label: "Fictional vesting" }],
  legends: [],
  priorIssuances: [],
};

function stockForm() {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    holder: "4",
    stockClass: "1",
    customId: "Fictional reference",
    quantity: "9007199254740993.0000000000",
    shareAmount: "0.0000000001",
    shareCurrency: "USD",
    date: issuedOn,
    consideration: "Clause one\r\nClause two",
    evidence: '{"instrument":null,"consent":null}',
  })) {
    form.set(key, value);
  }
  return form;
}

function buildFromForm(
  kind: IssuanceKind,
  form: FormData,
  ledger = makeLedger(),
  available = choices,
) {
  const { issuance, financing } = readIssuanceInput(kind, form, available, ids);
  const source = buildNativeIssuanceBytes(
    ledger,
    "2020-03-01",
    new TextEncoder().encode(
      JSON.stringify({
        companyId,
        revision: "1",
        issuances: issuance ? [issuance] : [],
        financings: financing ? [financing] : [],
      }),
    ),
  );
  const proposed: unknown[] = JSON.parse(new TextDecoder().decode(source));
  expect(proposed.every((record) => validateOcfObject(record).ok)).toBe(true);
  return proposed;
}

it("resolves row identities and builds official issuance records", () => {
  const form = stockForm();
  form.set("recordFinancing", "yes");
  form.set("financingName", "Fictional completed financing");
  form.set("financingDate", "2020-03-01");
  form.set("exemptionCount", "1");
  form.set("exemption.0.jurisdiction", "Fictional jurisdiction");
  form.set("exemption.0.description", "First line\r\nSecond line");
  const records = buildFromForm("common", form);
  expect(records).toMatchObject([
    {
      id: ids.issuance,
      object_type: "TX_STOCK_ISSUANCE",
      stakeholder_id: holderB.id,
      stock_class_id: common.id,
      share_price: { amount: "0.0000000001", currency: "USD" },
      quantity: "9007199254740993.0000000000",
      consideration_text: "Clause one\nClause two",
      security_law_exemptions: [
        {
          jurisdiction: "Fictional jurisdiction",
          description: "First line\nSecond line",
        },
      ],
    },
    {
      id: ids.financing,
      object_type: "FINANCING",
      issuance_ids: [ids.issuance],
    },
  ]);
});

it.each([
  ["holder", holderB.id],
  ["stockClass", "2"],
  ["date", "2023-02-29"],
  ["shareAmount", "1e-10"],
  ["costBasisAmount", "0.0100000000"],
  ["costBasisCurrency", "USD"],
  ["foundersStock", "RSA"],
  ["conditions", "32"],
  ["recordFinancing", "unsafe"],
  ["exemptionCount", "33"],
  ["exemption.0.description", "Unselected exemption"],
  ["priorIssuance", "some-other-company-issuance"],
  ["evidence", '{"instrument":null,"consent":null,"untrusted":true}'],
])("denies a forged or invalid %s", (field, value) => {
  const form = stockForm();
  form.set(field, value);
  expect(() => readIssuanceInput("common", form, choices, ids)).toThrow();
});

it("rejects duplicate fields even when the first choice is authorized", () => {
  const form = stockForm();
  form.append("holder", "3");
  expect(() => readIssuanceInput("common", form, choices, ids)).toThrow();
});

it("keeps option templates and restricted stock conditions distinct", () => {
  const restricted = stockForm();
  restricted.set("conditions", "31");
  expect(buildFromForm("rsa", restricted)).toMatchObject([
    { issuance_type: "RSA", vesting_terms_id: "conditions-v1" },
  ]);
  restricted.set("conditions", "32");
  expect(() => readIssuanceInput("rsa", restricted, choices, ids)).toThrow();

  const option = stockForm();
  option.delete("shareAmount");
  option.delete("shareCurrency");
  option.set("grantType", "NSO");
  option.set("earlyExercise", "no");
  option.set("exerciseAmount", "0.1234567890");
  option.set("exerciseCurrency", "USD");
  option.set("vesting", "v2");
  option.set("template", "32");
  option.set("vestingStart", issuedOn);
  option.set("INVOLUNTARY_DEATHPeriod", "12");
  option.set("INVOLUNTARY_DEATHUnit", "MONTHS");
  expect(buildFromForm("option", option)).toMatchObject([
    {
      object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
      vesting_template_id: "template-v2",
      vesting_start_date: issuedOn,
      termination_exercise_windows: [
        { reason: "INVOLUNTARY_DEATH", period: 12, period_type: "MONTHS" },
      ],
    },
  ]);
  option.set("template", "31");
  expect(() => readIssuanceInput("option", option, choices, ids)).toThrow();
});

it.each([
  ["common", "1"],
  ["preferred", "2"],
] as const)("preserves optional recorded terms on %s stock", (kind, row) => {
  const form = stockForm();
  form.set("stockClass", row);
  form.set("quantity", "20");
  form.set("costBasisAmount", "0.0000000100");
  form.set("costBasisCurrency", "USD");
  form.set("foundersStock", "yes");
  form.set("conditions", "31");

  expect(buildFromForm(kind, form)).toMatchObject([
    {
      object_type: "TX_STOCK_ISSUANCE",
      cost_basis: { amount: "0.0000000100", currency: "USD" },
      issuance_type: "FOUNDERS_STOCK",
      vesting_terms_id: "conditions-v1",
    },
  ]);
});

const planClasses: Record<string, string | string[]>[] = [
  { stock_class_id: common.id },
  { stock_class_ids: [common.id] },
];

it.each(planClasses)("keeps the posted stock plan link with %j", (classes) => {
  const plan = {
    object_type: "STOCK_PLAN",
    id: "fictional-imported-plan",
    plan_name: "Fictional option plan",
    initial_shares_reserved: "1000",
    board_approval_date: "2020-01-01",
    ...classes,
  };
  expect(validateOcfObject(plan).ok).toBe(true);
  const ledger = makeLedger([...records, plan]);
  const available = issuanceChoices(ledger);
  const [planChoice] = available.plans;
  if (!planChoice) throw new Error("The posted plan is missing.");
  expect(planChoice.classIds).toEqual([common.id]);

  const form = stockForm();
  form.delete("shareAmount");
  form.delete("shareCurrency");
  form.set("quantity", "20");
  form.set("grantType", "NSO");
  form.set("earlyExercise", "no");
  form.set("exerciseAmount", "0.1234567890");
  form.set("exerciseCurrency", "USD");
  form.set("plan", planChoice.value);

  expect(buildFromForm("option", form, ledger, available)).toMatchObject([
    {
      object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
      stock_plan_id: plan.id,
    },
  ]);
});

it("links the same posted stock issuance to a subsequent financing", () => {
  const { issuanceA, issuanceB, financing } = dashboardFixture;
  const ledger = makeLedger([...records, issuanceA, issuanceB, financing]);
  const available = issuanceChoices(ledger);
  const choice = available.priorIssuances.find(({ id }) => id === issuanceA.id);
  if (!choice) throw new Error("The posted issuance is missing.");
  const form = new FormData();
  form.set("financingName", "Fictional subsequent financing");
  form.set("financingDate", "2020-03-01");
  form.set("priorIssuance", choice.value);

  expect(buildFromForm("financing", form, ledger, available)).toEqual([
    {
      id: ids.financing,
      date: "2020-03-01",
      name: "Fictional subsequent financing",
      object_type: "FINANCING",
      issuance_ids: [issuanceA.id],
    },
  ]);
});

it("binds preferred stock and warrants to the chosen class", () => {
  const form = stockForm();
  form.set("stockClass", "2");
  form.set("quantity", "20");
  expect(buildFromForm("preferred", form)).toMatchObject([
    { object_type: "TX_STOCK_ISSUANCE", stock_class_id: preferred.id },
  ]);

  form.delete("shareAmount");
  form.delete("shareCurrency");
  form.set("purchaseAmount", "0.1234567890");
  form.set("purchaseCurrency", "USD");
  form.set("exerciseAmount", "0.2345678901");
  form.set("exerciseCurrency", "USD");
  form.set("warrantTrigger", "ELECTIVE_IN_RANGE");
  form.set("exerciseStart", "2020-03-01");
  form.set("exerciseEnd", "2021-02-28");
  expect(buildFromForm("warrant", form)).toMatchObject([
    {
      object_type: "TX_WARRANT_ISSUANCE",
      purchase_price: { amount: "0.1234567890", currency: "USD" },
      exercise_price: { amount: "0.2345678901", currency: "USD" },
      exercise_triggers: [
        {
          type: "ELECTIVE_IN_RANGE",
          start_date: "2020-03-01",
          end_date: "2021-02-28",
          conversion_right: { converts_to_stock_class_id: preferred.id },
        },
      ],
    },
  ]);
});

it.each(["safe", "note"] as const)("builds the %s from form terms", (kind) => {
  const form = new FormData();
  const fields = {
    holder: "4",
    customId: "Fictional convertible",
    date: issuedOn,
    evidence: '{"instrument":null,"consent":null}',
    "convertible.kind": kind,
    "convertible.amount": "250000.0000",
    "convertible.currency": "USD",
    "convertible.seniority": "1",
    "convertible.rights": "1",
    "convertible.right.0.trigger": "AUTOMATIC_ON_CONDITION",
    "convertible.right.0.condition": "First clause\r\nSecond clause",
    "convertible.right.0.target": "future",
    ...(kind === "safe"
      ? {
          "convertible.right.0.mfn": "no",
          "convertible.right.0.cap": "10000000",
          "convertible.right.0.timing": "POST_MONEY",
        }
      : {
          "convertible.right.0.periods": "1",
          "convertible.right.0.rate.0.rate": "0.061250",
          "convertible.right.0.rate.0.start": issuedOn,
          "convertible.right.0.dayCount": "ACTUAL_365",
          "convertible.right.0.payout": "DEFERRED",
          "convertible.right.0.accrual": "DAILY",
          "convertible.right.0.compounding": "SIMPLE",
        }),
  };
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) form.set(name, value);
  }
  expect(buildFromForm(kind, form)).toMatchObject([
    {
      object_type: "TX_CONVERTIBLE_ISSUANCE",
      convertible_type: kind.toUpperCase(),
      investment_amount: { amount: "250000.0000", currency: "USD" },
      conversion_triggers: [
        { trigger_condition: "First clause\nSecond clause" },
      ],
    },
  ]);
});
