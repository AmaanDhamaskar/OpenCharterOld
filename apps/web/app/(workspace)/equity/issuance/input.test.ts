import { validateOcfObject } from "@opencharter/equity/validation";
import { expect, it, vi } from "vitest";
import { buildNativeIssuanceBytes } from "../../../../lib/equity/issuance-builders";
import { dashboardFixture } from "../../../../e2e/equity-dashboard-fixture";
import type { IssuanceChoices } from "./contract";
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
const ledger = {
  companyId,
  revision: "1",
  objects: [issuer, common, preferred, holderA, holderB].map(
    (payload, index) => ({
      id: String(index),
      company_id: companyId,
      ledger_revision: "1",
      position: index,
      ocf_id: payload.id,
      object_type: payload.object_type,
      source: "native" as const,
      payload,
    }),
  ),
};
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
  conditions: [],
  templates: [],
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

it("resolves row identities and builds official issuance records", () => {
  const form = stockForm();
  form.set("recordFinancing", "yes");
  form.set("financingName", "Fictional completed financing");
  form.set("financingDate", "2020-03-01");
  const { issuance, financing } = readIssuanceInput(
    "common",
    form,
    choices,
    ids,
  );
  const draft = {
    companyId,
    revision: "1",
    issuances: [issuance],
    financings: [financing],
  };
  const source = buildNativeIssuanceBytes(
    ledger,
    "2020-03-01",
    new TextEncoder().encode(JSON.stringify(draft)),
  );
  const records: unknown[] = JSON.parse(new TextDecoder().decode(source));
  expect(records).toMatchObject([
    {
      id: ids.issuance,
      object_type: "TX_STOCK_ISSUANCE",
      stakeholder_id: holderB.id,
      stock_class_id: common.id,
      share_price: { amount: "0.0000000001", currency: "USD" },
      quantity: "9007199254740993.0000000000",
      consideration_text: "Clause one\nClause two",
    },
    {
      id: ids.financing,
      object_type: "FINANCING",
      issuance_ids: [ids.issuance],
    },
  ]);
  expect(records.every((record) => validateOcfObject(record).ok)).toBe(true);
});

it.each([
  ["holder", holderB.id],
  ["stockClass", "2"],
  ["date", "2023-02-29"],
  ["shareAmount", "1e-10"],
  ["recordFinancing", "unsafe"],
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
  const vestingChoices = {
    ...choices,
    conditions: [
      { id: "conditions-v1", value: "31", label: "Fictional vesting" },
    ],
    templates: [{ id: "template-v2", value: "32", label: "Fictional vesting" }],
  };
  const restricted = stockForm();
  restricted.set("conditions", "31");
  expect(
    readIssuanceInput("rsa", restricted, vestingChoices, ids).issuance,
  ).toMatchObject({ kind: "rsa", vesting_terms_id: "conditions-v1" });
  restricted.set("conditions", "32");
  expect(() =>
    readIssuanceInput("rsa", restricted, vestingChoices, ids),
  ).toThrow();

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
  expect(
    readIssuanceInput("option", option, vestingChoices, ids).issuance,
  ).toMatchObject({
    kind: "option",
    vesting_template_id: "template-v2",
    vesting_start_date: issuedOn,
    termination_exercise_windows: [
      { reason: "INVOLUNTARY_DEATH", period: 12, period_type: "MONTHS" },
    ],
  });
  option.set("template", "31");
  expect(() =>
    readIssuanceInput("option", option, vestingChoices, ids),
  ).toThrow();
});

it("binds preferred stock and warrants to the chosen class", () => {
  const form = stockForm();
  form.set("stockClass", "2");
  expect(
    readIssuanceInput("preferred", form, choices, ids).issuance,
  ).toMatchObject({
    kind: "preferred",
    stock_class_id: preferred.id,
  });

  form.delete("shareAmount");
  form.delete("shareCurrency");
  form.set("purchaseAmount", "0.1234567890");
  form.set("purchaseCurrency", "USD");
  form.set("exerciseAmount", "0.2345678901");
  form.set("exerciseCurrency", "USD");
  form.set("warrantTrigger", "ELECTIVE_IN_RANGE");
  form.set("exerciseStart", "2020-03-01");
  form.set("exerciseEnd", "2021-02-28");
  expect(
    readIssuanceInput("warrant", form, choices, ids).issuance,
  ).toMatchObject({
    kind: "warrant",
    stock_class_id: preferred.id,
    purchase_price: { amount: "0.1234567890", currency: "USD" },
    exercise_price: { amount: "0.2345678901", currency: "USD" },
    exercise_trigger: {
      type: "ELECTIVE_IN_RANGE",
      start_date: "2020-03-01",
      end_date: "2021-02-28",
    },
  });
});
