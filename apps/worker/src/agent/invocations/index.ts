import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { RunInvocationOwnership } from "../checkpoints/invoke.ts";
import {
  claimsSchema,
  sessionSchema,
  type AgentJournalSession,
} from "../journal/schema.ts";
import { createJournalTransport } from "../journal/transport.ts";
import { readClaims } from "../readers/compliance/transport.ts";
import { createInvocationTransport, type RunStatus } from "./transport.ts";

const invocationLimitMs = 120_000;
const requestLimitMs = 10_000;

const id = claimsSchema.shape.sub;
const timestamp = z.iso
  .datetime({ offset: true })
  .refine(
    (value) => !/\.\d{7}/u.test(value) && Number.isFinite(Date.parse(value)),
  );
const receiptSchema = z.strictObject({
  company_id: id,
  run_id: id,
  job_id: id.nullable(),
  invocation_id: z.uuidv4(),
  expires_at: timestamp,
});
const jobSchema = z
  .strictObject({
    company_id: id,
    run_id: id,
    job_id: id,
    lease_token: z.uuidv4(),
    lease_expires_at: timestamp,
    attempt: z.int().min(1).max(4),
    decision_id: id.nullable(),
    kind: z.enum([
      "interactive",
      "action_resume",
      "record_integrity_sweep",
      "compliance_sweep",
    ]),
  })
  .refine(
    (job) => (job.kind === "action_resume") === (job.decision_id !== null),
  );
const statusSchema = z.enum(["succeeded", "failed", "cancelled"]);

type Receipt = z.output<typeof receiptSchema>;
type Authority =
  | { kind: "interactive"; session: AgentJournalSession }
  | { kind: "job"; claim: unknown };
type Work<Result> = (ownership: RunInvocationOwnership) => Promise<Result>;
type Finish<Result> = (result: Result) => RunStatus | undefined;

function unavailable() {
  return new Error("AGENT_INVOCATION_UNAVAILABLE");
}

export function createAgentInvocationGuard(env: NodeJS.ProcessEnv) {
  const transport = createInvocationTransport(env);
  const journal = createJournalTransport(env);
  if (!transport || !journal) return null;
  const post = transport;
  const verifyUser = journal.verifyUser;

  async function own<Result>(
    authority: Authority,
    callerSignal: AbortSignal,
    work: Work<Result>,
    finish?: Finish<Result>,
  ): Promise<Result> {
    const owner = new AbortController();
    const signal = AbortSignal.any([callerSignal, owner.signal]);
    let deadline = performance.now() + invocationLimitMs;
    let expiry = Infinity;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function check() {
      if (Date.now() >= expiry || performance.now() >= deadline) owner.abort();
      if (signal.aborted) throw unavailable();
    }

    function tighten(cutoff: number) {
      expiry = Math.min(expiry, cutoff);
      deadline = Math.min(deadline, performance.now() + (expiry - Date.now()));
      check();
      clearTimeout(timer);
      timer = setTimeout(
        () => owner.abort(),
        Math.ceil(deadline - performance.now()),
      );
      timer.unref();
    }

    async function request<Value>(
      send: (signal: AbortSignal, checkDispatch: () => void) => Promise<Value>,
      parent: AbortSignal = signal,
    ) {
      const bounded = AbortSignal.any([
        signal,
        parent,
        AbortSignal.timeout(requestLimitMs),
      ]);
      const requestDeadline = performance.now() + requestLimitMs;
      function checkDispatch() {
        check();
        if (bounded.aborted || performance.now() >= requestDeadline)
          throw unavailable();
      }
      try {
        checkDispatch();
        const value = await send(bounded, checkDispatch);
        checkDispatch();
        return value;
      } catch {
        owner.abort();
        throw unavailable();
      }
    }

    async function bind() {
      if (authority.kind === "job") {
        const job = jobSchema.parse(authority.claim);
        const leaseExpiry = Date.parse(job.lease_expires_at);
        tighten(leaseExpiry);
        return {
          companyId: job.company_id,
          runId: job.run_id,
          jobId: job.job_id,
          leaseExpiry,
          args: { p_job_id: job.job_id, p_lease_token: job.lease_token },
        };
      }

      const { run, runId, accessToken } = sessionSchema.parse(
        authority.session,
      );
      const { exp, ...claims } = claimsSchema.parse(readClaims(accessToken));
      if (run.kind !== "interactive" || claims.sub !== run.userId)
        throw unavailable();
      tighten(exp * 1000);
      await request((signal) => verifyUser(accessToken, run.userId, signal));
      return {
        companyId: run.companyId,
        runId,
        jobId: null,
        leaseExpiry: Infinity,
        args: { p_verified_claims: claims },
      };
    }

    try {
      let grant: Receipt;
      let verify: RunInvocationOwnership["verify"];
      let settle: (status?: RunStatus) => Promise<void>;
      try {
        tighten(Infinity);
        const binding = await bind();
        const fence = randomUUID();
        const args = {
          p_company_id: binding.companyId,
          p_run_id: binding.runId,
          p_fence: fence,
          ...binding.args,
        };
        const readGrant = (value: unknown) => {
          const receipt = receiptSchema.parse(value);
          if (
            receipt.company_id !== binding.companyId ||
            receipt.run_id !== binding.runId ||
            receipt.job_id !== binding.jobId ||
            receipt.invocation_id === fence ||
            ("p_lease_token" in args &&
              receipt.invocation_id === args.p_lease_token) ||
            Date.parse(receipt.expires_at) > binding.leaseExpiry
          ) {
            throw unavailable();
          }
          return receipt;
        };

        grant = readGrant(
          await request((signal, check) =>
            post({ operation: "acquire", args }, signal, check),
          ),
        );
        tighten(Date.parse(grant.expires_at));
        const owned = { ...args, p_invocation_id: grant.invocation_id };

        verify = async (parent) => {
          try {
            const current = readGrant(
              await request(
                (signal, check) =>
                  post({ operation: "verify", args: owned }, signal, check),
                parent,
              ),
            );
            if (
              current.invocation_id !== grant.invocation_id ||
              current.expires_at !== grant.expires_at
            ) {
              throw unavailable();
            }
            check();
          } catch {
            owner.abort();
            throw unavailable();
          }
        };
        settle = async (status) => {
          await verify(signal);
          await request((signal, check) =>
            post(
              status === undefined
                ? { operation: "release", args: owned }
                : { operation: "finish", args: { ...owned, p_status: status } },
              signal,
              check,
            ),
          );
        };
        // Acquisition replies alone do not authorize graph dispatch.
        await verify(signal);
      } catch {
        throw unavailable();
      }

      let result: Result;
      let status: RunStatus | undefined;
      try {
        check();
        result = await work(Object.freeze({ signal, verify }));
        check();
        const selected = finish?.(result);
        status =
          selected === undefined ? undefined : statusSchema.parse(selected);
      } catch (error) {
        // Hold the slot until the callback settles, including on append failure.
        await settle();
        throw error;
      }

      await settle(status);
      return result;
    } finally {
      clearTimeout(timer);
      owner.abort();
    }
  }

  return {
    interactive<Result>(
      session: AgentJournalSession,
      signal: AbortSignal,
      work: Work<Result>,
      finish?: Finish<Result>,
    ) {
      return own({ kind: "interactive", session }, signal, work, finish);
    },
    job<Result>(
      claim: unknown,
      signal: AbortSignal,
      work: Work<Result>,
      finish?: Finish<Result>,
    ) {
      return own({ kind: "job", claim }, signal, work, finish);
    },
  };
}
