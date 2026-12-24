import { workspaceScopesSchema } from "@opencharter/core";
import { z } from "zod";
import { id, type BudgetActivity } from "../budget/rpc.ts";

const scheduleVersionSchema = z
  .string()
  .refine(
    (value) =>
      /^[1-9]\d{0,18}$/u.test(value) &&
      BigInt(value) <= 9_223_372_036_854_775_807n,
  );

const identity = {
  company_id: id,
  run_id: id,
  job_id: id,
  invocation_id: z.uuidv4(),
  attempt: z.int().min(1).max(4),
  actor_id: id,
  membership_id: id,
  membership_updated_at: z.iso
    .datetime({ offset: true })
    .refine(
      (value) =>
        /:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/u.test(value) &&
        Number.isFinite(Date.parse(value)),
    )
    .transform((value) => {
      const fraction = /\.(\d+)/u.exec(value)?.[1] ?? "";
      const second = new Date(value).toISOString().slice(0, 19);
      return second + "." + fraction.padEnd(6, "0") + "Z";
    }),
  role: z.literal("admin"),
  workspace_scopes: workspaceScopesSchema,
  schedule_id: id,
  schedule_version: scheduleVersionSchema,
};

const recordIntegrityBinding = z.strictObject({
  ...identity,
  job_kind: z.literal("record_integrity_sweep"),
  workspace: z.literal("equity"),
  task: z.literal("record_integrity"),
});
const complianceBinding = z.strictObject({
  ...identity,
  job_kind: z.literal("compliance_sweep"),
  workspace: z.literal("compliance"),
  task: z.literal("compliance_deadlines"),
});
const sweepBinding = z.discriminatedUnion("job_kind", [
  recordIntegrityBinding,
  complianceBinding,
]);

const firstPage = {
  revision: z.string().regex(/^[0-9a-f]{64}$/u),
  targets: z.array(z.unknown()).max(16).nullable(),
  offset: z.literal(0),
  next_offset: z.literal(1).nullable(),
  complete: z.boolean(),
  items: z.array(z.unknown()).max(1),
};
const sweepEnrollmentPage = z
  .discriminatedUnion("job_kind", [
    recordIntegrityBinding.extend({
      ...firstPage,
      ledger_revision: z.union([z.literal("0"), scheduleVersionSchema]),
    }),
    complianceBinding.extend({ ...firstPage, ledger_revision: z.null() }),
  ])
  .refine(
    (page) =>
      page.complete === (page.next_offset === null) &&
      (page.complete || page.items.length === 1),
  );

type SweepBinding = z.output<typeof sweepBinding>;
type Owner = Pick<
  SweepBinding,
  "company_id" | "run_id" | "job_id" | "invocation_id" | "attempt" | "job_kind"
>;

const callId = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/u);
const positive = z.int().positive();
const reportedCount = z.int().nonnegative().nullable();
const reserve = z.strictObject({
  p_call_id: callId,
  p_input_tokens: positive,
  p_output_tokens: positive,
  p_cost_usd_micros: positive,
  p_input_token_limit: positive,
  p_output_token_limit: positive,
  p_run_cost_limit_usd_micros: positive,
  p_monthly_ceiling_usd_micros: positive,
});
const settle = z.strictObject({
  p_call_id: callId,
  p_outcome: z.enum(["reported", "uncertain", "invalid"]),
  p_reported_input_tokens: reportedCount,
  p_reported_output_tokens: reportedCount,
  p_reported_cost_usd_micros: z
    .union([z.int().nonnegative(), z.string().regex(/^[1-9]\d{0,18}$/u)])
    .nullable(),
});
export const sweepBudgetOperation = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("reserveSweep"), args: reserve }),
  z.strictObject({ operation: z.literal("settleSweep"), args: settle }),
]);

export type SweepBudgetOperation = z.output<typeof sweepBudgetOperation>;

type SweepBudgetDatabase = {
  reserve(
    args: z.output<typeof reserve>,
    activity: BudgetActivity,
  ): Promise<unknown>;
  settle(
    args: z.output<typeof settle>,
    activity: BudgetActivity,
  ): Promise<unknown>;
  check(): void;
};

export function bindSweepBudgetGrant(
  binding: unknown,
  owner: Owner,
  privateValues: readonly string[],
) {
  const parsed = sweepBinding.safeParse(binding);
  if (parsed.success) return projectGrant(parsed.data, owner, privateValues);
}

/** Project only the enrollment from the bounded T57 response. */
export function readSweepBudgetGrant(
  reply: unknown,
  owner: Owner,
  privateValues: readonly string[],
) {
  const parsed = sweepEnrollmentPage.safeParse(reply);
  if (parsed.success) return projectGrant(parsed.data, owner, privateValues);
}

function projectGrant(
  binding: SweepBinding,
  owner: Owner,
  privateValues: readonly string[],
) {
  const {
    company_id: companyId,
    run_id: runId,
    job_id: jobId,
    invocation_id: invocationId,
    attempt,
    job_kind: jobKind,
    actor_id: userId,
    membership_id: membershipId,
    membership_updated_at: membershipUpdatedAt,
    role,
    workspace_scopes,
    workspace,
    task,
    schedule_id: scheduleId,
    schedule_version: scheduleVersion,
  } = binding;
  if (
    companyId !== owner.company_id ||
    runId !== owner.run_id ||
    jobId !== owner.job_id ||
    invocationId !== owner.invocation_id ||
    attempt !== owner.attempt ||
    jobKind !== owner.job_kind
  ) {
    return undefined;
  }

  const member = { companyId, userId, membershipId, membershipUpdatedAt };
  const scope = { workspace, task };
  const authority = {
    companyId,
    userId,
    access: "membership",
    membership: {
      companyId,
      userId,
      id: membershipId,
      updatedAt: membershipUpdatedAt,
      role,
      workspace_scopes,
    },
    schedule: { ...member, id: scheduleId, enabled: true, scope },
  };
  const run = { ...member, ...scope, scheduleId, kind: "scheduled" };
  const pin = JSON.stringify({ authority, run, scheduleVersion });
  if (privateValues.some((value) => pin.includes(value))) return undefined;
  return { authority, run, runId, pin };
}

export type OwnedSweepBudget = Omit<
  NonNullable<ReturnType<typeof bindSweepBudgetGrant>>,
  "pin"
> & {
  database: SweepBudgetDatabase;
  signal: AbortSignal;
  track<Value>(work: () => Promise<Value>): Promise<Value>;
};
