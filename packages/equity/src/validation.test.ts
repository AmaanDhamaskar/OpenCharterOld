import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import fileTypeSchema from "../ocf-schema/schema/enums/FileType.schema.json" with { type: "json" };
import objectTypeSchema from "../ocf-schema/schema/enums/ObjectType.schema.json" with { type: "json" };
import { objectSchemaPaths } from "./ocf/schema-entrypoints.ts";
import { ocfSchemas } from "./ocf/schema-inventory.ts";
import { getOcfSchema, OCF_SCHEMA_BASE } from "./ocf/schema-registry.ts";
import {
  OCF_FILE_TYPES,
  OCF_VALIDATION_LIMITS,
  validateOcfFile,
  validateOcfObject,
} from "./validation.ts";
import type { OcfFileType } from "./validation.ts";

const issuer = Object.freeze({
  object_type: "ISSUER",
  id: "issuer-demo",
  legal_name: "Quill Test Company",
  formation_date: "2024-02-29",
  country_of_formation: "US",
  email: Object.freeze({
    email_type: "BUSINESS",
    email_address: "ledger@example.invalid",
  }),
});
const stakeholder = Object.freeze({
  object_type: "STAKEHOLDER",
  id: "holder-demo",
  name: Object.freeze({ legal_name: "Quill Test Holdings" }),
  stakeholder_type: "INSTITUTION",
});
const transaction = {
  id: "tx-demo",
  date: "2024-03-01",
  security_id: "security-demo",
};
const stockIssuance = Object.freeze({
  ...transaction,
  object_type: "TX_STOCK_ISSUANCE",
  custom_id: "certificate-demo",
  stakeholder_id: "holder-demo",
  stock_class_id: "stock-demo",
  share_price: Object.freeze({ amount: "+1.2300", currency: "USD" }),
  quantity: "9007199254740993.0000000001",
  security_law_exemptions: Object.freeze([]),
  stock_legend_ids: Object.freeze([]),
});
const manifest = {
  file_type: "OCF_MANIFEST_FILE",
  ocf_version: "1.2.1",
  issuer,
  as_of: "2024-03-01",
  generated_at: "2024-03-01T10:00:00Z",
  stock_plans_files: [],
  stock_legend_templates_files: [],
  stock_classes_files: [],
  vesting_terms_files: [],
  valuations_files: [],
  transactions_files: [],
  stakeholders_files: [
    { filepath: "stakeholders.json", md5: "0123456789abcdef0123456789abcdef" },
  ],
};
const grant = {
  ...transaction,
  object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
  custom_id: "grant-demo",
  stakeholder_id: "holder-demo",
  compensation_type: "RSU",
  expiration_date: "2034-03-01",
  quantity: "12.00",
  security_law_exemptions: [],
  termination_exercise_windows: [],
};

it("registers and compiles every vendored schema by its canonical ID", () => {
  const files = readdirSync(new URL("../ocf-schema/schema/", import.meta.url), {
    recursive: true,
    encoding: "utf8",
  });
  const ids = files
    .filter((name) => name.endsWith(".schema.json"))
    .map((name) => OCF_SCHEMA_BASE + name.replaceAll("\\", "/"));
  expect(ids).toHaveLength(188);
  expect(ocfSchemas.map((schema) => schema.$id).sort()).toEqual(ids.sort());
  for (const id of ids) expect(getOcfSchema(id)).toBeTypeOf("function");
  expect(Object.keys(objectSchemaPaths).sort()).toEqual(
    [...objectTypeSchema.enum].sort(),
  );
  expect([...OCF_FILE_TYPES].sort()).toEqual([...fileTypeSchema.enum].sort());
});

it("accepts valid frozen objects without replacing or coercing any values", () => {
  for (const value of [issuer, stakeholder, stockIssuance]) {
    const result = validateOcfObject(value);
    expect(result.ok && result.value).toBe(value);
  }
  expect(validateOcfObject({ ...stockIssuance, quantity: 12 })).toMatchObject({
    code: "invalid_schema",
  });
  expect(
    validateOcfObject({
      ...stockIssuance,
      share_price: { amount: "1", currency: 1 },
    }),
  ).toMatchObject({ code: "invalid_schema" });
});

it("uses full calendar and email format validation and closes the object shape", () => {
  for (const value of [
    { ...issuer, formation_date: "2025-02-29" },
    { ...issuer, email: { ...issuer.email, email_address: "invalid-address" } },
    { ...issuer, country_of_formation: "xx" },
    { ...issuer, file_type: "OCF_MANIFEST_FILE" },
    {
      ...issuer,
      country_subdivision_of_formation: "CA",
      country_subdivision_name_of_formation: "Test Region",
    },
  ])
    expect(validateOcfObject(value)).toMatchObject({ code: "invalid_schema" });
});

it("accepts SMTP mailbox syntax including quoted local parts and address literals", () => {
  for (const email_address of [
    '"cap table"@example.invalid',
    String.raw`"a\"b\\c@d"@example.invalid`,
    '""@example.invalid',
    "ledger+notice@example.invalid",
    "ledger@host",
    "ledger@[192.000.002.001]",
    "ledger@[IPv6:2001:db8::1]",
    "ledger@[ipv6:::ffff:192.000.002.001]",
  ]) {
    const value = { ...issuer, email: { ...issuer.email, email_address } };
    expect(validateOcfObject(value)).toEqual({ ok: true, value });
  }
});

it("rejects malformed SMTP mailboxes, including long malformed input", () => {
  for (const email_address of [
    '"unclosed@example.invalid',
    '"tabs\tinside"@example.invalid',
    '"escaped\\\ttab"@example.invalid',
    '"end"extra@example.invalid',
    ".ledger@example.invalid",
    "led..ger@example.invalid",
    "ledger@example.invalid.",
    "ledger@-example.invalid",
    "ledger@example-.invalid",
    "ledger@exa_mple.invalid",
    "ledger@[192.0.2.256]",
    "ledger@[2001:db8::1]",
    "ledger@[IPv6:fe80::1%eth0]",
    "ledger@[IPv6:1:2:3:4:5:6::8]",
    "ledger@[Unknown:example]",
    "ledger@example.invalid\n",
    `${"a.".repeat(8_000)}..@example.invalid`,
  ]) {
    const value = { ...issuer, email: { ...issuer.email, email_address } };
    expect(validateOcfObject(value)).toMatchObject({ code: "invalid_schema" });
  }
});

it("validates legacy acceptance aliases and both versions of vesting events", () => {
  for (const value of [
    { ...transaction, object_type: "TX_PLAN_SECURITY_ACCEPTANCE" },
    { ...transaction, object_type: "TX_EQUITY_COMPENSATION_ACCEPTANCE" },
    {
      ...transaction,
      object_type: "TX_VESTING_START",
      vesting_condition_id: "condition-demo",
    },
    {
      ...transaction,
      object_type: "TX_VESTING_EVENT",
      vesting_condition_id: "condition-demo",
    },
    { ...transaction, object_type: "TX_VESTING_EVENT", event_id: "event-demo" },
  ]) {
    expect(validateOcfObject(value)).toEqual({ ok: true, value });
    expect(
      validateOcfFile("OCF_TRANSACTIONS_FILE", {
        file_type: "OCF_TRANSACTIONS_FILE",
        items: [value],
      }).ok,
    ).toBe(true);
  }
});

it("validates both vesting template versions, including their nested references", () => {
  const milestone = {
    order: 1,
    percentage: "1.0",
    event_condition: { event_id: "event-demo" },
  };
  const v1 = {
    object_type: "VESTING_TERMS",
    id: "terms-v1",
    name: "Demo terms",
    description: "Demo fixture",
    allocation_type: "FRACTIONAL",
    vesting_conditions: [
      {
        id: "condition-demo",
        quantity: "1",
        trigger: { type: "VESTING_EVENT" },
        next_condition_ids: [],
      },
    ],
  };
  const v2 = {
    object_type: "VESTING_TERMS",
    id: "terms-v2",
    statements: [milestone],
  };
  expect(validateOcfObject(v1).ok).toBe(true);
  expect(validateOcfObject(v2).ok).toBe(true);
  expect(
    validateOcfObject({
      ...v2,
      statements: [{ ...milestone, event_condition: { event_id: "" } }],
    }),
  ).toMatchObject({ code: "invalid_schema" });
  expect(validateOcfObject({ ...v1, statements: v2.statements })).toMatchObject(
    { code: "invalid_schema" },
  );
});

it("uses the public anyOf dispatcher, including overlapping shapes and legacy grants", () => {
  const v1 = { ...grant, vesting_terms_id: "terms-v1" };
  const v2 = {
    ...grant,
    vesting_template_id: "terms-v2",
    vesting_start_date: "2024-03-01",
  };
  const legacy = { ...v2, object_type: "TX_PLAN_SECURITY_ISSUANCE" };
  const mixed = { ...v2, vesting_terms_id: "terms-v1" };
  for (const value of [grant, v1, v2, legacy]) {
    const file = { file_type: "OCF_TRANSACTIONS_FILE", items: [value] };
    expect(validateOcfObject(value)).toEqual({ ok: true, value });
    expect(validateOcfFile("OCF_TRANSACTIONS_FILE", file)).toEqual({
      ok: true,
      value: file,
    });
  }
  expect(
    validateOcfObject({ ...grant, vesting_template_id: "terms-v2" }),
  ).toMatchObject({ code: "invalid_schema" });
  expect(validateOcfObject(mixed)).toMatchObject({ code: "invalid_schema" });
  expect(
    validateOcfFile("OCF_TRANSACTIONS_FILE", {
      file_type: "OCF_TRANSACTIONS_FILE",
      items: [mixed],
    }),
  ).toMatchObject({ code: "invalid_schema" });
});

it("checks every known file with its explicit type and validates the full manifest", () => {
  for (const fileType of OCF_FILE_TYPES) {
    const file =
      fileType === "OCF_MANIFEST_FILE"
        ? manifest
        : { file_type: fileType, items: [] };
    expect(validateOcfFile(fileType, file)).toEqual({ ok: true, value: file });
  }
  for (const value of [
    { ...manifest, ocf_version: "1.2.0" },
    {
      ...manifest,
      stakeholders_files: [{ filepath: "stakeholders.json", md5: "bad" }],
    },
    { ...manifest, stakeholders_files: [{ filepath: "stakeholders.json" }] },
  ])
    expect(validateOcfFile("OCF_MANIFEST_FILE", value)).toMatchObject({
      code: "invalid_schema",
    });
  const file = { file_type: "OCF_STAKEHOLDERS_FILE", items: [stakeholder] };
  expect(validateOcfFile("OCF_STAKEHOLDERS_FILE", file).ok).toBe(true);
  expect(
    validateOcfFile("OCF_STAKEHOLDERS_FILE", { ...file, items: [issuer] }),
  ).toMatchObject({ code: "invalid_schema" });
  expect(validateOcfFile("OCF_TRANSACTIONS_FILE", file)).toMatchObject({
    code: "file_type_mismatch",
  });
  expect(validateOcfFile("constructor" as OcfFileType, file)).toMatchObject({
    code: "unknown_file_type",
  });
});

it("accepts RFC 3339 timestamps, including leap seconds across offset dates", () => {
  for (const generated_at of [
    "2024-02-29t10:00:00.123456789z",
    "2024-03-01T00:00:00-00:00",
    "2024-03-01T10:00:00+05:30",
    "2016-12-31T23:59:60Z",
    "2016-12-31T20:29:60-03:30",
    "2017-01-01T00:29:60.5+00:30",
  ]) {
    const value = { ...manifest, generated_at };
    expect(validateOcfFile("OCF_MANIFEST_FILE", value)).toEqual({
      ok: true,
      value,
    });
  }
});

it("rejects timestamps outside the RFC 3339 date-time production", () => {
  for (const generated_at of [
    "2024-02-30T10:00:00Z",
    "2024-03-01T10:00:00",
    "2024-03-01T10:00:00+01",
    "2024-03-01T10:00:00-0130",
    "2024-03-01\t10:00:00Z",
    "2024-03-01 10:00:00Z",
    "2024-03-01T24:00:00Z",
    "2024-03-01T10:00:00+24:00",
    "2024-03-01T10:00:00+00:60",
    "2024-03-01T10:00:00.Z",
    "2024-03-01T10:00:00Z\n",
    "2016-12-30T23:59:60Z",
    "2016-12-31T23:59:60+01:00",
    "2016-12-31T23:59:61Z",
    "2024-12-31T23:59:60Z",
    `2024-03-01T10:00:00.${"1".repeat(16_000)}ZZ`,
  ]) {
    expect(
      validateOcfFile("OCF_MANIFEST_FILE", { ...manifest, generated_at }),
    ).toMatchObject({ code: "invalid_schema" });
  }
});

describe("rejects unsafe input without reflecting payload data", () => {
  it("rejects unknown discriminators and emits a constant schema error", () => {
    for (const type of [
      13,
      undefined,
      "constructor",
      "https://example.invalid/payload-marker",
    ]) {
      const value = type === undefined ? {} : { object_type: type };
      expect(validateOcfObject(value)).toEqual({
        ok: false,
        code: "unknown_object_type",
        message: "OCF object type is missing or unsupported.",
      });
    }
    expect(
      validateOcfObject({ ...issuer, "payload-marker": "payload-secret" }),
    ).toEqual({
      ok: false,
      code: "invalid_schema",
      message: "OCF input does not match the required schema.",
    });
  });

  it("rejects nested prototype keys and caller-supplied schema selectors", () => {
    for (const key of [
      "__proto__",
      "constructor",
      "prototype",
      "$schema",
      "$id",
      "$ref",
      "$defs",
    ]) {
      const value = {
        ...issuer,
        email: { ...issuer.email, [key]: "https://example.invalid/payload" },
      };
      expect(validateOcfObject(value)).toMatchObject({ code: "unsafe_input" });
    }
  });

  it("rejects accessors and proxies without running traps or hooks", () => {
    function unexpected(): never {
      throw new Error("unexpected read");
    }
    const accessor = Object.defineProperty({ ...issuer }, "comments", {
      get: unexpected,
      enumerable: true,
    });
    const proxy = new Proxy(issuer, {
      ownKeys: unexpected,
      get: unexpected,
      getPrototypeOf: unexpected,
    });
    const revoked = Proxy.revocable(issuer, {});
    revoked.revoke();
    for (const value of [
      accessor,
      proxy,
      revoked.proxy,
      Object.create(issuer),
    ]) {
      expect(validateOcfObject(value)).toMatchObject({ code: "unsafe_input" });
    }
  });

  it("rejects boxed primitives with replaced prototypes before schema validation", () => {
    const boxedBoolean = Object.assign(
      Object.setPrototypeOf(Object(false), Object.prototype),
      issuer,
    );
    const boxedNumber = Object.assign(
      Object.setPrototypeOf(Object(7), null),
      issuer,
    );
    const boxedString = Object.assign(
      Object.setPrototypeOf(Object(""), Object.prototype),
      issuer,
    );
    expect(JSON.stringify(boxedBoolean)).toBe("false");
    expect(() => JSON.stringify(boxedNumber)).toThrow(TypeError);
    expect(JSON.stringify(boxedString)).toBe('"[object String]"');
    for (const value of [
      boxedBoolean,
      boxedNumber,
      boxedString,
      Object.setPrototypeOf(Object(1n), null),
      Object.setPrototypeOf(Object(Symbol()), null),
    ]) {
      expect(validateOcfObject(value)).toMatchObject({ code: "unsafe_input" });
      expect(
        validateOcfFile("OCF_MANIFEST_FILE", { ...manifest, issuer: value }),
      ).toMatchObject({ code: "unsafe_input" });
    }
    const plain = Object.assign(Object.create(null), issuer);
    expect(validateOcfObject(plain)).toEqual({ ok: true, value: plain });
  });

  it("rejects raw JSON wrappers whose serialized shape differs", () => {
    const { rawJSON } = JSON as JSON & { rawJSON(value: string): object };
    const raw = rawJSON('"comment"');
    expect(JSON.stringify(raw)).toBe('"comment"');
    expect(validateOcfObject({ ...issuer, comments: [raw] })).toMatchObject({
      code: "unsafe_input",
    });
  });

  it("denies lossy numbers, strings and non-JSON shapes", () => {
    const sparse = ["comment", "comment"];
    delete sparse[0];
    const cycle: unknown[] = [];
    cycle.push(cycle);
    for (const value of [
      undefined,
      NaN,
      Infinity,
      9007199254740992,
      0.5,
      -0,
      1n,
      new Date(0),
      () => "ignored",
      Symbol(),
      sparse,
      cycle,
      Object.assign(["comment"], { other: true }),
      { [Symbol()]: true },
      Object.defineProperty({}, "hidden", { value: true }),
      "x\0y",
      "\ud800",
    ]) {
      expect(validateOcfObject({ ...issuer, comments: value })).toMatchObject({
        code: "unsafe_input",
      });
    }
    expect(validateOcfObject({ ...issuer, comments: ["🔎"] }).ok).toBe(true);
  });

  it("bounds depth, per-container size and aggregate work before schema validation", () => {
    const limits = OCF_VALIDATION_LIMITS;
    let deep: unknown = "end";
    for (let index = 0; index <= limits.depth; index++) deep = [deep];
    const tooManyKeys = Object.fromEntries(
      Array.from({ length: limits.objectKeys + 1 }, (_, i) => [
        String(i),
        true,
      ]),
    );
    const longText = "a".repeat(limits.stringLength);
    const manyNodes = Array.from({ length: 11 }, () =>
      Array(limits.arrayLength).fill(true),
    );
    for (const value of [
      deep,
      tooManyKeys,
      Array(limits.arrayLength + 1).fill(""),
      `${longText}a`,
      Array(257).fill(longText),
      manyNodes,
    ]) {
      expect(validateOcfObject({ ...issuer, comments: value })).toMatchObject({
        code: "input_limit",
      });
    }
  });
});
