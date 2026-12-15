import {
  civilDateSchema,
  membershipRoleSchema,
  workspaceScopeSchema,
} from "@opencharter/core";
import { z } from "zod";

const maxLeadDays = 365;
const millisecondsPerDay = 86_400_000;
const invalidInput = "Invalid compliance deadline detection input";

const idSchema = z.guid().refine((value) => value === value.toLowerCase());
const inputSchema = z.strictObject({
  companyId: idSchema,
  targetObligationId: idSchema.optional(),
  now: z.iso.datetime({ offset: true }),
  timeZone: z.string().regex(/^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/u),
  leadDays: z.int().min(0).max(maxLeadDays),
  occurrences: z.array(z.unknown()),
});

const scopeFields = {
  companyId: idSchema,
  obligationId: idSchema,
  workspace: workspaceScopeSchema,
  privileged: z.boolean(),
  sourceType: z.string(),
};
const occurrenceScopeSchema = z.object(scopeFields);
const occurrenceStatusSchema = z.object({
  status: z.enum(["open", "completed"]),
});

function manualText(maxLength: number) {
  return z
    .string()
    .refine(
      (value) =>
        value.length <= maxLength * 2 &&
        [...value].length <= maxLength &&
        /\S/u.test(value) &&
        !/[\p{Cc}\u2028\u2029\uD800-\uDFFF]/u.test(value),
    );
}

const openOccurrenceSchema = z.strictObject({
  ...scopeFields,
  workspace: z.literal("compliance"),
  privileged: z.literal(false),
  sourceType: z.literal("manual"),
  status: z.literal("open"),
  revision: z.int().min(1).max(2_147_483_647),
  dueOn: civilDateSchema,
  reviewerRole: membershipRoleSchema,
  ruleReference: manualText(200),
  sourceCitation: manualText(1000),
  lastReviewedOn: civilDateSchema,
});

type DeadlineState = "approaching" | "due_today" | "overdue";

export type ComplianceDeadlineFinding = {
  kind: "manual_deadline";
  workspace: "compliance";
  companyId: string;
  obligationId: string;
  revision: number;
  dueOn: string;
  reviewerRole: z.output<typeof membershipRoleSchema>;
  state: DeadlineState;
  severity: "medium" | "high";
  proposedNextStep: string;
  factKey: string;
  factVersion: string;
  source: {
    type: "manual";
    trust: "untrusted";
    ruleReference: string;
    citation: string;
    lastReviewedOn: string;
  };
};

function localCivilDate(now: string, timeZone: string): string {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      calendar: "gregory",
      numberingSystem: "latn",
      timeZone,
      era: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(Date.parse(now));
  } catch {
    throw new Error(invalidInput);
  }

  const { era, year, month, day } = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  const date = `${year?.padStart(4, "0")}-${month}-${day}`;
  if (era !== "AD" || !civilDateSchema.safeParse(date).success) {
    throw new Error(invalidInput);
  }
  return date;
}

function civilDay(date: string): number {
  // UTC midnight is an ordinal for a civil date, independent of local day length.
  return Date.parse(`${date}T00:00:00Z`) / millisecondsPerDay;
}

export function detectManualDeadlines(
  input: unknown,
): ComplianceDeadlineFinding[] {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new Error(invalidInput);

  const { companyId, targetObligationId, occurrences } = parsed.data;
  const { now, timeZone, leadDays } = parsed.data;
  const today = civilDay(localCivilDate(now, timeZone));
  const seen = new Map<string, string>();
  const findings: ComplianceDeadlineFinding[] = [];

  for (const candidate of occurrences) {
    const scope = occurrenceScopeSchema.safeParse(candidate);
    if (!scope.success) throw new Error(invalidInput);
    const { obligationId } = scope.data;
    if (
      scope.data.companyId !== companyId ||
      scope.data.workspace !== "compliance" ||
      scope.data.privileged ||
      scope.data.sourceType !== "manual" ||
      (targetObligationId !== undefined && obligationId !== targetObligationId)
    ) {
      continue;
    }

    const status = occurrenceStatusSchema.safeParse(candidate);
    if (!status.success) throw new Error(invalidInput);
    const open = status.data.status === "open";
    const row = open ? openOccurrenceSchema.safeParse(candidate) : undefined;
    if (row && !row.success) throw new Error(invalidInput);

    // Verified open projections are serialized in schema order for duplicate comparison.
    const snapshot = row?.success ? JSON.stringify(row.data) : "completed";
    const previous = seen.get(obligationId);
    if (previous !== undefined) {
      if (previous !== snapshot) throw new Error(invalidInput);
      continue;
    }
    seen.set(obligationId, snapshot);
    if (!row?.success) continue;

    const {
      revision,
      dueOn,
      reviewerRole,
      ruleReference,
      sourceCitation,
      lastReviewedOn,
    } = row.data;
    const daysUntilDue = civilDay(dueOn) - today;
    if (daysUntilDue > leadDays) continue;

    let state: DeadlineState = "approaching";
    if (daysUntilDue < 0) state = "overdue";
    if (daysUntilDue === 0) state = "due_today";
    findings.push({
      kind: "manual_deadline",
      workspace: "compliance",
      companyId,
      obligationId,
      revision,
      dueOn,
      reviewerRole,
      state,
      severity: state === "overdue" ? "high" : "medium",
      proposedNextStep: "Review the recorded deadline with the designated reviewer.",
      factKey: `compliance:manual_deadline:${companyId}:${obligationId}`,
      factVersion: `${revision}:${dueOn}`,
      source: {
        type: "manual",
        trust: "untrusted",
        ruleReference,
        citation: sourceCitation,
        lastReviewedOn,
      },
    });
  }

  return findings.sort(
    (left, right) =>
      left.dueOn.localeCompare(right.dueOn, "en-US") ||
      left.obligationId.localeCompare(right.obligationId, "en-US"),
  );
}
