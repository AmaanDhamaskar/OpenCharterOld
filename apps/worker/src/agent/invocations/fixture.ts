import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { z } from "zod";
import type { agentJobClaimSchema } from "./index.ts";

type Claims = {
  sub: string;
  role: string;
  is_anonymous: boolean;
  session_id: string;
};

type Args = {
  p_company_id: string;
  p_run_id: string;
  p_fence: string;
  p_verified_claims?: Claims;
  p_job_id?: string;
  p_lease_token?: string;
  p_invocation_id?: string;
  p_status?: string;
};

type Receipt = {
  company_id: string;
  run_id: string;
  job_id: string | null;
  invocation_id: string;
  expires_at: string;
};

type Reply = Receipt & { server_now?: string };

type JobClaim = z.output<typeof agentJobClaimSchema>;
type ClaimArgs = {
  [Field in keyof JobClaim as `p_${Field}`]: JobClaim[Field];
};

type Owner = { fence: string; token: string | undefined; grant: Receipt };
type Operation = "acquire" | "verify" | "release" | "finish";
const procedures = new Map<string, Operation>([
  ["/rest/v1/rpc/acquire_agent_invocation", "acquire"],
  ["/rest/v1/rpc/verify_agent_invocation_timed", "verify"],
  ["/rest/v1/rpc/release_agent_invocation", "release"],
  ["/rest/v1/rpc/finish_agent_invocation", "finish"],
]);

export function invocationDatabase(
  companyId: string,
  runId: string,
  claims: Claims,
) {
  const calls: { operation: Operation; args: Args }[] = [];
  const jobs = new Map<
    string,
    { token: string; expiry: number; claim?: JobClaim }
  >();
  let owner: Owner | undefined;
  const state = {
    calls,
    claimChecks: [] as ClaimArgs[],
    claimReply: true as unknown,
    jobs,
    revoked: false,
    terminal: undefined as string | undefined,
    durationMs: 120_000,
    rollbackAcquire: false,
    now: () => Date.now(),
    beforeVerify: undefined as (() => void) | undefined,
    respond(
      _operation: Operation,
      _response: ServerResponse,
      _receipt: Reply,
      send: () => void,
    ) {
      send();
    },
  };

  function handle(
    path: string | undefined,
    value: unknown,
    response: ServerResponse,
  ) {
    if (path === "/rest/v1/rpc/verify_agent_job_claim") {
      const args = value as ClaimArgs;
      state.claimChecks.push(args);
      const job = jobs.get(args.p_job_id);
      if (
        !job?.claim ||
        job.expiry <= state.now() ||
        state.revoked ||
        state.terminal ||
        args.p_company_id !== companyId ||
        args.p_run_id !== runId ||
        args.p_lease_token !== job.token ||
        args.p_kind !== job.claim.kind ||
        args.p_decision_id !== job.claim.decision_id ||
        args.p_attempt !== job.claim.attempt ||
        args.p_lease_expires_at !== job.claim.lease_expires_at
      ) {
        response.writeHead(404).end();
      } else {
        response
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(state.claimReply));
      }
      return true;
    }
    const operation = procedures.get(path ?? "");
    if (!operation) return false;
    const args = value as Args;
    calls.push({ operation, args });
    if (operation === "verify") state.beforeVerify?.();
    const now = state.now();
    const job = jobs.get(args.p_job_id ?? "");
    const interactive = args.p_job_id === undefined;
    const allowed = interactive
      ? args.p_lease_token === undefined &&
        args.p_verified_claims?.sub === claims.sub &&
        args.p_verified_claims.session_id === claims.session_id &&
        args.p_verified_claims.is_anonymous === false &&
        args.p_verified_claims.role === "authenticated"
      : args.p_verified_claims === undefined &&
        job?.token === args.p_lease_token &&
        (job?.expiry ?? 0) > now;
    const expected =
      owner && Date.parse(owner.grant.expires_at) > now ? owner : undefined;
    const owns =
      expected &&
      expected.fence === args.p_fence &&
      expected.grant.job_id === (args.p_job_id ?? null) &&
      expected.token === args.p_lease_token;
    if (
      !allowed ||
      state.revoked ||
      state.terminal ||
      args.p_company_id !== companyId ||
      args.p_run_id !== runId ||
      (operation === "acquire"
        ? expected && !owns
        : !owns || expected?.grant.invocation_id !== args.p_invocation_id)
    ) {
      response.writeHead(404).end();
      return true;
    }

    const grant = expected?.grant ?? {
      company_id: companyId,
      run_id: runId,
      job_id: args.p_job_id ?? null,
      invocation_id: randomUUID(),
      expires_at: new Date(
        Math.min(now + state.durationMs, job?.expiry ?? Infinity),
      ).toISOString(),
    };
    if (operation === "acquire" && !state.rollbackAcquire) {
      owner = { fence: args.p_fence, token: args.p_lease_token, grant };
    }
    if (operation === "release" || operation === "finish") {
      owner = undefined;
      if (operation === "finish") state.terminal = args.p_status;
    }
    const reply =
      operation === "verify"
        ? { ...grant, server_now: new Date(now).toISOString() }
        : grant;
    state.respond(operation, response, reply, () => {
      if (operation === "release" || operation === "finish") {
        response.writeHead(204, { "Content-Range": "0-0/*" }).end();
      } else {
        response
          .writeHead(200, {
            "Content-Type": "application/json",
            "Content-Range": "0-0/*",
          })
          .end(JSON.stringify(reply));
      }
    });
    return true;
  }

  return {
    state,
    handle,
    registerClaim(claim: JobClaim) {
      jobs.set(claim.job_id, {
        token: claim.lease_token,
        expiry: Date.parse(claim.lease_expires_at),
        claim: { ...claim },
      });
    },
  };
}
