import { expect, it } from "vitest";
import { validateObligationForm } from "./validation";

const ownerId = "10000000-0000-4000-8000-000000000001";

function editForm() {
  const form = new FormData();
  for (const [field, value] of Object.entries({
    title: "🙂".repeat(200),
    kind: "deadline",
    due_on: "2040-02-29",
    owner_id: ownerId,
    rule_reference: "🙂".repeat(200),
    source_citation: "🙂".repeat(1000),
    last_reviewed_on: "2039-12-15",
  }))
    form.set(field, value);
  return form;
}

it("accepts Unicode scalar boundaries with no deadline cadence", () => {
  const form = editForm();
  expect(validateObligationForm(form, "save")).toEqual({
    data: { ...Object.fromEntries(form), cadence: null },
  });
});

it("identifies omitted recurrence alongside invalid dates and manual text", () => {
  const form = editForm();
  form.set("kind", "recurring");
  form.delete("due_on");
  form.set("last_reviewed_on", "1900-02-29");
  form.set("title", "Fictional\tboard meeting");
  form.set("rule_reference", "\u00a0");
  form.set("source_citation", "🙂".repeat(1001));
  expect(validateObligationForm(form, "save")).toEqual({
    status: "invalid_fields",
    errors: {
      cadence: expect.stringMatching(/choose a cadence/iu),
      due_on: expect.stringMatching(/due date.*9999/u),
      last_reviewed_on: expect.stringMatching(/last reviewed date.*9999/u),
      title: expect.stringMatching(/title.*control characters/u),
      rule_reference: expect.stringMatching(/enter a rule reference/iu),
      source_citation: expect.stringMatching(
        /source citation.*1000 characters/u,
      ),
    },
  });
});

it("identifies invalid schedule and owner values without returning those values", () => {
  const form = editForm();
  form.set("kind", "invalid schedule value");
  form.set("owner_id", "invalid owner value");
  expect(validateObligationForm(form, "save")).toEqual({
    status: "invalid_fields",
    errors: {
      kind: "Choose Deadline or Recurring occurrence.",
      owner_id: "Choose an eligible owner.",
    },
  });
});

it("identifies malformed evidence document and version selections", () => {
  const form = new FormData();
  form.set("versionId", "invalid version value");
  expect(validateObligationForm(form, "close")).toEqual({
    status: "invalid_fields",
    errors: {
      documentId: "Choose an available Compliance evidence document.",
      versionId: "Choose an available Compliance evidence version.",
    },
  });
});
