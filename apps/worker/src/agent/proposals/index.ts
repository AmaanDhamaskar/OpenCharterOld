import { randomUUID } from "node:crypto";
import {
  parseAgentClosureSelection,
  type AgentRunGrant,
} from "@opencharter/core";
import { z } from "zod";
import { decodeUniqueJson } from "../journal/rpc-json.ts";
import { claimsSchema } from "../journal/schema.ts";
import { AgentJournalDenied } from "../journal/transport.ts";
import { ClosureRpcRefusal, createClosureTransport } from "./transport.ts";

const deadlineLimitMs = 10_000;
const id = z.guid().refine((value) => value === value.toLowerCase());
const revision = z.int().min(1).max(2_147_483_647);
const timestamp = z.iso
  .datetime({ offset: true })
  .refine((value) =>
    /^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/u.test(
      value,
    ),
  );
const bearer = z
  .string()
  .max(8192)
  .regex(/^[\w-]+\.[\w-]+\.[\w-]+(?![\s\S])/u);
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const expiryIntervalUs = 86_400_000_000n;

const selectionInput = {
  runId: id,
  sessionId: id,
  displayedObligation: z.strictObject({ id, revision }),
  selection: z.unknown(),
};
const prepareSchema = z.strictObject(selectionInput);
const preparedSchema = z.strictObject({
  ...selectionInput,
  companyId: id,
  userId: id,
  membershipId: id,
  membershipUpdatedAt: timestamp,
  requestId: id,
});

const runReceiptSchema = z.tuple([
  z.strictObject({
    run_id: id,
    workspace_scope: z.literal("compliance"),
    task: z.literal("compliance_close"),
    status: z.enum(["queued", "running"]),
    created_at: timestamp,
  }),
]);

const receiptSchema = z.tuple([
  z.strictObject({
    company_id: id,
    action_id: id,
    run_id: id,
    actor_id: id,
    membership_id: id,
    membership_updated_at: timestamp,
    effect: z.literal("close_obligation"),
    obligation_id: id,
    obligation_revision: revision,
    evidence_document_id: id,
    evidence_document_version_id: id,
    proposed_at: timestamp,
    expires_at: timestamp,
  }),
]);

const messages = {
  invalid: "The closure proposal request is invalid.",
  denied: "Closure proposal access was denied.",
  conflict: "The closure proposal receipts conflict.",
  unavailable: "The closure proposal could not be verified.",
  cancelled: "The closure proposal request was cancelled.",
  timeout: "The closure proposal request timed out.",
} as const;

export class AgentClosureProposalError extends Error {
  readonly code: keyof typeof messages;

  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.name = "AgentClosureProposalError";
    this.code = code;
  }
}

type Prepared = z.output<typeof preparedSchema>;

function parseSelection(grant: AgentRunGrant, input: Prepared["selection"]) {
  const selection = parseAgentClosureSelection(grant, input);
  if (!selection) throw new AgentClosureProposalError("invalid");
  return selection;
}

function decodeJwtClaims(source: string): unknown {
  decodeUniqueJson(source);
  return JSON.parse(
    source,
    (key: string, value: unknown, context?: { source?: string }) => {
      // Check the wire expiry before numeric rounding can hide a fraction.
      if (key === "exp" && !/^[1-9][0-9]*$/u.test(context?.source ?? "")) {
        return undefined;
      }
      return value;
    },
  );
}

function timestampMicros(value: string) {
  const wholeSecond = value.replace(/\.\d+/u, "");
  const fraction = /\.(\d+)/u.exec(value)?.[1] ?? "";
  const millis = Date.parse(wholeSecond);
  return BigInt(millis) * 1000n + BigInt(fraction.padEnd(6, "0"));
}

export function createAgentClosureProposer({
  env,
  timeoutMs = deadlineLimitMs,
}: {
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
}) {
  const transport = createClosureTransport(env);
  if (
    !transport ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > deadlineLimitMs
  ) {
    return null;
  }

  const { verifyUser, readRun, propose } = transport;

  return {
    prepare(grant: AgentRunGrant, input: unknown) {
      try {
        const { displayedObligation, selection, ...binding } =
          prepareSchema.parse(input);
        const selected = parseSelection(grant, selection);
        if (displayedObligation.id !== selected.obligationId) throw new Error();

        return Object.freeze({
          ...binding,
          companyId: grant.companyId,
          userId: grant.userId,
          membershipId: grant.membershipId,
          membershipUpdatedAt: grant.membershipUpdatedAt,
          displayedObligation: Object.freeze(displayedObligation),
          selection: Object.freeze({
            obligationId: selected.obligationId,
            evidence: Object.freeze(selected.evidence),
          }),
          requestId: randomUUID(),
        });
      } catch {
        throw new AgentClosureProposalError("invalid");
      }
    },

    async submit(
      grant: AgentRunGrant,
      input: unknown,
      userBearer: string,
      cancel?: AbortSignal,
    ) {
      const deadline = performance.now() + timeoutMs;
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout;
      const checkDeadline = () => {
        if (cancel?.aborted) throw new AgentClosureProposalError("cancelled");
        if (timeout.aborted || performance.now() >= deadline) {
          throw new AgentClosureProposalError("timeout");
        }
      };

      try {
        checkDeadline();
        const parsed = preparedSchema.safeParse(input);
        if (!parsed.success || !bearer.safeParse(userBearer).success) {
          throw new AgentClosureProposalError("invalid");
        }
        const prepared = parsed.data;
        const selection = parseSelection(grant, prepared.selection);
        if (prepared.displayedObligation.id !== selection.obligationId) {
          throw new AgentClosureProposalError("invalid");
        }
        if (
          prepared.companyId !== grant.companyId ||
          prepared.userId !== grant.userId ||
          prepared.membershipId !== grant.membershipId ||
          prepared.membershipUpdatedAt !== grant.membershipUpdatedAt
        ) {
          throw new AgentClosureProposalError("denied");
        }

        const jwt = Buffer.from(userBearer.split(".")[1], "base64url");
        const parsedClaims = claimsSchema.safeParse(
          decodeJwtClaims(utf8.decode(jwt)),
        );
        if (
          !parsedClaims.success ||
          parsedClaims.data.sub !== prepared.userId ||
          parsedClaims.data.session_id !== prepared.sessionId
        ) {
          throw new AgentClosureProposalError("denied");
        }
        const { exp, ...claims } = parsedClaims.data;
        const activity = {
          signal,
          check() {
            checkDeadline();
            if (exp * 1000 <= Date.now()) {
              throw new AgentClosureProposalError("denied");
            }
          },
        };

        const binding = {
          p_company_id: prepared.companyId,
          p_actor_id: prepared.userId,
          p_membership_id: prepared.membershipId,
          p_membership_updated_at: prepared.membershipUpdatedAt,
          p_run_id: prepared.runId,
        };
        const proposal = {
          ...binding,
          p_verified_claims: claims,
          p_request_id: prepared.requestId,
          p_obligation_id: selection.obligationId,
          p_obligation_revision: prepared.displayedObligation.revision,
          p_evidence_document_id: selection.evidence.document_id,
          p_evidence_document_version_id:
            selection.evidence.document_version_id,
        };

        async function verifyAuthority() {
          activity.check();
          await verifyUser(userBearer, prepared.userId, signal);
          const reply = await readRun(
            userBearer,
            {
              ...binding,
              p_workspace_scope: "compliance",
              p_task: "compliance_close",
            },
            activity,
          );
          const [run] = runReceiptSchema.parse(reply);
          if (run.run_id !== prepared.runId) {
            throw new AgentClosureProposalError("denied");
          }
          return run.created_at;
        }

        function validateReceipt(reply: unknown) {
          const [receipt] = receiptSchema.parse(reply);
          const proposed = timestampMicros(receipt.proposed_at);
          const expires = timestampMicros(receipt.expires_at);
          const now = BigInt(Date.now()) * 1000n;
          if (
            receipt.company_id !== binding.p_company_id ||
            receipt.actor_id !== binding.p_actor_id ||
            receipt.run_id !== binding.p_run_id ||
            receipt.membership_id !== binding.p_membership_id ||
            timestampMicros(receipt.membership_updated_at) !==
              timestampMicros(binding.p_membership_updated_at) ||
            receipt.obligation_id !== proposal.p_obligation_id ||
            receipt.obligation_revision !== proposal.p_obligation_revision ||
            receipt.evidence_document_id !== proposal.p_evidence_document_id ||
            receipt.evidence_document_version_id !==
              proposal.p_evidence_document_version_id ||
            proposed > now + 999n ||
            expires - proposed !== expiryIntervalUs ||
            expires <= now
          ) {
            throw new AgentClosureProposalError("unavailable");
          }
          return receipt;
        }

        const createdAt = timestampMicros(await verifyAuthority());
        const first = validateReceipt(await propose(proposal, activity));
        const confirmed = validateReceipt(await propose(proposal, activity));
        if (JSON.stringify(first) !== JSON.stringify(confirmed)) {
          throw new AgentClosureProposalError("conflict");
        }
        const finalCreatedAt = timestampMicros(await verifyAuthority());
        const proposedAt = timestampMicros(confirmed.proposed_at);
        const expiresAt = timestampMicros(confirmed.expires_at);
        const result = Object.freeze({
          ...confirmed,
          requestId: prepared.requestId,
        });
        if (createdAt !== finalCreatedAt || proposedAt < createdAt) {
          throw new AgentClosureProposalError("unavailable");
        }
        if (expiresAt <= BigInt(Date.now()) * 1000n) {
          throw new AgentClosureProposalError("denied");
        }
        activity.check();
        return result;
      } catch (error) {
        checkDeadline();
        if (error instanceof AgentClosureProposalError) throw error;
        if (error instanceof ClosureRpcRefusal) {
          throw new AgentClosureProposalError(error.code);
        }
        if (error instanceof AgentJournalDenied) {
          throw new AgentClosureProposalError("denied");
        }
        throw new AgentClosureProposalError("unavailable");
      }
    },
  };
}
