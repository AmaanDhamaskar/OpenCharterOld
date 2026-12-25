import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  CompanyKeyWrapper,
  WrappedCompanyKey,
} from "@opencharter/signing";
import { z } from "zod";
import { actionResolution } from "../actions/schema.ts";
import { createActionTransport } from "../actions/transport.ts";
import type { BudgetActivity } from "../budget/rpc.ts";
import type { RunInvocationOwnership } from "../checkpoints/invoke.ts";
import {
  bindInteractiveKeyInitializer,
  type InteractiveKeyInitializer,
} from "../journal/interactive-key.ts";
import {
  readJournalKeyReceipt,
  wrapJournalKeyCandidate,
} from "../journal/key-receipt.ts";
import {
  claimsSchema,
  sessionSchema,
  type AgentJournalSession,
} from "../journal/schema.ts";
import { createJournalTransport } from "../journal/transport.ts";
import { readClaims } from "../readers/compliance/transport.ts";
import {
  type DecisionLineage,
  type DecisionOutcome,
  type ReadDecisionLineage,
  readExactDecisionLineage,
} from "./decision-lineage.ts";
import {
  checkJobJournalReply,
  jobJournalOperation,
  type JobJournalRequest,
} from "./job-journal.ts";
import {
  bindSweepBudgetGrant,
  projectSweepGrant,
  sweepBudgetOperation,
  type OwnedSweepBudget,
  type SweepBudgetOperation,
} from "./sweep-budget.ts";
import { parseSweepPage } from "./sweep-facts-schema.ts";
import {
  createOwnedSweepReader,
  type OwnedSweepReader,
} from "./sweep-facts.ts";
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
export const agentJobClaimSchema = z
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
type OwnedJobJournalRequest = JobJournalRequest & {
  readonly check: () => void;
  readKey(
    companyId: string,
    runId: string,
    companyKeys: CompanyKeyWrapper,
    signal: AbortSignal,
    allowInitialize: boolean,
  ): Promise<unknown>;
};
type BindSweepBudget = (
  binding: unknown,
) => Promise<OwnedSweepBudget | undefined>;
type Authority =
  | { kind: "interactive"; session: AgentJournalSession }
  | { kind: "job"; claim: unknown }
  | { kind: "verifiedJob"; claim: unknown; onWorkAbort: () => void };
type Work<Result> = (ownership: RunInvocationOwnership) => Promise<Result>;
type Finish<Result> = (result: Result) => RunStatus | undefined;
type DurableDecision<Result> = (result: Result) => DecisionLineage | undefined;
export type TrackJobCleanup = (cleanup: Promise<void>) => void;

type Completion<Result> = {
  finish?: Finish<Result>;
  durableResult?: DurableDecision<Result>;
  trackCleanup?: TrackJobCleanup;
};

function timestampMicros(value: string) {
  // After validation, Date.parse retains the whole milliseconds and any offset.
  const subMs = /\.\d{3}(\d{1,3})/u.exec(value)?.[1] ?? "";
  return BigInt(Date.parse(value)) * 1_000n + BigInt(subMs.padEnd(3, "0"));
}

function unavailable() {
  return new Error("AGENT_INVOCATION_UNAVAILABLE");
}

export function createAgentInvocationGuard(env: NodeJS.ProcessEnv) {
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const transport = createInvocationTransport(env);
  const journal = createJournalTransport(env);
  const actions = createActionTransport(env);
  if (!transport || !journal || !actions || !serviceKey || !anonKey) {
    return null;
  }
  const post = transport;
  const verifyUser = journal.verifyUser;
  const journalRpc = journal.rpc;
  const resolveAction = actions.resolve;
  const journals = new WeakMap<
    RunInvocationOwnership,
    OwnedJobJournalRequest
  >();
  const decisionReaders = new WeakMap<
    RunInvocationOwnership,
    ReadDecisionLineage
  >();
  const sweepBudgets = new WeakMap<RunInvocationOwnership, BindSweepBudget>();
  const sweepReaders = new WeakMap<RunInvocationOwnership, OwnedSweepReader>();
  const keys = [serviceKey, anonKey];

  async function own<Result>(
    authority: Authority,
    callerSignal: AbortSignal,
    work: Work<Result>,
    completion: Completion<Result>,
  ) {
    const owner = new AbortController();
    const signal = AbortSignal.any([callerSignal, owner.signal]);
    let deadline = performance.now() + invocationLimitMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let callbackActive = false;
    let outstandingWork = 0;

    function check() {
      if (performance.now() >= deadline) owner.abort();
      if (signal.aborted) throw unavailable();
    }

    function checkActive() {
      check();
      if (!callbackActive) throw unavailable();
    }

    async function track<Value>(work: () => Promise<Value>) {
      checkActive();
      outstandingWork++;
      try {
        return await work();
      } finally {
        outstandingWork--;
      }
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
      abortOnError = true,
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
        if (abortOnError) owner.abort();
        throw unavailable();
      }
    }

    async function bind() {
      if (authority.kind !== "interactive") {
        const job = agentJobClaimSchema.parse(authority.claim);
        if (
          completion.durableResult !== undefined &&
          job.kind !== "action_resume"
        ) {
          throw unavailable();
        }
        if (authority.kind === "verifiedJob") {
          const confirmed = await request((signal, check) =>
            post(
              {
                operation: "verifyJobClaim",
                args: {
                  p_company_id: job.company_id,
                  p_run_id: job.run_id,
                  p_job_id: job.job_id,
                  p_lease_token: job.lease_token,
                  p_kind: job.kind,
                  p_decision_id: job.decision_id,
                  p_attempt: job.attempt,
                  p_lease_expires_at: job.lease_expires_at,
                },
              },
              signal,
              check,
            ),
          );
          if (confirmed !== true) throw unavailable();
        }
        return {
          job,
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
        job: null,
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
      let journalRequest: OwnedJobJournalRequest | undefined;
      let initializeKey: InteractiveKeyInitializer | undefined;
      let decisionJob:
        | {
            read: ReadDecisionLineage;
            outcome(lineage: DecisionLineage): DecisionOutcome;
            settle(outcome: DecisionOutcome): Promise<void>;
          }
        | undefined;
      let bindSweepBudget: BindSweepBudget | undefined;
      let sweepReader: OwnedSweepReader | undefined;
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

        const { job } = binding;
        const claims = binding.args.p_verified_claims;
        if (!job && claims) {
          initializeKey = (scope, wrapped, parent) =>
            track(async () => {
              if (
                scope.p_company_id !== binding.companyId ||
                scope.p_run_id !== binding.runId ||
                scope.p_verified_claims.session_id !== claims.session_id ||
                scope.p_verified_claims.sub !== claims.sub
              ) {
                throw unavailable();
              }
              await verify(parent);
              return request(
                (signal, checkDispatch) =>
                  journalRpc(
                    "key",
                    {
                      ...scope,
                      p_invocation_id: grant.invocation_id,
                      p_fence: fence,
                      p_wrapped_key: wrapped,
                    },
                    1,
                    signal,
                    checkDispatch,
                  ),
                parent,
                false,
              ).finally(() => verify(parent));
            });
        }
        if (job && job.kind !== "interactive") {
          const lease = {
            p_company_id: job.company_id,
            p_run_id: job.run_id,
            p_job_id: job.job_id,
            p_lease_token: job.lease_token,
          };
          const privateValues = [
            ...keys,
            job.lease_token,
            fence,
            grant.invocation_id,
          ];
          let actionId: string | null = null;
          const decisionId = job.decision_id;

          async function whileOwned<Value>(
            parent: AbortSignal,
            send: (
              signal: AbortSignal,
              checkDispatch: () => void,
            ) => Promise<Value>,
            verificationSignal = parent,
          ) {
            await verify(verificationSignal);
            // A failed RPC may have committed. Keep ownership for recovery.
            const value = await request(send, parent, false).finally(() =>
              verify(verificationSignal),
            );
            checkActive();
            if (parent.aborted) throw unavailable();
            return value;
          }

          if (
            job.kind === "record_integrity_sweep" ||
            job.kind === "compliance_sweep"
          ) {
            const sweepOwner = {
              company_id: job.company_id,
              run_id: job.run_id,
              job_id: job.job_id,
              invocation_id: grant.invocation_id,
              attempt: job.attempt,
              job_kind: job.kind,
            };
            const sweepArgs = {
              ...lease,
              p_invocation_id: grant.invocation_id,
              p_fence: fence,
            };
            let pinned: string | undefined;

            function pinEnrollment(pin: string) {
              checkActive();
              if (pinned !== undefined && pinned !== pin) throw unavailable();
              pinned = pin;
            }

            sweepReader = createOwnedSweepReader({
              owner: sweepOwner,
              privateValues,
              exchange: (call, parent) =>
                whileOwned(parent, (signal, check) =>
                  post(
                    {
                      operation: call.operation,
                      args: { ...sweepArgs, ...call.args },
                    },
                    signal,
                    check,
                  ),
                ),
              pinEnrollment,
              track,
              check: checkActive,
            });

            async function exchangeBudget(
              input: SweepBudgetOperation,
              activity: BudgetActivity,
            ) {
              checkActive();
              activity.check();
              const call = sweepBudgetOperation.parse(input);
              const payload = JSON.stringify(call.args);
              if (privateValues.some((value) => payload.includes(value))) {
                throw unavailable();
              }

              const reply = await whileOwned(
                activity.signal,
                async (signal, checkDispatch) => {
                  activity.check();
                  return post(
                    {
                      operation: call.operation,
                      args: { ...call.args, ...sweepArgs },
                    },
                    signal,
                    checkDispatch,
                  );
                },
                // A short accounting deadline cannot cancel ownership.
                signal,
              );
              activity.check();
              const data = JSON.stringify(reply);
              if (privateValues.some((value) => data.includes(value))) {
                throw unavailable();
              }
              return reply;
            }

            bindSweepBudget = async (binding) => {
              checkActive();
              const projected = bindSweepBudgetGrant(
                binding,
                sweepOwner,
                privateValues,
              );
              if (!projected || (pinned && pinned !== projected.pin)) {
                return undefined;
              }

              const { pin, ...context } = projected;
              if (pinned === undefined) {
                const verified = await track(async () => {
                  const args = {
                    p_offset: 0,
                    p_limit: 1,
                    p_expected_revision: null,
                  };
                  const reply = await whileOwned(signal, (signal, check) =>
                    post(
                      {
                        operation: "readSweepFacts",
                        args: { ...sweepArgs, ...args },
                      },
                      signal,
                      check,
                    ),
                  );
                  try {
                    const page = parseSweepPage(reply, args, privateValues);
                    return projectSweepGrant(
                      page.binding,
                      sweepOwner,
                      privateValues,
                    );
                  } catch {
                    return undefined;
                  }
                });
                checkActive();
                if (verified?.pin !== pin || (pinned && pinned !== pin)) {
                  return undefined;
                }
                pinEnrollment(verified.pin);
              }
              return {
                ...context,
                signal,
                track,
                database: {
                  reserve: (args, activity) =>
                    track(() =>
                      exchangeBudget(
                        { operation: "reserveSweep", args },
                        activity,
                      ),
                    ),
                  settle: (args, activity) =>
                    track(() =>
                      exchangeBudget(
                        { operation: "settleSweep", args },
                        activity,
                      ),
                    ),
                  check: checkActive,
                },
              };
            };
          }

          async function resolvedAction(parent: AbortSignal) {
            const action = actionResolution.parse(
              await whileOwned(parent, (signal) =>
                resolveAction(lease, signal),
              ),
            );
            if (
              action.company_id !== lease.p_company_id ||
              action.run_id !== lease.p_run_id ||
              action.job_id !== lease.p_job_id ||
              action.decision_id !== decisionId ||
              action.action_id === action.replacement_action_id ||
              (actionId !== null && actionId !== action.action_id) ||
              Object.values(action).some(
                (value) => value !== null && privateValues.includes(value),
              )
            ) {
              throw unavailable();
            }
            actionId = action.action_id;
            return action;
          }

          if (job.kind === "action_resume" && decisionId !== null) {
            const decisionBinding = {
              ...lease,
              p_invocation_id: grant.invocation_id,
              p_fence: fence,
              p_decision_id: decisionId,
            };
            let latest: DecisionLineage | undefined;
            let reading = false;
            decisionJob = {
              read: (parent) =>
                track(async () => {
                  if (reading) throw unavailable();
                  reading = true;
                  latest = undefined;
                  try {
                    latest = await readExactDecisionLineage(
                      () => resolvedAction(parent),
                      (actionId) =>
                        whileOwned(parent, (signal, check) =>
                          post(
                            {
                              operation: "readDecisionLineage",
                              args: {
                                ...decisionBinding,
                                p_action_id: actionId,
                              },
                            },
                            signal,
                            check,
                          ),
                        ),
                      privateValues,
                    );
                    return latest;
                  } catch {
                    throw unavailable();
                  } finally {
                    reading = false;
                  }
                }),
              outcome(lineage) {
                if (
                  lineage !== latest ||
                  lineage.decision.status === "approved"
                ) {
                  throw unavailable();
                }
                return lineage.has_remaining_decision_work
                  ? "intermediate"
                  : "succeeded";
              },
              async settle(outcome) {
                const selectedAction = latest?.decision.action_id;
                if (!selectedAction || selectedAction !== actionId) {
                  throw unavailable();
                }
                await verify(signal);
                await request((signal, check) =>
                  post(
                    {
                      operation: "settleDecision",
                      args: {
                        ...decisionBinding,
                        p_action_id: selectedAction,
                        p_outcome: outcome,
                      },
                    },
                    signal,
                    check,
                  ),
                );
              },
            };
          }

          const requestJournal: JobJournalRequest = async (
            input,
            parent,
            ciphertextAllowance,
          ) => {
            checkActive();
            outstandingWork++;
            try {
              const call = jobJournalOperation.parse(input);
              const payload = JSON.stringify(call.args);
              if (
                (ciphertextAllowance !== undefined &&
                  (call.operation !== "read" ||
                    !Number.isSafeInteger(ciphertextAllowance) ||
                    ciphertextAllowance < 0)) ||
                (job.kind === "action_resume" &&
                  call.operation === "append" &&
                  call.args.p_purpose !== "checkpoint" &&
                  call.args.p_purpose !== "output") ||
                privateValues.some((value) => payload.includes(value))
              ) {
                throw unavailable();
              }

              if (job.kind === "action_resume" && actionId === null) {
                await resolvedAction(parent);
              }

              const maxRows =
                call.operation === "append" ? 1 : call.args.p_limit;
              return await whileOwned(parent, async (signal, checkDispatch) => {
                const reply = await post(
                  {
                    operation: call.operation,
                    args: {
                      ...call.args,
                      ...lease,
                      p_invocation_id: grant.invocation_id,
                      p_fence: fence,
                      p_action_id: actionId,
                      p_decision_id: job.decision_id,
                    },
                    maxRows,
                    ciphertextAllowance,
                  },
                  signal,
                  checkDispatch,
                );
                checkJobJournalReply(
                  call,
                  reply.rows,
                  job.company_id,
                  job.run_id,
                  privateValues,
                );
                return reply;
              });
            } catch {
              throw unavailable();
            } finally {
              outstandingWork--;
            }
          };
          const readKey: OwnedJobJournalRequest["readKey"] = (
            companyId,
            runId,
            companyKeys,
            parent,
            allowInitialize,
          ) =>
            track(async () => {
              try {
                if (companyId !== job.company_id || runId !== job.run_id) {
                  throw unavailable();
                }
                if (job.kind === "action_resume" && actionId === null) {
                  await resolvedAction(parent);
                }

                async function resolve(candidate?: WrappedCompanyKey) {
                  const reply = await whileOwned(parent, (signal, check) =>
                    post(
                      {
                        operation: "journalKey",
                        args: {
                          ...lease,
                          p_invocation_id: grant.invocation_id,
                          p_fence: fence,
                          p_action_id: actionId,
                          p_decision_id: decisionId,
                          ...(candidate && { p_wrapped_key: candidate }),
                        },
                      },
                      signal,
                      check,
                    ),
                  );
                  if (!reply) return null;
                  const payload = JSON.stringify(reply.rows);
                  if (privateValues.some((value) => payload.includes(value))) {
                    throw unavailable();
                  }
                  return readJournalKeyReceipt(reply.rows, companyId, runId);
                }

                const stored = await resolve();
                if (stored) return stored;
                if (!allowInitialize || job.kind === "action_resume") {
                  throw unavailable();
                }
                checkActive();
                parent.throwIfAborted();
                const candidate = wrapJournalKeyCandidate(
                  companyKeys,
                  companyId,
                );
                const proposed = await resolve(candidate);
                const confirmed = await resolve();
                if (!proposed || !isDeepStrictEqual(proposed, confirmed)) {
                  throw unavailable();
                }
                return confirmed;
              } catch {
                throw unavailable();
              }
            });
          journalRequest = Object.freeze(
            Object.assign(requestJournal, { check: checkActive, readKey }),
          );
        }
      } catch {
        throw unavailable();
      }

      let result: Result;
      let status: RunStatus | undefined;
      let outcome: DecisionOutcome | undefined;
      try {
        check();
        const ownership = Object.freeze({ signal, verify });
        callbackActive = true;
        const clearKey =
          initializeKey &&
          bindInteractiveKeyInitializer(ownership, initializeKey);
        if (journalRequest) journals.set(ownership, journalRequest);
        if (decisionJob) decisionReaders.set(ownership, decisionJob.read);
        if (bindSweepBudget) sweepBudgets.set(ownership, bindSweepBudget);
        if (sweepReader) sweepReaders.set(ownership, sweepReader);
        const onWorkAbort =
          authority.kind === "verifiedJob" ? authority.onWorkAbort : undefined;
        try {
          if (onWorkAbort)
            signal.addEventListener("abort", onWorkAbort, { once: true });
          result = await work(ownership);
        } finally {
          if (onWorkAbort) signal.removeEventListener("abort", onWorkAbort);
          callbackActive = false;
          clearKey?.();
          journals.delete(ownership);
          decisionReaders.delete(ownership);
          sweepBudgets.delete(ownership);
          sweepReaders.delete(ownership);
          if (outstandingWork > 0) owner.abort();
        }
        check();
        if (completion.durableResult !== undefined) {
          const durable = completion.durableResult(result);
          if (durable !== undefined) {
            if (!decisionJob) throw unavailable();
            outcome = decisionJob.outcome(durable);
          }
        } else {
          const selected = completion.finish?.(result);
          if (selected !== undefined) {
            if (decisionJob) throw unavailable();
            status = statusSchema.parse(selected);
          }
        }
      } catch (error) {
        // Hold the slot until the callback and its protected work settle.
        await settle();
        throw error;
      }

      // A failed settlement reply may follow a commit. Do not release or retry.
      if (outcome && decisionJob) await decisionJob.settle(outcome);
      else await settle(status);
      return { result, settlement: outcome ?? ("released" as const) };
    } finally {
      clearTimeout(timer);
      owner.abort();
    }
  }

  return {
    async interactive<Result>(
      session: AgentJournalSession,
      signal: AbortSignal,
      work: Work<Result>,
      finish?: Finish<Result>,
    ) {
      const { result } = await own(
        { kind: "interactive", session },
        signal,
        work,
        { finish },
      );
      return result;
    },
    jobJournal(ownership: RunInvocationOwnership) {
      const journalRequest = journals.get(ownership);
      if (!journalRequest) throw unavailable();
      journalRequest.check();
      return journalRequest;
    },
    sweepFacts(ownership: RunInvocationOwnership, signal: AbortSignal) {
      const reader = sweepReaders.get(ownership);
      if (!reader) throw unavailable();
      return reader(signal);
    },
    sweepBudget(ownership: RunInvocationOwnership, binding: unknown) {
      return sweepBudgets.get(ownership)?.(binding);
    },
    async decisionLineage(
      ownership: RunInvocationOwnership,
      signal: AbortSignal,
    ) {
      const read = decisionReaders.get(ownership);
      if (!read) throw unavailable();
      return read(signal);
    },
    verifiedJob<Result>(
      claim: unknown,
      signal: AbortSignal,
      work: Work<Result>,
      completion: Completion<Result>,
    ): Promise<{ result: Result; settlement: DecisionOutcome | "released" }> {
      return new Promise((resolve, reject) => {
        // The invocation still observes the callback and checks ownership before cleanup.
        const onWorkAbort = () => reject(unavailable());
        const cleanup = own(
          { kind: "verifiedJob", claim, onWorkAbort },
          signal,
          work,
          completion,
        ).then(resolve, reject);
        // The poller drains cleanup separately from the bounded result.
        completion.trackCleanup?.(cleanup);
      });
    },
    decisionJob<Result>(
      claim: unknown,
      signal: AbortSignal,
      work: Work<Result>,
      durableResult: DurableDecision<Result>,
    ) {
      return own({ kind: "job", claim }, signal, work, { durableResult });
    },
    async job<Result>(
      claim: unknown,
      signal: AbortSignal,
      work: Work<Result>,
      finish?: Finish<Result>,
    ) {
      const { result } = await own({ kind: "job", claim }, signal, work, {
        finish,
      });
      return result;
    },
  };
}
