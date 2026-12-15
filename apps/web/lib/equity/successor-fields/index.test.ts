import {
  decodeOcfJsonBytes,
  type PostingPreviewSnapshot,
} from "@opencharter/equity/server";
import type { OcfJsonObject } from "@opencharter/equity/validation";
import { expect, it, vi } from "vitest";
import { prepareNativeLifecycle } from "../lifecycle-builders";
import {
  includeBalanceField,
  stockChoiceKey,
  stockField,
  stockLegendField,
  type StockSlot,
  type SuccessorFieldsContext,
} from "./contract";
import { parseSuccessorFields } from "./index";

vi.mock("server-only", () => ({}));

const eventDate = "2024-02-29";
const holderId = "holder\r\nB\u202e";
const classId = 'class  "< common';
const legendId = 'legend "%22"\r\nA\u202e';
const plainLegendId = "legend-a";
const context: SuccessorFieldsContext = {
  eventDate,
  includeResult: true,
  allowBalance: true,
  choices: {
    holders: [
      { id: "holder-a", label: "Fictional holder" },
      { id: holderId, label: "Fictional holder" },
    ],
    classes: [
      { id: 'class "< common', label: "Fictional Common" },
      { id: classId, label: "Fictional Common" },
    ],
    legends: [
      { id: plainLegendId, label: "Fictional legend" },
      { id: legendId, label: "Fictional legend" },
    ],
    plans: [{ id: "plan", label: "Fictional plan" }],
    vestingTerms: [{ id: "terms", label: "Fictional vesting terms" }],
  },
};

const quantity = "9007199254740993.000";
const price = "1.9876543210";
const fault = { ok: false, code: "invalid_stock_fields" };
const resultField = (name: string) => stockField("result", name);

function setIssuance(form: FormData, slot: StockSlot) {
  const fields = {
    id: slot + "-issuance",
    security_id: slot + "-security",
    custom_id: slot + "-certificate",
    stakeholder_id: stockChoiceKey(slot === "result" ? holderId : "holder-a"),
    stock_class_id: stockChoiceKey(classId),
    quantity: slot === "result" ? quantity : "7.00",
    price,
    currency: "USD",
  };
  for (const [key, value] of Object.entries(fields))
    form.set(stockField(slot, key), value);
}

function formWithResult() {
  const form = new FormData();
  setIssuance(form, "result");
  return form;
}

it("preserves stock fields and metadata through multipart", async () => {
  const form = formWithResult();
  form.set(stockLegendField("result", plainLegendId), "on");
  form.set(stockLegendField("result", legendId), "on");
  form.set(resultField("stock_plan_id"), stockChoiceKey("plan"));
  form.set(resultField("vesting_terms_id"), stockChoiceKey("terms"));
  form.set(resultField("issuance_type"), "RSA");
  form.set(resultField("exemption.0.jurisdiction"), "US");
  form.set(resultField("exemption.0.description"), " Fictional exemption ");
  form.set(resultField("exemption.1.jurisdiction"), "Fictional jurisdiction");
  const description = "Second exemption\nContinued on its own line".padEnd(
    4096,
    "x",
  );
  form.set(resultField("exemption.1.description"), description);
  form.set(includeBalanceField, "on");
  setIssuance(form, "balance");
  form.set(stockLegendField("balance", plainLegendId), "on");

  const request = new Request("https://example.invalid/", {
    method: "POST",
    body: form,
  });
  expect(request.headers.get("content-type")).toMatch(
    /^multipart\/form-data; boundary=/,
  );
  const submitted = await request.formData();
  expect(submitted.get(stockLegendField("result", plainLegendId))).toBe("on");
  expect(submitted.get(stockLegendField("result", legendId))).toBe("on");
  expect(submitted.get(resultField("exemption.1.description"))).toBe(
    description.replace("\n", "\r\n"),
  );
  expect(parseSuccessorFields(submitted, context)).toEqual({
    ok: true,
    result: {
      object_type: "TX_STOCK_ISSUANCE",
      id: "result-issuance",
      security_id: "result-security",
      custom_id: "result-certificate",
      date: eventDate,
      stakeholder_id: holderId,
      stock_class_id: classId,
      stock_plan_id: "plan",
      vesting_terms_id: "terms",
      issuance_type: "RSA",
      quantity,
      share_price: { amount: price, currency: "USD" },
      stock_legend_ids: [plainLegendId, legendId],
      security_law_exemptions: [
        { jurisdiction: "US", description: " Fictional exemption " },
        {
          jurisdiction: "Fictional jurisdiction",
          description,
        },
      ],
    },
    balance: {
      object_type: "TX_STOCK_ISSUANCE",
      id: "balance-issuance",
      security_id: "balance-security",
      custom_id: "balance-certificate",
      date: eventDate,
      stakeholder_id: "holder-a",
      stock_class_id: classId,
      quantity: "7.00",
      share_price: { amount: price, currency: "USD" },
      stock_legend_ids: [plainLegendId],
      security_law_exemptions: [],
    },
  });
});

it("allows result-only, balance-only and no balance when the event permits it", () => {
  expect(
    parseSuccessorFields(formWithResult(), { ...context, allowBalance: false }),
  ).toMatchObject({
    ok: true,
    balance: undefined,
  });
  const balanceOnly = { ...context, includeResult: false };
  expect(parseSuccessorFields(new FormData(), balanceOnly)).toEqual({
    ok: true,
    result: undefined,
    balance: undefined,
  });
  const form = new FormData();
  form.set(includeBalanceField, "on");
  setIssuance(form, "balance");
  expect(parseSuccessorFields(form, balanceOnly)).toMatchObject({
    ok: true,
    result: undefined,
    balance: { date: eventDate, quantity: "7.00" },
  });
  expect(
    parseSuccessorFields(form, { ...balanceOnly, allowBalance: false }),
  ).toEqual(fault);
  setIssuance(form, "result");
  expect(parseSuccessorFields(form, balanceOnly)).toEqual(fault);
  form.delete(includeBalanceField);
  expect(parseSuccessorFields(form, context)).toEqual(fault);
});

it.each([
  ["id", "result-security"],
  ["id", "invalid\u0000id"],
  ["id", "a".repeat(257)],
  ["security_id", ""],
  ["custom_id", " leading-space"],
  ["stakeholder_id", stockChoiceKey("unknown-holder")],
  ["stock_class_id", classId],
  ["stock_plan_id", stockChoiceKey("unknown-plan")],
  ["vesting_terms_id", stockChoiceKey("unknown-terms")],
  ["issuance_type", "UNKNOWN"],
  ["quantity", "0"],
  ["quantity", "1.1"],
  ["quantity", "1e6"],
  ["quantity", "1\n"],
  ["price", "0.00000000001"],
  ["price", "-1"],
  ["currency", "usd"],
  ["currency", "USD\n"],
  ["date", "2024-03-01"],
  ["object_type", "TX_CONVERTIBLE_ISSUANCE"],
  ["__proto__", "{}"],
  ["exemption.0.description", "Incomplete"],
  ["exemption.32.description", "Out of range"],
])("rejects malformed or unauthorized %s fields", (key, value) => {
  const form = formWithResult();
  form.set(resultField(key), value);
  expect(parseSuccessorFields(form, context)).toEqual(fault);
});

it.each([
  ["unknown-legend", "on"],
  [legendId, "yes"],
])("rejects an unauthorized legend field or invalid value", (id, value) => {
  const form = formWithResult();
  form.set(stockLegendField("result", id), value);
  expect(parseSuccessorFields(form, context)).toEqual(fault);
});

it("rejects invalid event dates, duplicates, files and oversized forms", () => {
  expect(
    parseSuccessorFields(formWithResult(), {
      ...context,
      eventDate: "2023-02-29",
    }),
  ).toEqual(fault);
  const form = formWithResult();
  form.append(resultField("quantity"), quantity);
  expect(parseSuccessorFields(form, context)).toEqual(fault);
  form.set(resultField("quantity"), new Blob(["7"]));
  expect(parseSuccessorFields(form, context)).toEqual(fault);
  form.set(resultField("quantity"), "1".repeat(256 * 1024));
  expect(parseSuccessorFields(form, context)).toEqual(fault);

  const duplicate = formWithResult();
  for (let index = 0; index < 2; index++) {
    duplicate.set(resultField("exemption." + index + ".jurisdiction"), "US");
    duplicate.set(
      resultField("exemption." + index + ".description"),
      "Same exemption",
    );
  }
  expect(parseSuccessorFields(duplicate, context)).toEqual(fault);
});

it("requires the balance fields when a balance is enabled", () => {
  const form = formWithResult();
  form.set(includeBalanceField, "on");
  expect(parseSuccessorFields(form, context)).toEqual(fault);
});

it.each([
  ["id", "result-issuance"],
  ["security_id", "result-security"],
  ["id", "result-security"],
  ["security_id", "result-issuance"],
])("rejects balance %s colliding with %s", (key, id) => {
  const form = formWithResult();
  form.set(includeBalanceField, "on");
  setIssuance(form, "balance");
  form.set(stockField("balance", key), id);
  expect(parseSuccessorFields(form, context)).toEqual(fault);
});

it("prepares a high precision partial transfer through the lifecycle builder", () => {
  const form = formWithResult();
  form.set(includeBalanceField, "on");
  setIssuance(form, "balance");
  const parsed = parseSuccessorFields(form, context);
  if (!parsed.ok || !parsed.result || !parsed.balance)
    throw new Error("Expected two parsed issuances.");
  const { result, balance } = parsed;
  const companyId = "00000000-0000-4000-8000-000000000001";
  const originalDate = "2024-01-01";
  const payloads: (OcfJsonObject & { id: string; object_type: string })[] = [
    {
      id: "issuer",
      object_type: "ISSUER",
      legal_name: "Fictional Issuer",
      formation_date: originalDate,
      country_of_formation: "US",
    },
    {
      id: classId,
      object_type: "STOCK_CLASS",
      name: "Fictional Common",
      class_type: "COMMON",
      default_id_prefix: "C-",
      initial_shares_authorized: "UNLIMITED",
      votes_per_share: "1",
      seniority: "1",
    },
    ...context.choices.holders.map(({ id, label }) => ({
      id,
      object_type: "STAKEHOLDER",
      name: { legal_name: label },
      stakeholder_type: "INSTITUTION",
    })),
    {
      ...balance,
      id: "source-issuance",
      security_id: "source",
      custom_id: "source-certificate",
      date: originalDate,
      quantity: "9007199254741000",
    },
  ];
  const objects: PostingPreviewSnapshot["objects"] = payloads.map(
    (payload, index) => ({
      company_id: companyId,
      id: "00000000-0000-4000-8000-" + String(100 + index).padStart(12, "0"),
      ledger_revision: "1",
      position: index + 1,
      source: "native",
      ocf_id: payload.id,
      object_type: payload.object_type,
      payload,
    }),
  );
  const prepared = prepareNativeLifecycle(
    {
      companyId,
      revision: "1",
      objects,
      postedEvidence: [
        {
          transaction_id: "source-issuance",
          transaction_row_id: objects[objects.length - 1].id,
          instrument: null,
          consent: null,
        },
      ],
    },
    { as_of: eventDate, generated_at: eventDate + "T12:00:00Z" },
    new TextEncoder().encode(
      JSON.stringify({
        companyId,
        revision: "1",
        evidence: [],
        events: [
          {
            id: "transfer",
            object_type: "TX_STOCK_TRANSFER",
            date: eventDate,
            security_id: "source",
            quantity,
            results: [result],
            balance,
          },
        ],
      }),
    ),
  );
  if (!prepared.ok) throw new Error(prepared.code);
  expect(decodeOcfJsonBytes(prepared.bytes)).toEqual({
    ok: true,
    value: [
      {
        id: "transfer",
        object_type: "TX_STOCK_TRANSFER",
        date: eventDate,
        security_id: "source",
        quantity,
        resulting_security_ids: ["result-security"],
        balance_security_id: "balance-security",
      },
      result,
      balance,
    ],
  });
  expect(prepared.preview.effects.securities).toMatchObject([
    { id: "balance-security", after: { shares: "7", holderId: "holder-a" } },
    {
      id: "result-security",
      after: { shares: "9007199254740993", holderId },
    },
    { id: "source", after: null },
  ]);
});
