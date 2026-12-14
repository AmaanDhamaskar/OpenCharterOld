import { describe, expect, test } from "vitest";
import { parseProfileForm, profileQuery } from "./inputs";

const person = "AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA";
const charter = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const bylaws = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const stored = {
  jurisdiction: "US-DE",
  formation_date: "2000-02-29",
  registered_agent: { kind: "organization", id: person.toLowerCase() },
  charter_document_version_id: charter,
  bylaws_document_version_id: bylaws,
} as const;

function input(fields?: Record<string, string | File>) {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    jurisdiction: "US-CA",
    formation_date: "2024-02-29",
    registered_agent: "keep",
    charter_document_version_id: "keep",
    bylaws_document_version_id: "keep",
    evidence: "",
    ...fields,
  }))
    form.set(key, value);
  return form;
}

describe("profile form boundary", () => {
  test("keeps the displayed references on an edit and uses nulls for a new profile", () => {
    expect(parseProfileForm(input(), stored)).toEqual({
      profile: {
        ...stored,
        jurisdiction: "US-CA",
        formation_date: "2024-02-29",
      },
      evidence: undefined,
    });
    expect(
      parseProfileForm(input({ formation_date: "0001-01-01" }), null)?.profile,
    ).toEqual({
      jurisdiction: "US-CA",
      formation_date: "0001-01-01",
      registered_agent: null,
      charter_document_version_id: null,
      bylaws_document_version_id: null,
    });
  });

  test("replaces a reference, clears another and keeps change evidence independent", () => {
    expect(
      parseProfileForm(
        input({
          registered_agent: `person~${person}`,
          charter_document_version_id: "",
          bylaws_document_version_id: charter,
          evidence: bylaws,
        }),
        stored,
      ),
    ).toEqual({
      profile: {
        jurisdiction: "US-CA",
        formation_date: "2024-02-29",
        registered_agent: { kind: "person", id: person.toLowerCase() },
        charter_document_version_id: null,
        bylaws_document_version_id: charter,
      },
      evidence: bylaws,
    });
  });

  test.each<Record<string, string | File>>([
    { jurisdiction: "us-de" },
    { formation_date: "2025-02-29" },
    { registered_agent: `staff~${person}` },
    { registered_agent: "person~invalid" },
    { charter_document_version_id: "latest" },
    { bylaws_document_version_id: new File([], "version.pdf") },
    { evidence: "keep" },
    { company_id: charter },
    { updated_at: "2026-01-01T00:00:00.000001Z" },
  ])("rejects malformed or unexpected fields", (fields) => {
    expect(parseProfileForm(input(fields), stored)).toBeNull();
  });

  test("rejects duplicate and missing controls", () => {
    const form = input();
    form.append("jurisdiction", "US-DE");
    expect(parseProfileForm(form, stored)).toBeNull();
    form.delete("jurisdiction");
    expect(parseProfileForm(form, stored)).toBeNull();
  });

  test("accepts only the overview and edit routes", () => {
    expect(profileQuery.safeParse({}).success).toBe(true);
    expect(profileQuery.safeParse({ mode: "edit" }).success).toBe(true);
    expect(profileQuery.safeParse({ mode: ["edit", "edit"] }).success).toBe(
      false,
    );
    expect(
      profileQuery.safeParse({ mode: "edit", companyId: charter }).success,
    ).toBe(false);
  });
});
