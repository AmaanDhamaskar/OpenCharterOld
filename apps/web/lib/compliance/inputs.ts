import { z } from "zod";

export const id = z.guid().toLowerCase();
export const civilDate = z.iso
  .date()
  .refine((date) => !date.startsWith("0000-"));

export const obligationTextLimits = {
  title: 200,
  rule_reference: 200,
  source_citation: 1000,
} as const;

function manualText(limit: number) {
  return z
    .string()
    .refine(
      (value) =>
        value.length <= limit * 2 &&
        [...value].length <= limit &&
        /\S/u.test(value) &&
        !/[\p{Cc}\u2028\u2029\uD800-\uDFFF]/u.test(value),
    );
}

export const details = {
  title: manualText(obligationTextLimits.title),
  kind: z.enum(["deadline", "recurring"]),
  cadence: z
    .enum(["daily", "weekly", "monthly", "quarterly", "yearly"])
    .nullable(),
  due_on: civilDate,
  owner_id: id,
  rule_reference: manualText(obligationTextLimits.rule_reference),
  source_citation: manualText(obligationTextLimits.source_citation),
  last_reviewed_on: civilDate,
};

export function validSchedule({
  kind,
  cadence,
}: {
  kind: z.output<typeof details.kind>;
  cadence: z.output<typeof details.cadence>;
}): boolean {
  return (kind === "deadline") === (cadence === null);
}

const schedule = z.object({ kind: details.kind, cadence: details.cadence });

export const obligationFields = z.strictObject(details).refine(validSchedule, {
  path: ["cadence"],
  when: ({ value }) => schedule.safeParse(value).success,
});

export const evidenceSelection = z.strictObject({
  documentId: id,
  versionId: id,
});
