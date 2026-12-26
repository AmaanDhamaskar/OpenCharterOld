import { workspaceScopeSchema, type AgentRunGrant } from "@opencharter/core";
import { z } from "zod";
import { claimsSchema, sessionSchema } from "../journal/schema.ts";
import {
  AccessDenied,
  readClaims,
  type createComplianceTransport,
} from "./compliance/transport.ts";

const runReceipt = z.tuple([
  z.strictObject({
    run_id: claimsSchema.shape.sub,
    workspace_scope: workspaceScopeSchema,
    task: z.string().max(32),
    status: z.enum(["queued", "running", "succeeded", "failed", "cancelled"]),
    created_at: z.iso.datetime({ offset: true }),
  }),
]);

type RunTransport = Pick<
  NonNullable<ReturnType<typeof createComplianceTransport>>,
  "verifyUser" | "readRun"
>;

/** Bind the authenticated session and database run to the original grant. */
export function bindAgentReadSession(
  session: unknown,
  originalSessionId: string,
  grant: AgentRunGrant,
  transport: RunTransport,
) {
  const { run, runId, accessToken } = sessionSchema.parse(session);
  if (
    run.kind !== "interactive" ||
    grant.kind !== run.kind ||
    grant.task !== run.task ||
    grant.workspace !== run.workspace ||
    grant.companyId !== run.companyId ||
    grant.userId !== run.userId ||
    grant.membershipId !== run.membershipId ||
    grant.membershipUpdatedAt !== run.membershipUpdatedAt
  ) {
    throw new AccessDenied();
  }

  const claims = claimsSchema.safeParse(readClaims(accessToken));
  if (
    !claims.success ||
    claims.data.sub !== run.userId ||
    claims.data.session_id !== originalSessionId
  ) {
    throw new AccessDenied();
  }

  const expiry = claims.data.exp * 1000;
  const args = {
    p_company_id: run.companyId,
    p_actor_id: run.userId,
    p_membership_id: run.membershipId,
    p_membership_updated_at: run.membershipUpdatedAt,
    p_workspace_scope: run.workspace,
    p_task: run.task,
    p_run_id: runId,
  };
  function checkExpiry(signal: AbortSignal) {
    signal.throwIfAborted();
    if (expiry <= Date.now()) throw new AccessDenied();
  }

  return {
    run,
    runId,
    accessToken,
    expiry,
    checkExpiry,
    verifyUser(signal: AbortSignal) {
      checkExpiry(signal);
      return transport.verifyUser(accessToken, run.userId, signal);
    },
    async checkRun(signal: AbortSignal) {
      checkExpiry(signal);
      const { data } = await transport.readRun(accessToken, args, signal);
      const [receipt] = runReceipt.parse(data);
      if (
        receipt.run_id !== runId ||
        receipt.workspace_scope !== run.workspace ||
        receipt.task !== run.task ||
        (receipt.status !== "queued" && receipt.status !== "running")
      ) {
        throw new AccessDenied();
      }
      checkExpiry(signal);
    },
  };
}

export type BoundAgentReadSession = ReturnType<typeof bindAgentReadSession>;
