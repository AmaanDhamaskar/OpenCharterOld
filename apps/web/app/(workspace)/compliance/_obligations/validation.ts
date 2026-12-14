import {
  evidenceSelection,
  obligationFields,
  obligationTextLimits,
} from "../../../../lib/compliance/inputs";

export const fieldGuidance = {
  title: `Enter a title on one line using ${obligationTextLimits.title} characters or fewer, with no control characters.`,
  kind: "Choose Deadline or Recurring occurrence.",
  cadence: "Choose a cadence for a recurring occurrence.",
  due_on: "Enter a valid due date with a year from 0001 to 9999.",
  owner_id: "Choose an eligible owner.",
  rule_reference: `Enter a rule reference on one line using ${obligationTextLimits.rule_reference} characters or fewer, with no control characters.`,
  source_citation: `Enter a source citation on one line using ${obligationTextLimits.source_citation} characters or fewer, with no control characters.`,
  last_reviewed_on:
    "Enter a valid last reviewed date with a year from 0001 to 9999.",
  documentId: "Choose an available Compliance evidence document.",
  versionId: "Choose an available Compliance evidence version.",
};

export type FieldErrors = Partial<Record<keyof typeof fieldGuidance, string>>;
export type FormMode = "save" | "close";

export function validateObligationForm(form: FormData, mode: FormMode) {
  const schema = mode === "save" ? obligationFields : evidenceSelection;
  const fields = schema.keyof().options.map((name) => [name, form.get(name)]);
  const result = schema.safeParse(Object.fromEntries(fields));

  if (result.success) return { data: result.data };
  const errors: FieldErrors = {};
  for (const {
    path: [field],
  } of result.error.issues) {
    if (typeof field === "string" && Object.hasOwn(fieldGuidance, field)) {
      const name = field as keyof FieldErrors;
      errors[name] = fieldGuidance[name];
    }
  }
  return { status: "invalid_fields" as const, errors };
}
