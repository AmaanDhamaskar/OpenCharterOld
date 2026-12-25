import { agentRunRequestSchema } from "@opencharter/core";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { decodeIntegerRpcJson } from "../../journal/rpc-json.ts";
import { claimsSchema, maxSequence } from "../../journal/schema.ts";
import { AgentJournalDenied } from "../../journal/transport.ts";
import { readClaims } from "../../readers/compliance/transport.ts";
import { micros } from "../../resume/history.ts";
import type { verifyClosureHistoryReceipts } from "../actions/index.ts";
import {
  maxReleaseReplyBytes,
  parseReleaseReply,
  type HistoryReleaseSelection,
} from "./release.ts";
import {
  AgentHistoryAccessError,
  AgentHistoryAuthenticationError,
  createHistoryTransport,
  HistoryReplyLost,
} from "./transport.ts";

export { AgentHistoryAccessError } from "./transport.ts";

const id = claimsSchema.shape.sub;
const sequence = z.int().min(0).max(maxSequence);
const timestamp = z
  .string()
  .regex(/T\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/u)
  .pipe(z.iso.datetime({ offset: true }))
  .refine((value) => !value.startsWith("0000-"));

const selection = z.strictObject({ run: agentRunRequestSchema, runId: id });
const bindingReply = z.tuple([
  z.strictObject({
    company_id: id,
    run_id: id,
    actor_id: id,
    membership_id: id,
    membership_updated_at: timestamp,
    workspace_scope: z.string(),
    task: z.string(),
    request_id: id,
    invocation_session_id: z
      .uuid()
      .refine((value) => value === value.toLowerCase()),
  }),
]);
const auditReply = z.tuple([
  z.strictObject({
    audit_id: id,
    audited_at: timestamp,
    last_sequence: sequence,
  }),
]);

type ReadReceipts = Parameters<
  typeof verifyClosureHistoryReceipts
>[0]["readReceipts"];

const receiptLookup = z.strictObject({
  p_company_id: id,
  p_actor_id: id,
  p_membership_id: id,
  p_membership_updated_at: timestamp,
  p_run_id: id,
  p_request_id: id,
  p_action_id: id,
  p_obligation_id: id,
  p_obligation_revision: z.int().positive().max(maxSequence),
  p_evidence_document_id: id,
  p_evidence_document_version_id: id,
  p_verified_claims: z.strictObject(claimsSchema.shape),
});

function denied(): never {
  throw new AgentHistoryAccessError("denied");
}

function failure(
  error: unknown,
  cancellation: AbortSignal,
  caller = cancellation,
) {
  if (cancellation.aborted || caller.aborted)
    return new AgentHistoryAccessError("cancelled");
  if (error instanceof AgentHistoryAccessError) return error;
  if (error instanceof AgentJournalDenied)
    return new AgentHistoryAccessError("denied");
  return new AgentHistoryAccessError("unavailable");
}

type Activity = { signal: AbortSignal; check: () => void };
const timeoutMs = 10_000;

/** Bind one private read to the current bearer and the original registration. */
export function createAgentHistoryAccess(env: NodeJS.ProcessEnv) {
  const transport = createHistoryTransport(env);
  if (!transport) return null;

  return {
    async verify(
      input: unknown,
      accessToken: string,
      cancellation: AbortSignal,
    ) {
      try {
        cancellation.throwIfAborted();
        const parsed = selection.safeParse(input);
        if (!parsed.success || accessToken.length > 8192) denied();
        const { run, runId } = parsed.data;
        const claims = Object.freeze(
          claimsSchema.parse(readClaims(accessToken)),
        );
        if (run.kind !== "interactive" || claims.sub !== run.userId) denied();

        const scope = Object.freeze({
          p_company_id: run.companyId,
          p_actor_id: claims.sub,
          p_membership_id: run.membershipId,
          p_membership_updated_at: run.membershipUpdatedAt,
          p_run_id: runId,
          p_verified_claims: claims,
        });
        const bindingArgs = {
          ...scope,
          p_workspace_scope: run.workspace,
          p_task: run.task,
        };

        async function within<Result>(
          caller: AbortSignal,
          work: (activity: Activity) => Promise<Result>,
        ) {
          const deadline = performance.now() + timeoutMs;
          const signal = AbortSignal.any([
            cancellation,
            caller,
            AbortSignal.timeout(timeoutMs),
          ]);
          const check = () => {
            signal.throwIfAborted();
            if (performance.now() >= deadline) throw new Error();
            if (Date.now() >= claims.exp * 1000) denied();
          };
          try {
            check();
            const result = await work({ signal, check });
            check();
            return result;
          } catch (error) {
            throw failure(error, cancellation, caller);
          }
        }

        const readBinding = async ({ signal, check }: Activity) => {
          try {
            await transport.verifyUser(accessToken, claims.sub, signal);
          } catch (error) {
            if (error instanceof AgentJournalDenied)
              throw new AgentHistoryAuthenticationError();
            throw error;
          }
          check();
          const body = await transport.rpc("binding", bindingArgs, signal);
          check();
          const [row] = bindingReply.parse(decodeIntegerRpcJson(body));
          if (
            row.company_id !== scope.p_company_id ||
            row.run_id !== scope.p_run_id ||
            row.actor_id !== scope.p_actor_id ||
            row.membership_id !== scope.p_membership_id ||
            micros(row.membership_updated_at) !==
              micros(scope.p_membership_updated_at) ||
            row.workspace_scope !== bindingArgs.p_workspace_scope ||
            row.task !== bindingArgs.p_task
          ) {
            denied();
          }
          return row;
        };

        const initial = await within(cancellation, readBinding);
        const registration = Object.freeze({
          binding: Object.freeze({
            run: Object.freeze(run),
            runId,
            requestId: initial.request_id,
          }),
          originalSessionId: initial.invocation_session_id,
        });

        const recheck = async (activity: Activity) => {
          const current = await readBinding(activity);
          if (
            current.request_id !== registration.binding.requestId ||
            current.invocation_session_id !== registration.originalSessionId
          ) {
            denied();
          }
        };

        const readReceipts: ReadReceipts = (args, signal, maxBytes) =>
          within(signal, async (activity) => {
            const lookup = receiptLookup.parse(args);
            if (
              run.task !== "compliance_close" ||
              !isDeepStrictEqual(lookup.p_verified_claims, claims) ||
              lookup.p_company_id !== scope.p_company_id ||
              lookup.p_actor_id !== scope.p_actor_id ||
              lookup.p_membership_id !== scope.p_membership_id ||
              lookup.p_membership_updated_at !==
                scope.p_membership_updated_at ||
              lookup.p_run_id !== runId ||
              lookup.p_request_id !== registration.binding.requestId
            ) {
              denied();
            }
            await recheck(activity);
            const payload = { ...lookup, ...scope };
            return transport.rpc(
              "receipts",
              payload,
              activity.signal,
              maxBytes,
            );
          });

        return Object.freeze({
          registration,
          viewerClaims: claims,
          recheck: (signal: AbortSignal) => within(signal, recheck),
          readReceipts,
          verifyRelease: (
            release: HistoryReleaseSelection,
            signal: AbortSignal,
          ) =>
            within(signal, async (activity) => {
              const { audit, runStatus, resources, expectedState } = release;
              const args = {
                ...bindingArgs,
                p_request_id: registration.binding.requestId,
                p_last_sequence: audit.last_sequence,
                p_run_status: runStatus,
                p_audit_id: audit.audit_id,
                p_resources: resources,
                p_expected_resource_state: expectedState,
              };
              const body = await transport.rpc(
                "release",
                args,
                activity.signal,
                maxReleaseReplyBytes,
              );
              activity.check();
              const reply = parseReleaseReply(body);
              if (
                reply.company_id !== scope.p_company_id ||
                reply.run_id !== runId ||
                reply.request_id !== registration.binding.requestId ||
                reply.last_sequence !== audit.last_sequence ||
                reply.run_status !== runStatus ||
                reply.audit_id !== audit.audit_id ||
                (reply.closure_receipt !== null) !==
                  (resources.kind === "closure") ||
                (expectedState !== undefined &&
                  reply.resource_state !== expectedState)
              ) {
                denied();
              }
              return reply;
            }),
          auditRead: (lastSequence: number, signal: AbortSignal) =>
            within(signal, async (activity) => {
              const args = {
                ...bindingArgs,
                p_last_sequence: sequence.parse(lastSequence),
                p_audit_id: randomUUID(),
              };
              await recheck(activity);

              const receipt = async (procedure: "record" | "confirm") => {
                activity.check();
                const body = await transport.rpc(
                  procedure,
                  args,
                  activity.signal,
                );
                activity.check();
                const [row] = auditReply.parse(decodeIntegerRpcJson(body));
                if (
                  row.audit_id !== args.p_audit_id ||
                  row.last_sequence !== args.p_last_sequence
                ) {
                  denied();
                }
                return row;
              };

              let recorded;
              try {
                recorded = await receipt("record");
              } catch (error) {
                if (!(error instanceof HistoryReplyLost)) throw error;
                // A later transaction can still see a write with a lost reply.
              }
              const confirmed = await receipt("confirm");
              if (
                recorded &&
                micros(recorded.audited_at) !== micros(confirmed.audited_at)
              ) {
                denied();
              }
              return Object.freeze(confirmed);
            }),
        });
      } catch (error) {
        throw failure(error, cancellation);
      }
    },
  };
}
