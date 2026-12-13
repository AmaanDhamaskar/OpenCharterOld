import { describe, expect, it } from "vitest";
import {
  civilDateSchema,
  companyProfileInputSchema,
  companyProfileSchema,
  organizationInputSchema,
  organizationSchema,
  personInputSchema,
  personSchema,
  recordEventPayloadSchema,
  roleHeldInputSchema,
  roleHeldSchema,
  stockClassReferenceSchema,
  type CompanyProfileInput,
  type RecordEventPayload,
  type RoleHeldInput,
} from "./index.ts";

const companyId = "e0dce876-2287-4c7d-81bd-41707d330001";
const actorId = "e0dce876-2287-4c7d-81bd-41707d330002";
const personId = "e0dce876-2287-4c7d-81bd-41707d330003";
const organizationId = "e0dce876-2287-4c7d-81bd-41707d330004";
const roleId = "e0dce876-2287-4c7d-81bd-41707d330005";
const documentId = "e0dce876-2287-4c7d-81bd-41707d330006";
const versionId = "e0dce876-2287-4c7d-81bd-41707d330007";

const audit = {
  company_id: companyId,
  created_by: actorId,
  created_at: "2024-03-01T15:00:00Z",
  updated_at: "2024-03-02T12:00:00.123456+00:00",
};
const profile: CompanyProfileInput = {
  jurisdiction: "US-DE",
  formation_date: "2024-02-29",
  registered_agent: { kind: "organization", id: organizationId },
  charter_document_version_id: versionId,
  bylaws_document_version_id: null,
};
const directorTerm: RoleHeldInput = {
  person_id: personId,
  kind: "director",
  title: "Director",
  starts_on: "2024-02-29",
  ends_on: null,
};
const officerTerm: RoleHeldInput = {
  ...directorTerm,
  kind: "officer",
  title: "Treasurer",
  ends_on: "2024-03-01",
};

describe("civil dates", () => {
  it.each(["0001-01-01", "2000-02-29", "2024-02-29", "9999-12-31"])(
    "preserves valid date %s",
    (date) => expect(civilDateSchema.parse(date)).toBe(date),
  );

  it.each([
    "0000-01-01",
    "1900-02-29",
    "2023-02-29",
    "2024-04-31",
    "2024-13-01",
    "2024-02-00",
    "2024-2-09",
    "2024-02-29T00:00:00Z",
    "",
  ])("rejects invalid civil date %j", (date) => {
    expect(civilDateSchema.safeParse(date).success).toBe(false);
  });
});

describe("company profile", () => {
  it("uses the existing company ID and preserves references to a directory organization and a charter version", () => {
    const row = { ...profile, ...audit };
    expect(companyProfileInputSchema.parse(profile)).toEqual(profile);
    expect(companyProfileSchema.parse(row)).toEqual(row);
  });

  it("supports a country-level jurisdiction, a person agent and a bylaws version", () => {
    const input = {
      ...profile,
      jurisdiction: "CA",
      registered_agent: { kind: "person", id: personId },
      charter_document_version_id: null,
      bylaws_document_version_id: versionId,
    };
    expect(companyProfileInputSchema.parse(input)).toEqual(input);
    expect(
      companyProfileInputSchema.parse({ ...input, registered_agent: null })
        .registered_agent,
    ).toBeNull();
  });

  it.each([
    { jurisdiction: "us-de" },
    { jurisdiction: "USA-DE" },
    { jurisdiction: "US-DELX" },
    { formation_date: "2025-02-29" },
    { registered_agent: { kind: "firm", id: organizationId } },
    { registered_agent: { kind: "person", id: "bad-id" } },
    {
      registered_agent: { kind: "person", id: personId, company_id: companyId },
    },
    { charter_document_version_id: "bad-id" },
    { bylaws_document_version_id: undefined },
    { name: "Synthetic Example Labs" },
    { authorized_shares: 100 },
    { stock_classes: [{ stock_class_id: "demo-class" }] },
  ])("rejects invalid profile fields %j", (fields) => {
    expect(
      companyProfileInputSchema.safeParse({ ...profile, ...fields }).success,
    ).toBe(false);
    expect(
      companyProfileSchema.safeParse({ ...profile, ...audit, ...fields })
        .success,
    ).toBe(false);
  });

  it.each([
    { company_id: "bad-id" },
    { created_by: "bad-id" },
    { updated_at: "2024-03-02T12:00:00+01:00" },
    { updated_at: "2024-03-02T12:00:00.1234567Z" },
    { created_at: "0000-03-02T12:00:00Z" },
    { created_at: "2024-03-02" },
  ])("rejects invalid stored metadata %j", (fields) => {
    expect(
      companyProfileSchema.safeParse({ ...profile, ...audit, ...fields })
        .success,
    ).toBe(false);
  });
});

describe("directory", () => {
  it("normalizes Unicode and whitespace on input and preserves stored names", () => {
    const person = { name: "Sample Quélin" };
    const organization = { name: "Example Orchard & Co." };
    expect(
      personInputSchema.parse({ name: "  Sample\tQue\u0301lin " }),
    ).toEqual(person);
    expect(
      organizationInputSchema.parse({
        name: "  Example Orchard\u00a0 &  Co.  ",
      }),
    ).toEqual(organization);
    const storedPerson = { ...person, id: personId, ...audit };
    const storedOrganization = {
      ...organization,
      id: organizationId,
      ...audit,
      created_by: null,
    };
    expect(personSchema.parse(storedPerson)).toEqual(storedPerson);
    expect(organizationSchema.parse(storedOrganization)).toEqual(
      storedOrganization,
    );
  });

  it("accepts 200 Unicode code points", () => {
    const name = "𐐀".repeat(200);
    expect(personInputSchema.parse({ name })).toEqual({ name });
    expect(personSchema.parse({ name, id: personId, ...audit }).name).toBe(
      name,
    );
  });

  it.each([
    "",
    " \t ",
    "𐐀".repeat(201),
    " ".repeat(1024) + "x",
    "A\u0000B",
    "A\uD800B",
  ])("rejects a blank, oversized or invalid name %#", (name) => {
    expect(personInputSchema.safeParse({ name }).success).toBe(false);
    expect(organizationInputSchema.safeParse({ name }).success).toBe(false);
  });

  it.each(["  Sample Quélin", "Sample  Quélin", "Sample Que\u0301lin"])(
    "rejects noncanonical stored name %j",
    (name) => {
      expect(
        personSchema.safeParse({ name, id: personId, ...audit }).success,
      ).toBe(false);
      expect(
        organizationSchema.safeParse({ name, id: organizationId, ...audit })
          .success,
      ).toBe(false);
    },
  );

  it("rejects extra personal data in input and stored values", () => {
    const input = {
      name: "Directory Example",
      email: "fictional@example.test",
    };
    expect(personInputSchema.safeParse(input).success).toBe(false);
    expect(organizationInputSchema.safeParse(input).success).toBe(false);
    expect(
      personSchema.safeParse({ ...input, id: personId, ...audit }).success,
    ).toBe(false);
    expect(
      organizationSchema.safeParse({ ...input, id: organizationId, ...audit })
        .success,
    ).toBe(false);
  });
});

describe("editable name and title lengths", () => {
  const raw = "Cafe\u0301\t  𐐀 ";
  const atLimit = " ".repeat(1024 - raw.length) + raw;

  it("accepts 1,024 UTF-16 code units before normalization", () => {
    const normalized = "Café 𐐀";
    expect(personInputSchema.parse({ name: atLimit }).name).toBe(normalized);
    expect(organizationInputSchema.parse({ name: atLimit }).name).toBe(
      normalized,
    );
    expect(
      roleHeldInputSchema.parse({ ...directorTerm, title: atLimit }).title,
    ).toBe(normalized);
  });

  it("rejects 1,025 UTF-16 code units before normalization", () => {
    const overLimit = ` ${atLimit}`;
    expect(personInputSchema.safeParse({ name: overLimit }).success).toBe(
      false,
    );
    expect(organizationInputSchema.safeParse({ name: overLimit }).success).toBe(
      false,
    );
    expect(
      roleHeldInputSchema.safeParse({ ...directorTerm, title: overLimit })
        .success,
    ).toBe(false);
  });
});

describe("role history", () => {
  it("supports open, closed and same-day terms", () => {
    expect(roleHeldInputSchema.parse(directorTerm)).toEqual(directorTerm);
    const row = { ...officerTerm, id: roleId, ...audit };
    expect(roleHeldSchema.parse(row)).toEqual(row);
    const sameDayTerm = { ...officerTerm, ends_on: officerTerm.starts_on };
    expect(roleHeldInputSchema.parse(sameDayTerm)).toEqual(sameDayTerm);
  });

  it("normalizes role titles on input and requires canonical stored titles", () => {
    const input = { ...officerTerm, title: "  Acting  Treasurer " };
    expect(roleHeldInputSchema.parse(input).title).toBe("Acting Treasurer");
    expect(
      roleHeldSchema.safeParse({ ...input, id: roleId, ...audit }).success,
    ).toBe(false);
  });

  it.each([
    { person_id: "bad-id" },
    { kind: "admin" },
    { title: "" },
    { title: "x".repeat(201) },
    { starts_on: "2024-02-28T00:00:00Z" },
    { ends_on: "2024-02-28" },
    { ends_on: "2025-02-29" },
    { ends_on: undefined },
    { organization_id: organizationId },
  ])("rejects invalid appointment fields %j", (fields) => {
    const input = { ...directorTerm, ...fields };
    expect(roleHeldInputSchema.safeParse(input).success).toBe(false);
    expect(
      roleHeldSchema.safeParse({ ...input, ...audit, id: roleId }).success,
    ).toBe(false);
  });
});

it.each(Object.entries({ ...audit, id: personId, updated_by: actorId }))(
  "rejects client-supplied %s at every write boundary",
  (field, value) => {
    expect(
      companyProfileInputSchema.safeParse({ ...profile, [field]: value })
        .success,
    ).toBe(false);
    expect(
      personInputSchema.safeParse({ name: "Directory Example", [field]: value })
        .success,
    ).toBe(false);
    expect(
      organizationInputSchema.safeParse({
        name: "Directory Example",
        [field]: value,
      }).success,
    ).toBe(false);
    expect(
      roleHeldInputSchema.safeParse({ ...directorTerm, [field]: value })
        .success,
    ).toBe(false);
  },
);

it("accepts an opaque OCF stock class ID and rejects ledger data", () => {
  const reference = { stock_class_id: "demo-Class:Seed" };
  expect(stockClassReferenceSchema.parse(reference)).toEqual(reference);
  expect(
    stockClassReferenceSchema.safeParse({ ...reference, authorized_shares: 10 })
      .success,
  ).toBe(false);
  expect(
    stockClassReferenceSchema.safeParse({ stock_class_id: " " }).success,
  ).toBe(false);
  expect(
    stockClassReferenceSchema.safeParse({ stock_class_id: 18 }).success,
  ).toBe(false);
});

describe("record event payloads", () => {
  const roleUpdate: RecordEventPayload = {
    record_type: "role_held",
    record_id: roleId,
    source: { document_id: documentId, document_version_id: versionId },
    before: directorTerm,
    after: { ...directorTerm, ends_on: "2024-03-01" },
  };

  it.each<RecordEventPayload>([
    {
      record_type: "company_profile",
      record_id: companyId,
      source: null,
      before: null,
      after: profile,
    },
    {
      record_type: "person",
      record_id: personId,
      source: null,
      before: null,
      after: { name: "Directory Example" },
    },
    {
      record_type: "organization",
      record_id: organizationId,
      source: null,
      before: { name: "Directory Example" },
      after: null,
    },
    roleUpdate,
  ])("accepts $record_type event snapshots", (payload) => {
    expect(recordEventPayloadSchema.parse(payload)).toEqual(payload);
  });

  it.each([
    { record_type: "unsupported" },
    { record_id: "bad-id" },
    { before: null, after: null },
    { before: { ...directorTerm, ends_on: "2024-02-28" } },
    { after: { ...directorTerm, title: " Director " } },
    { after: { ...directorTerm, company_id: companyId } },
    { after: { name: "Wrong snapshot type" } },
    { source: { document_id: documentId } },
    { source: { document_id: documentId, document_version_id: "bad-id" } },
    { source: { ...roleUpdate.source, body: "Synthetic document" } },
    { actor_id: actorId },
  ])("rejects invalid event fields %j", (fields) => {
    expect(
      recordEventPayloadSchema.safeParse({ ...roleUpdate, ...fields }).success,
    ).toBe(false);
  });
});
