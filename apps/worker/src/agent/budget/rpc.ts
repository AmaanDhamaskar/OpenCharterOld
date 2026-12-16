import { agentRunRequestSchema } from "@opencharter/core";
import { z } from "zod";

export const id = z.guid().refine((value) => value === value.toLowerCase());
const timestampShape = /T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/u;
const timestamp = z.iso
  .datetime({ offset: true })
  .refine(
    (value) => timestampShape.test(value) && Number.isFinite(Date.parse(value)),
  )
  .transform((value) => {
    const fraction = /\.(\d+)/u.exec(value)?.[1] ?? "";
    return {
      month: new Date(value).toISOString().slice(0, 7) + "-01",
      micros:
        BigInt(Date.parse(value)) * 1000n +
        BigInt(fraction.padEnd(6, "0").slice(3)),
    };
  });

export const scopeSchema = z.strictObject({
  run: agentRunRequestSchema,
  runId: id,
  claims: z.strictObject({
    sub: id,
    role: z.literal("authenticated"),
    is_anonymous: z.literal(false),
    session_id: id,
  }),
});

type Scope = z.output<typeof scopeSchema>;
type InteractiveRun = Extract<Scope["run"], { kind: "interactive" }>;
type IdentityArgs = Readonly<{
  p_company_id: string;
  p_actor_id: string;
  p_membership_id: string;
  p_membership_updated_at: string;
  p_workspace_scope: InteractiveRun["workspace"];
  p_task: InteractiveRun["task"];
  p_run_id: string;
  p_call_id: string;
  p_verified_claims: Readonly<Scope["claims"]>;
}>;

export type ReserveArgs = IdentityArgs &
  Readonly<{
    p_input_tokens: number;
    p_output_tokens: number;
    p_cost_usd_micros: number;
    p_input_token_limit: number;
    p_output_token_limit: number;
    p_run_cost_limit_usd_micros: number;
    p_monthly_ceiling_usd_micros: number;
  }>;

export type SettleArgs = IdentityArgs &
  Readonly<{
    p_outcome: "reported" | "uncertain" | "invalid";
    p_reported_input_tokens: number | null;
    p_reported_output_tokens: number | null;
    p_reported_cost_usd_micros: number | string | null;
  }>;

// The private adapter checks live authority and only resolves with all rows
// from a successful, committed RPC, decoded without losing integer precision.
export interface BudgetDatabase {
  rpc(
    ...request:
      | ["reserve_agent_model_call", ReserveArgs, AbortSignal]
      | ["settle_agent_model_call", SettleArgs, AbortSignal]
  ): Promise<unknown>;
}

const identity = {
  company_id: id,
  run_id: id,
  call_id: id,
  month_start: z.iso.date(),
};
const count = z.int().nonnegative();
export const reservationRows = z.tuple([
  z.strictObject({
    ...identity,
    reserved_at: timestamp,
    reserved_input_tokens: count.positive(),
    reserved_output_tokens: count.positive(),
    reserved_cost_usd_micros: count.positive(),
    state: z.literal("reserved"),
    created: z.literal(true),
  }),
]);
export const settlementRows = z.tuple([
  z.strictObject({
    ...identity,
    settled_at: timestamp,
    charged_input_tokens: count,
    charged_output_tokens: count,
    charged_cost_usd_micros: count,
    state: z.enum(["settled", "retained", "halted"]),
  }),
]);

export function matches(
  row: { company_id: string; run_id: string; call_id: string },
  args: IdentityArgs,
) {
  return (
    row.company_id === args.p_company_id &&
    row.run_id === args.p_run_id &&
    row.call_id === args.p_call_id
  );
}
