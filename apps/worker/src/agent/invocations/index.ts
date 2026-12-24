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
const timedReceiptSchema = receiptSchema.extend({ server_now: timestamp });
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

function timestampMicros(value: string) {
  // After validation, Date.parse retains the whole milliseconds and any offset.
  const subMs = /\.\d{3}(\d{1,3})/u.exec(value)?.[1] ?? "";
  return BigInt(Date.parse(value)) * 1_000n + BigInt(subMs.padEnd(3, "0"));
}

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
    let timer: ReturnType<typeof setTimeout> | undefined;

    function check() {
      if (performance.now() >= deadline) owner.abort();
      if (signal.aborted) throw unavailable();
    }

    function tighten(cutoff: number) {
      check();
      if (timer && cutoff >= deadline) return;
      deadline = Math.min(deadline, cutoff);
      const remainingMs = Math.floor(deadline - performance.now());
      if (remainingMs < 1) {
        owner.abort();
        throw unavailable();
      }
      clearTimeout(timer);
      timer = setTimeout(() => owner.abort(), remainingMs);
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
        return {
          companyId: job.company_id,
          runId: job.run_id,
          jobId: job.job_id,
          authorityExpiry: timestampMicros(job.lease_expires_at),
          args: { p_job_id: job.job_id, p_lease_token: job.lease_token },
        };
      }

      const { run, runId, accessToken } = sessionSchema.parse(
        authority.session,
      );
      const { exp, ...claims } = claimsSchema.parse(readClaims(accessToken));
      if (run.kind !== "interactive" || claims.sub !== run.userId)
        throw unavailable();
      await request((signal) => verifyUser(accessToken, run.userId, signal));
      return {
        companyId: run.companyId,
        runId,
        jobId: null,
        authorityExpiry: BigInt(exp) * 1_000_000n,
        args: { p_verified_claims: claims },
      };
    }

    try {
      let verify: RunInvocationOwnership["verify"];
      let settle: (status?: RunStatus) => Promise<void>;
      try {
        tighten(deadline);
        const binding = await bind();
        const fence = randomUUID();
        const args = {
          p_company_id: binding.companyId,
          p_run_id: binding.runId,
          p_fence: fence,
          ...binding.args,
        };
        const checkGrant = (receipt: Receipt) => {
          if (
            receipt.company_id !== binding.companyId ||
            receipt.run_id !== binding.runId ||
            receipt.job_id !== binding.jobId ||
            receipt.invocation_id === fence ||
            ("p_lease_token" in args &&
              receipt.invocation_id === args.p_lease_token)
          ) {
            throw unavailable();
          }
        };

        const grant = receiptSchema.parse(
          await request((signal, check) =>
            post({ operation: "acquire", args }, signal, check),
          ),
        );
        checkGrant(grant);
        const expiry = timestampMicros(grant.expires_at);
        if (binding.jobId !== null && expiry > binding.authorityExpiry) {
          throw unavailable();
        }
        const authorityCutoff =
          expiry < binding.authorityExpiry ? expiry : binding.authorityExpiry;
        const owned = { ...args, p_invocation_id: grant.invocation_id };

        verify = async (parent) => {
          try {
            const sentAt = performance.now();
            const current = timedReceiptSchema.parse(
              await request(
                (signal, check) =>
                  post({ operation: "verify", args: owned }, signal, check),
                parent,
              ),
            );
            checkGrant(current);
            if (
              current.invocation_id !== grant.invocation_id ||
              current.expires_at !== grant.expires_at
            ) {
              throw unavailable();
            }
            const remainingMs =
              (authorityCutoff - timestampMicros(current.server_now)) / 1_000n;
            if (remainingMs <= 0n) throw unavailable();
            // Anchor before the request to charge time spent in transit.
            tighten(sentAt + Number(remainingMs));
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
