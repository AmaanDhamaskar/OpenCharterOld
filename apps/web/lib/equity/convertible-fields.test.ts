import { decodeOcfJsonBytes } from "@opencharter/equity/server";
import { expect, it, vi } from "vitest";
import { classIdentity } from "../../components/equity/convertible-fields/contract";
import {
  ConvertibleFieldsError,
  parseConvertibleFields,
} from "./convertible-fields";
import { buildNativeIssuanceBytes } from "./issuance-builders";

vi.mock("server-only", () => ({}));

const classIds = new Set(["class-a", "class-b"]);
const companyId = "00000000-0000-4000-8000-000000000001";
const issuedOn = "2025-02-28";
const amount = "+9007199254740993.0123456789";
const investment = { amount, currency: "USD" };
const right = "right.0.";

function set(form: FormData, name: string, value: string) {
  form.set("convertible." + name, value);
}

function safeForm() {
  const form = new FormData();
  form.set("unrelated", "T33 fields");
  for (const [name, value] of Object.entries({
    kind: "safe",
    amount,
    currency: "USD",
    seniority: "2",
    rights: "1",
    proRata: "0.1000000000",
    [right + "trigger"]: "AUTOMATIC_ON_CONDITION",
    [right + "condition"]: "Closing of the next priced financing",
    [right + "target"]: "future",
    [right + "mfn"]: "no",
    [right + "cap"]: "8000000.0000000001",
    [right + "timing"]: "POST_MONEY",
    [right + "discount"]: "0.1750000000",
    [right + "exitNumerator"]: "2.00",
    [right + "exitDenominator"]: "1",
    [right + "capitalization"]: " As stated in the fictional instrument. ",
  })) {
    set(form, name, value);
  }
  return form;
}

function noteForm() {
  const form = new FormData();
  for (const [name, value] of Object.entries({
    kind: "note",
    amount,
    currency: "USD",
    seniority: "1",
    rights: "1",
    [right + "trigger"]: "ELECTIVE_IN_RANGE",
    [right + "start"]: "2025-10-01",
    [right + "end"]: "2026-02-28",
    [right + "target"]: 'class:"class-b"',
    [right + "periods"]: "2",
    [right + "rate.0.rate"]: "0.0625000001",
    [right + "rate.0.start"]: issuedOn,
    [right + "rate.0.end"]: "2025-09-30",
    [right + "rate.1.rate"]: "0.0750000000",
    [right + "rate.1.start"]: "2025-10-01",
    [right + "dayCount"]: "ACTUAL_360",
    [right + "payout"]: "DEFERRED",
    [right + "accrual"]: "QUARTERLY",
    [right + "compounding"]: "COMPOUNDING",
  })) {
    set(form, name, value);
  }
  return form;
}

type Ledger = Parameters<typeof buildNativeIssuanceBytes>[0];

function build(form: FormData, kind: "safe" | "note") {
  const payloads: Ledger["objects"][number]["payload"][] = [
    {
      object_type: "ISSUER",
      id: "issuer",
      legal_name: "Fictional Convertible Issuer",
      formation_date: "2023-01-01",
      country_of_formation: "US",
    },
    ...Array.from(classIds, (id) => ({
      object_type: "STOCK_CLASS",
      id,
      name: "Fictional preferred",
      class_type: "PREFERRED",
      default_id_prefix: id === "class-a" ? "A" : "B",
      initial_shares_authorized: "UNLIMITED",
      votes_per_share: "1",
      seniority: "1",
      board_approval_date: "2024-01-01",
    })),
    {
      object_type: "STAKEHOLDER",
      id: "holder",
      stakeholder_type: "INSTITUTION",
      name: { legal_name: "Fictional Convertible Holder" },
    },
  ];
  const ledger: Ledger = {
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
  const draft = {
    companyId,
    revision: "1",
    issuances: [
      {
        id: "issuance",
        security_id: "security",
        stakeholder_id: "holder",
        custom_id: "fictional-certificate",
        date: issuedOn,
        security_law_exemptions: [],
        ...parseConvertibleFields(form, kind, classIds),
      },
    ],
    financings: [],
  };
  const bytes = new TextEncoder().encode(JSON.stringify(draft));
  const result = decodeOcfJsonBytes(
    buildNativeIssuanceBytes(ledger, issuedOn, bytes),
  );
  if (!result.ok) throw new Error("Fixture failed to build.");
  return result.value;
}

it("builds exact SAFE terms for more than one conversion right", () => {
  const form = safeForm();
  set(form, "rights", "2");
  set(form, "right.1.trigger", "ELECTIVE_AT_WILL");
  set(form, "right.1.target", 'class:"class-a"');
  set(form, "right.1.mfn", "yes");
  const before = Array.from(form.entries());

  expect(build(form, "safe")).toMatchObject([
    {
      object_type: "TX_CONVERTIBLE_ISSUANCE",
      convertible_type: "SAFE",
      investment_amount: investment,
      seniority: 2,
      pro_rata: "0.1000000000",
      conversion_triggers: [
        {
          type: "AUTOMATIC_ON_CONDITION",
          trigger_condition: "Closing of the next priced financing",
          trigger_id: "trigger-1",
          conversion_right: {
            type: "CONVERTIBLE_CONVERSION_RIGHT",
            converts_to_future_round: true,
            conversion_mechanism: {
              type: "SAFE_CONVERSION",
              conversion_mfn: false,
              conversion_timing: "POST_MONEY",
              conversion_valuation_cap: {
                amount: "8000000.0000000001",
                currency: "USD",
              },
              conversion_discount: "0.1750000000",
              exit_multiple: { numerator: "2.00", denominator: "1" },
              capitalization_definition:
                " As stated in the fictional instrument. ",
            },
          },
        },
        {
          type: "ELECTIVE_AT_WILL",
          trigger_id: "trigger-2",
          conversion_right: {
            converts_to_stock_class_id: "class-a",
            conversion_mechanism: {
              type: "SAFE_CONVERSION",
              conversion_mfn: true,
            },
          },
        },
      ],
    },
  ]);
  expect(Array.from(form.entries())).toEqual(before);
});

it("builds a note for the selected class with exact ordered note rates", () => {
  expect(build(noteForm(), "note")).toMatchObject([
    {
      object_type: "TX_CONVERTIBLE_ISSUANCE",
      convertible_type: "NOTE",
      investment_amount: investment,
      seniority: 1,
      conversion_triggers: [
        {
          type: "ELECTIVE_IN_RANGE",
          start_date: "2025-10-01",
          end_date: "2026-02-28",
          conversion_right: {
            converts_to_stock_class_id: "class-b",
            conversion_mechanism: {
              type: "CONVERTIBLE_NOTE_CONVERSION",
              interest_rates: [
                {
                  rate: "0.0625000001",
                  accrual_start_date: issuedOn,
                  accrual_end_date: "2025-09-30",
                },
                {
                  rate: "0.0750000000",
                  accrual_start_date: "2025-10-01",
                },
              ],
              day_count_convention: "ACTUAL_360",
              interest_payout: "DEFERRED",
              interest_accrual_period: "QUARTERLY",
              compounding_type: "COMPOUNDING",
            },
          },
        },
      ],
    },
  ]);
});

it.each([
  ["safe", "AUTOMATIC_ON_CONDITION"],
  ["note", "ELECTIVE_ON_CONDITION"],
] as const)(
  "builds %s clauses at the textarea limit after multipart submission",
  async (kind, type) => {
    const form = kind === "safe" ? safeForm() : noteForm();
    form.delete("convertible." + right + "start");
    form.delete("convertible." + right + "end");

    const condition = "On financing\n  With new investors.".padEnd(4096, "a");
    const description = "📝" + "\n".repeat(4094);
    const capitalization =
      " Include shares.\n\n  Include reserves. ".padEnd(4096, " ");
    const nickname = "Fictional\r\ntrigger";
    set(form, right + "trigger", type);
    set(form, right + "nickname", nickname);
    set(form, right + "condition", condition);
    set(form, right + "description", description);
    set(form, right + "capitalization", capitalization);

    const request = new Request("https://example.invalid/issuance", {
      method: "POST",
      body: form,
    });
    expect(request.headers.get("content-type")).toMatch(
      /^multipart\/form-data; boundary=/u,
    );
    const submitted = await request.formData();
    for (const [name, clause] of Object.entries({
      condition,
      description,
      capitalization,
    })) {
      expect(clause).toHaveLength(4096);
      expect(submitted.get("convertible." + right + name)).toBe(
        clause.replace(/\n/gu, "\r\n"),
      );
    }

    expect(build(submitted, kind)).toMatchObject([
      {
        conversion_triggers: [
          {
            type,
            nickname,
            trigger_condition: condition,
            trigger_description: description,
            conversion_right: {
              conversion_mechanism: {
                capitalization_definition: capitalization,
              },
            },
          },
        ],
      },
    ]);
  },
);

it("allows a later rate to end an open-ended period", () => {
  const form = noteForm();
  form.delete("convertible." + right + "rate.0.end");
  expect(build(form, "note")).toMatchObject([
    {
      conversion_triggers: [
        {
          conversion_right: {
            conversion_mechanism: {
              interest_rates: [
                { accrual_start_date: issuedOn },
                { accrual_start_date: "2025-10-01" },
              ],
            },
          },
        },
      ],
    },
  ]);
});

it("accepts an explicit note with no rate periods", () => {
  const form = noteForm();
  for (const key of [...form.keys()]) {
    if (key.startsWith("convertible." + right + "rate.")) form.delete(key);
  }
  set(form, right + "periods", "0");
  expect(build(form, "note")).toMatchObject([
    {
      conversion_triggers: [
        { conversion_right: { conversion_mechanism: { interest_rates: [] } } },
      ],
    },
  ]);
});

it.each([
  ["amount", "0.000"],
  ["amount", "1e6"],
  ["amount", " 15"],
  ["amount", "1.12345678901"],
  ["currency", "usd"],
  ["seniority", "2147483648"],
  ["rights", "0"],
  ["rights", "9"],
  [right + "target", ""],
  [right + "target", "class-a"],
  [right + "mfn", ""],
  [right + "mfn", "true"],
  [right + "timing", ""],
  [right + "discount", "1"],
  [right + "condition", " "],
  [right + "condition", "a".repeat(4097)],
  [right + "description", "a".repeat(4096) + "\r\n"],
  [right + "capitalization", "a" + "\r\n".repeat(4096)],
  [right + "nickname", "a".repeat(4095) + "\r\n"],
  [right + "trigger", "UNSPECIFIED"],
  [right + "exitDenominator", ""],
  [right + "include_new_money", "yes"],
  [right + "periods", ""],
  [right + "date", "2025-02-28"],
  ["right.1.trigger", "ELECTIVE_AT_WILL"],
  ["stakeholder_id", "fictional-wrong-holder"],
])("rejects invalid or inactive SAFE input for %s", (name, value) => {
  const form = safeForm();
  set(form, name, value);
  expect(() => parseConvertibleFields(form, "safe", classIds)).toThrow(
    "Check the convertible issuance terms.",
  );
});

it.each([
  [right + "periods", ""],
  [right + "periods", "13"],
  [right + "dayCount", "THIRTY_360"],
  [right + "accrual", ""],
  [right + "payout", ""],
  [right + "compounding", ""],
  [right + "rate.1.end", "2025-02-29"],
  [right + "rate.1.start", "2025-09-30"],
  [right + "rate.0.end", "2025-02-27"],
  [right + "rate.0.rate", "1.0001"],
  [right + "end", "2025-09-30"],
  [right + "timing", "PRE_MONEY"],
])("rejects malformed note input for %s", (name, value) => {
  const form = noteForm();
  set(form, name, value);
  expect(() => parseConvertibleFields(form, "note", classIds)).toThrow(
    ConvertibleFieldsError,
  );
});

it("rejects absent class IDs even when other classes are available", () => {
  const form = noteForm();
  expect(() =>
    parseConvertibleFields(form, "note", new Set(["class-a"])),
  ).toThrow("Choose a conversion class from the current ledger.");
  set(form, right + "target", 'class:"another-company-class"');
  expect(() => parseConvertibleFields(form, "note", classIds)).toThrow(
    "Choose a conversion class from the current ledger.",
  );
});

it("rejects a wrong family, duplicate keys and uploaded files", () => {
  const form = safeForm();
  expect(() => parseConvertibleFields(form, "note", classIds)).toThrow(
    ConvertibleFieldsError,
  );
  form.append("convertible.amount", amount);
  expect(() => parseConvertibleFields(form, "safe", classIds)).toThrow(
    ConvertibleFieldsError,
  );
  form.set("convertible.amount", new Blob(["123"]));
  expect(() => parseConvertibleFields(form, "safe", classIds)).toThrow(
    ConvertibleFieldsError,
  );
});

it("round-trips distinct escaped class identities", () => {
  const ids = new Set(["Class A", "Class  A", "Class\r\n\u0000A"]);
  const form = noteForm();

  for (const id of ids) {
    set(form, right + "target", "class:" + classIdentity(id));
    expect(parseConvertibleFields(form, "note", ids)).toMatchObject({
      conversion_triggers: [
        { conversion_right: { converts_to_stock_class_id: id } },
      ],
    });
  }

  set(form, right + "target", 'class:"Class A"');
  expect(() => parseConvertibleFields(form, "note", ids)).toThrow(
    ConvertibleFieldsError,
  );
});
