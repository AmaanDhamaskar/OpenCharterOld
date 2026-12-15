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
