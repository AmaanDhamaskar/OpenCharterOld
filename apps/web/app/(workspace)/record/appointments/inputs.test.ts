import { describe, expect, it } from "vitest";
import {
  appointmentsPath,
  appointmentsQuery,
  documentChoice,
  parseAppointmentForm,
  personPath,
  versionChoice,
} from "./inputs";

const person = "10000000-0000-4000-8000-000000000001";
const appointment = "10000000-0000-4000-8000-000000000002";
const version = "10000000-0000-4000-8000-000000000003";
const document = "10000000-0000-4000-8000-000000000004";
const start = "2024-02-29";

const fields = {
  person_id: person,
  kind: "director",
  title: "  Fictional   Chair  ",
  starts_on: start,
  ends_on: "",
  evidence: "",
};

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("appointment form", () => {
  it("parses a dated term and optional exact version using the core schema", () => {
    expect(parseAppointmentForm(form(fields))).toEqual({
      appointment: {
        person_id: person,
        kind: "director",
        title: "Fictional Chair",
        starts_on: start,
        ends_on: null,
      },
      versionId: undefined,
    });
    expect(
      parseAppointmentForm(
        form({ ...fields, ends_on: start, evidence: version }),
      ),
    ).toMatchObject({
      appointment: { ends_on: start },
      versionId: version,
    });
  });

  const invalidFields: Record<string, string>[] = [
    { person_id: "Fictional Director" },
    { title: " " },
    { kind: "observer" },
    { starts_on: "2023-02-29" },
    { ends_on: "2024-02-28" },
    { evidence: "Fictional Minutes" },
    { companyId: person },
    { appointmentId: appointment },
    { updated_at: "2026-12-01T00:00:00.123456Z" },
  ];

  it.each(invalidFields)(
    "rejects untrusted or out-of-scope fields %j",
    (overrides) => {
      expect(
        parseAppointmentForm(form({ ...fields, ...overrides })),
      ).toBeNull();
    },
  );

  it("rejects repeated fields and files", () => {
    const repeated = form(fields);
    repeated.append("evidence", version);
    expect(parseAppointmentForm(repeated)).toBeNull();
    const file = form(fields);
    file.set("title", new File(["sample"], "synthetic.txt"));
    expect(parseAppointmentForm(file)).toBeNull();
  });

  it("ends the render-bound term and requires an inclusive end date", () => {
    const displayed = parseAppointmentForm(form(fields))!.appointment;
    const end = { ends_on: start, evidence: version };
    expect(parseAppointmentForm(form(end), displayed)).toEqual({
      appointment: { ...displayed, ends_on: start },
      versionId: version,
    });
    expect(
      parseAppointmentForm(form({ ...end, ends_on: "" }), displayed),
    ).toBeNull();
    expect(
      parseAppointmentForm(form({ ...end, person_id: appointment }), displayed),
    ).toBeNull();
    expect(
      parseAppointmentForm(form({ ...end, ends_on: "2024-02-28" }), displayed),
    ).toBeNull();
  });
});

describe("appointment links", () => {
  it("round-trips the exact list position and edit target", () => {
    const path = appointmentsPath(
      { startsOn: start, id: person },
      { mode: "edit", id: appointment },
    );
    const url = new URL(path, "http://localhost");
    expect(url.pathname).toBe("/record/appointments");
    expect(
      appointmentsQuery.parse(Object.fromEntries(url.searchParams)),
    ).toEqual({
      after: { startsOn: start, id: person },
      mode: "edit",
      id: appointment,
    });
  });

  it.each([
    { after: `2023-02-29~${person}` },
    { after: `${start}~${person}~` },
    { mode: "edit" },
    { mode: "end", id: ["1", "2"] },
    { mode: "add", id: appointment },
    { id: appointment },
    { title: "Fictional Chair" },
  ])("rejects malformed and unexpected parameters %j", (query) => {
    expect(appointmentsQuery.safeParse(query).success).toBe(false);
  });

  it("uses only IDs in exact person and historical version links", () => {
    expect(personPath(person)).toBe(
      `/record/directory?kind=person&edit=${person}`,
    );
    const source = documentChoice({
      id: document,
      title: "Fictional Minutes",
      folder: "governance",
      created_at: "2026-01-02T12:00:00.000001Z",
    });
    expect(versionChoice(source, version, 1)).toEqual({
      id: version,
      label: "Version 1",
      href: `/vault/${document}/versions/${version}`,
      linkLabel: `Fictional Minutes · Governance · Added 2 Jan 2026 · Document ID ${document} · Version 1`,
    });
  });

  it("distinguishes documents with matching titles, folders, timestamps and ID prefixes", () => {
    const metadata = {
      title: "Fictional Minutes",
      folder: "governance",
      created_at: "2026-01-02T12:00:00.000001Z",
    } as const;
    const first = documentChoice({ ...metadata, id: document });
    const second = documentChoice({
      ...metadata,
      id: "10000000-0000-4000-8000-000000000005",
    });
    expect(first.label).not.toBe(second.label);
    expect(versionChoice(first, version, 1).linkLabel).not.toBe(
      versionChoice(second, version, 1).linkLabel,
    );
  });
});
