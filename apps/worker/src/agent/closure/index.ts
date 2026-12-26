import {
  closureApprovalGraphData,
  closureApprovalInputSchema,
  closureApprovalProposalSchema,
  compileClosureApprovalGraph,
  JournalCheckpointSaver,
} from "@opencharter/agent";
import {
  deriveAgentRunGrant,
  encodeAgentRequest,
  parseAgentClosureSelection,
  parseAgentRequest,
  type AgentWireRequest,
} from "@opencharter/core";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { createSupabaseEquityAuthorizer } from "../../equity-auth.ts";
import { createVaultSessionRequest } from "../../vault-auth.ts";
import { createInteractiveCheckpointJournal } from "../checkpoints/index.ts";
import {
  createInteractiveCheckpointInvoker,
  type RunInvocationOwnership,
} from "../checkpoints/invoke.ts";
import { createAgentInvocationGuard } from "../invocations/index.ts";
import {
  createAgentJournal,
  type AgentJournalSession,
} from "../journal/index.ts";
import { claimsSchema, sessionSchema } from "../journal/schema.ts";
import { createAgentClosureProposer } from "../proposals/index.ts";
import { createComplianceReader } from "../readers/compliance/index.ts";
import { readClaims } from "../readers/compliance/transport.ts";

type Registration = Readonly<{
  request: AgentWireRequest;
  originalSessionId: string;
  accessToken: string;
}>;

const deadlineMs = 30_000;
const id = claimsSchema.shape.sub;
const evidenceRows = z.tuple([
  z.strictObject({
    company_id: id,
    id,
    workspace_scope: z.literal("compliance"),
    privileged: z.literal(false),
    versions: z.tuple([
      z.strictObject({ company_id: id, document_id: id, id }),
    ]),
  }),
]);

function denied(): never {
  throw new Error("WORKER_CLOSURE_DENIED");
}

function unavailable(): never {
  throw new Error("WORKER_CLOSURE_UNAVAILABLE");
}

function utcVersion(value: string) {
  const [whole, fraction = ""] = value
    .replace(/(?:Z|\+00:00)$/u, "")
    .split(".");
  return `${whole}.${fraction.padEnd(6, "0")}Z`;
}

/** The private transport supplies T82's trusted registration separately. */
export function createWorkerClosure(
  options: Parameters<typeof createAgentJournal>[0],
) {
  const { env } = options;
  const journal = createAgentJournal(options);
  const guard = createAgentInvocationGuard(env);
  const proposer = createAgentClosureProposer({ env });
  const authorize = createSupabaseEquityAuthorizer(env, "agent");
  const reader = createComplianceReader(env);
  const readEvidence = createVaultSessionRequest(env, "agent");
  if (!journal || !guard || !proposer || !authorize || !reader || !readEvidence)
    return null;

  return async function invokeClosure({
    bytes,
    registration,
    cancellation,
  }: {
    bytes: Uint8Array;
    registration: Registration;
    cancellation: AbortSignal;
  }) {
    const signal = AbortSignal.any([
      cancellation,
      AbortSignal.timeout(deadlineMs),
    ]);
    let request: AgentWireRequest | undefined;
    let session: AgentJournalSession;
    const { originalSessionId, accessToken } = registration;
    try {
      const registered = encodeAgentRequest(registration.request);
      request = parseAgentRequest(bytes);
      if (
        !request ||
        !registered ||
        !isDeepStrictEqual(request, parseAgentRequest(registered)) ||
        request.command.task !== "compliance_close"
      ) {
        denied();
      }
      const { run, runId } = request.binding;
      const parsed = sessionSchema.parse({ run, runId, accessToken });
      const claims = claimsSchema.parse(readClaims(accessToken));
      if (
        parsed.run.kind !== "interactive" ||
        claims.sub !== run.userId ||
        claims.session_id !== originalSessionId
      ) {
        denied();
      }
      session = { ...parsed, run: parsed.run };
    } catch {
      denied();
    }
    const { command, binding } = request;
    if (command.task !== "compliance_close") denied();

    const invoke = async (owner: RunInvocationOwnership) => {
      const ownedSignal = AbortSignal.any([signal, owner.signal]);
      const verify = async () => {
        ownedSignal.throwIfAborted();
        await owner.verify(ownedSignal);
        ownedSignal.throwIfAborted();
      };
      await verify();
      const { companyId, userId, membershipId, membershipUpdatedAt } =
        session.run;
      const current = await authorize(
        { company_id: companyId, actor_id: userId },
        accessToken,
        ownedSignal,
      );
      if (current.status !== 200) denied();
      const member = current.grant;
      const grant = deriveAgentRunGrant(
        {
          companyId,
          userId,
          access: "membership",
          membership: {
            companyId: member.company_id,
            userId: member.actor_id,
            id: member.membership_id,
            updatedAt: utcVersion(member.membership_updated_at),
            role: member.role,
            workspace_scopes: member.workspace_scopes,
          },
        },
        session.run,
      );
      if (!grant) denied();
      const { obligationId, obligationRevision, evidence } = command;
      const selection = parseAgentClosureSelection(grant, {
        obligationId,
        evidence,
      });
      if (!selection) denied();

      // T82's request UUID is already server-issued and bound to one run.
      // Rebuild the same T80 preparation after a restart using that UUID.
      const initial = closureApprovalInputSchema.parse({
        request: {
          companyId,
          userId,
          membershipId,
          membershipUpdatedAt,
          runId: session.runId,
          requestId: binding.requestId,
          displayedObligation: {
            id: obligationId,
            revision: obligationRevision,
          },
          selection,
        },
      });
      const prepared = { ...initial.request, sessionId: originalSessionId };

      const verifySelection = async () => {
        await verify();
        const result = await reader.read({
          session,
          originalSessionId,
          grant,
          selection: {
            kind: "exact",
            obligationId,
            revision: obligationRevision,
            status: "open",
          },
          signal: ownedSignal,
        });
        if (result.kind !== "verified" || result.coverage !== "complete")
          denied();

        const params = new URLSearchParams({
          select:
            "company_id,id,workspace_scope,privileged,versions:document_versions!document_versions_company_id_document_id_fkey!inner(company_id,document_id,id)",
          company_id: `eq.${companyId}`,
          id: `eq.${evidence.document_id}`,
          workspace_scope: "eq.compliance",
          privileged: "eq.false",
          "versions.company_id": `eq.${companyId}`,
          "versions.document_id": `eq.${evidence.document_id}`,
          "versions.id": `eq.${evidence.document_version_id}`,
          "versions.limit": "2",
          limit: "2",
        });
        const response = await readEvidence(
          "/rest/v1/documents",
          accessToken,
          ownedSignal,
          params,
        );
        const parsed = evidenceRows.safeParse(response.data);
        if (response.status !== 200 || !parsed.success) denied();
        const [document] = parsed.data;
        const [version] = document.versions;
        if (
          document.company_id !== companyId ||
          document.id !== evidence.document_id ||
          version.company_id !== companyId ||
          version.document_id !== document.id ||
          version.id !== evidence.document_version_id
        ) {
          denied();
        }
        await verify();
      };

      await verifySelection();
      const storage = createInteractiveCheckpointJournal(
        journal,
        session,
        ownedSignal,
      );
      const inspector = new JournalCheckpointSaver(
        session.runId,
        {
          async read() {
            await verify();
            const result = await storage.read();
            await verify();
            return result;
          },
          async append() {
            denied();
          },
        },
        closureApprovalGraphData,
      );
      const config = inspector.invocationConfig();
      const previous = await inspector.getTuple(config);
      if (previous) {
        const channels = previous.checkpoint.channel_values;
        const saved =
          previous.metadata?.source === "input"
            ? channels.__start__
            : { request: channels.request };
        if (!isDeepStrictEqual(saved, initial)) denied();
      }

      // All T27 operations borrow this same T78 owner, including the read
      // that confirms the committed interrupt after dispatch.
      const invoker = createInteractiveCheckpointInvoker({
        journal,
        session,
        exclusive: async (candidate, _signal, work) => {
          if (!isDeepStrictEqual(candidate, session)) denied();
          return work(owner);
        },
        data: closureApprovalGraphData,
        inputSchema: closureApprovalInputSchema,
        compile: (saver, context) =>
          compileClosureApprovalGraph(saver, {
            kind: "proposal",
            input: initial,
            signal: context.signal,
            verify: context.verify,
            propose: (signal) =>
              proposer.submit(grant, prepared, accessToken, signal),
          }),
        async verifyDecision() {
          denied();
        },
      });
      if (!previous) {
        await invoker.start(initial, ownedSignal);
      } else if (
        !previous.pendingWrites?.some(
          ([, channel]) => channel === "__interrupt__",
        )
      ) {
        await invoker.recover(ownedSignal);
      }

      const pause = await invoker.readPause(ownedSignal);
      const saved = await inspector.getTuple(config);
      const channels = saved?.checkpoint.channel_values;
      const proposal = closureApprovalProposalSchema.parse(pause?.value);
      if (
        !pause ||
        saved?.checkpoint.id !== pause.checkpointId ||
        !isDeepStrictEqual(channels?.request, initial.request) ||
        !isDeepStrictEqual(channels?.proposal, proposal) ||
        channels?.outcome !== undefined ||
        proposal.company_id !== companyId ||
        proposal.actor_id !== userId ||
        proposal.run_id !== session.runId ||
        proposal.membership_id !== membershipId ||
        utcVersion(proposal.membership_updated_at) !== membershipUpdatedAt ||
        proposal.requestId !== binding.requestId ||
        proposal.obligation_id !== obligationId ||
        proposal.obligation_revision !== obligationRevision ||
        proposal.evidence_document_id !== evidence.document_id ||
        proposal.evidence_document_version_id !== evidence.document_version_id
      ) {
        denied();
      }
      await verifySelection();
      return {
        kind: "paused" as const,
        actionId: proposal.action_id,
        effect: proposal.effect,
        obligationId,
        obligationRevision,
        evidence,
        proposedAt: proposal.proposed_at,
        expiresAt: proposal.expires_at,
      };
    };

    try {
      const summary = await guard.interactive(session, signal, invoke);
      signal.throwIfAborted();
      return summary;
    } catch {
      if (cancellation.aborted) throw new Error("WORKER_CLOSURE_CANCELLED");
      unavailable();
    }
  };
}
