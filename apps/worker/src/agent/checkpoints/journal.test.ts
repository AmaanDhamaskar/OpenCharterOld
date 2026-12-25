import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import {
  closureApprovalGraphData,
  compileClosureApprovalGraph,
  createAssistantGraph,
  JournalCheckpointSaver,
  type AssistantReadModel,
} from "@opencharter/agent";
import {
  agentHistoryPath,
  encodeAgentFrame,
  encodeAgentHistoryRequest,
  encodeAgentRequest,
  readAgentStream,
  parseAgentRequest,
  parseAgentHistoryResponse,
  projectVaultWireEvidence,
  type AgentHistoryRequest,
  type AgentWireEvent,
  type AgentWireRequest,
} from "@opencharter/core";
import { loadMasterKey } from "@opencharter/signing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createHealthServer } from "../../health.ts";
import {
  fixture as assistantFixture,
  id as assistantId,
  largeVaultReader,
  ledgerReader,
} from "../../../../../packages/agent/src/assistant/skills/fixtures.ts";
import { createAgentInputBoundary } from "../../../../../packages/agent/src/boundary/input.ts";
import {
  checkpointGraphData,
  checkpointInputSchema,
  compileCheckpointFixture,
} from "../../../../../packages/agent/src/checkpoints/fixtures/interactive.ts";
import {
  MAX_HISTORY_BYTES,
  MAX_RECORD_BYTES,
  MAX_RECORDS,
} from "../../../../../packages/agent/src/checkpoints/format.ts";
import type { CheckpointJournal } from "../../../../../packages/agent/src/checkpoints/saver.ts";
import { answerVaultQuestion } from "../../../../../packages/agent/src/skills/vault/answer.ts";
import { createWorkerAssistant } from "../assistant/index.ts";
import { createAssistantOutputHistory } from "../assistant-output/index.ts";
import { createWorkerClosure } from "../closure/index.ts";
import type { HistoryReleaseResources } from "../history/access/release.ts";
import type { ActionReceipt } from "../history/actions/receipts.ts";
import { createWorkerAgentHistory } from "../history/index.ts";
import { recoverInteractiveAgentHistory } from "../history/recovery/index.ts";
import { createWorkerAgentHistoryOptions } from "../history/worker.ts";
import { invocationDatabase } from "../invocations/fixture.ts";
import { createAgentInvocationGuard } from "../invocations/index.ts";
import {
  createAgentJournal,
  maxPlaintextBytes,
  type AgentJournalReceipt,
  type AgentJournalSession,
  type PreparedAgentEvent,
} from "../journal/index.ts";
import * as workerModels from "../models/index.ts";
import * as vaultReaderAdapter from "../readers/vault/index.ts";
import { createInteractiveCheckpointJournal } from "./index.ts";
import {
  createInteractiveCheckpointInvoker,
  type ExclusiveRunInvocation,
  type RunInvocationOwnership,
} from "./invoke.ts";

const companyId = "00000000-0000-4000-8000-000000000001";
const userId = "00000000-0000-4000-8000-000000000002";
const membershipId = "00000000-0000-4000-8000-000000000003";
const sessionId = "00000000-0000-4000-8000-000000000004";
const runId = "00000000-0000-4000-8000-000000000005";
const otherId = "00000000-0000-4000-8000-000000000006";
const membershipUpdatedAt = "2026-12-01T00:00:00.000001Z";
const createdAt = "2026-12-01T00:00:00.000002Z";
const obligationId = assistantId(30);
const closureEvidence = {
  document_id: assistantId(31),
  document_version_id: assistantId(32),
};
const closureActionId = assistantId(33);
const closureRequestId = assistantId(34);

function token(claims: object) {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return [
    encode({ alg: "HS256", typ: "JWT" }),
    encode(claims),
    Buffer.alloc(32, 7).toString("base64url"),
  ].join(".");
}

const historyBrokerSecret = "fictional_worker_broker_history_secret";
const historySessionId = "00000000-0000-4000-8000-000000000007";
const serviceKey = token({ role: "service_role" });
const publicKey = token({ role: "anon" });
const claims = {
  sub: userId,
  role: "authenticated",
  is_anonymous: false,
  session_id: sessionId,
};
const historyAccessToken = token({
  ...claims,
  session_id: historySessionId,
  exp: 4_000_000_000,
});
const session: AgentJournalSession = {
  run: {
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    kind: "interactive",
    workspace: "equity",
    task: "equity_cap_table",
  },
  runId,
  accessToken: token({ ...claims, exp: 4_000_000_000 }),
};

type Row = AgentJournalReceipt & { envelope: PreparedAgentEvent["envelope"] };
type Rpc = {
  p_company_id: string;
  p_actor_id: string;
  p_membership_id: string;
  p_membership_updated_at: string;
  p_workspace_scope: string;
  p_task: string;
  p_run_id: string;
  p_verified_claims: typeof claims;
  p_after_sequence: number;
  p_through_sequence: number | null;
  p_limit: number;
  p_sequence: number;
  p_payload_id: string;
  p_purpose: Row["purpose"];
  p_envelope: Row["envelope"];
  p_request_id: string;
  p_last_sequence: number;
  p_audit_id: string;
  p_action_id: string;
  p_obligation_id: string;
  p_obligation_revision: number;
  p_evidence_document_id: string;
  p_evidence_document_version_id: string;
  p_run_status: string;
  p_resources: HistoryReleaseResources;
  p_expected_resource_state?: string;
};
type HistoryReleaseCall = Pick<
  Rpc,
  "p_resources" | "p_expected_resource_state"
>;
type AppendMode = "normal" | "refuse" | "drop-before" | "drop-after";
type ProposalTimes = { proposed_at: string; expires_at: string };
type BeforeHistoryReply = (response: ServerResponse) => void | Promise<void>;

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanups.splice(0)) await close();
  vi.unstubAllEnvs();
});

function reply(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(value));
}

function row(event: PreparedAgentEvent): Row {
  return {
    company_id: event.companyId,
    run_id: event.runId,
    actor_id: userId,
    payload_id: event.payloadId,
    sequence: event.sequence,
    purpose: event.purpose,
    created_at: createdAt,
    envelope: event.envelope,
  };
}

async function fixture(boundSession = session, assistantReads = false) {
  const {
    run: { companyId, userId, membershipId, membershipUpdatedAt },
    runId,
  } = boundSession;
  vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"));
  const companyKeys = loadMasterKey();
  const storedKey = companyKeys.wrapCompanyKey(companyId, Buffer.alloc(32, 2));
  const rows: Row[] = [];
  const invocation = invocationDatabase(companyId, runId, claims);
  const closureRun = boundSession.run.task === "compliance_close";
  const state = {
    revoked: false,
    appendModes: [] as AppendMode[],
    outputAppendModes: [] as AppendMode[],
    failManifestAfterDrop: false,
    failManifest: false,
    appends: [] as Row[],
    manifestReads: 0,
    eventReads: 0,
    liveAccessTokens: new Set([boundSession.accessToken]),
    journalSessionIds: new Set([sessionId]),
    sentPlaintext: false,
    refuseFinish: false,
    membershipRole: "admin",
    ledgerReads: 0,
    obligationRevision: 1,
    obligationReads: 0,
    listObligations: false,
    unownedRead: false,
    revokeAtLedgerRead: undefined as number | undefined,
    evidenceAvailable: true,
    loseProposalReply: false,
    proposeRequests: [] as string[],
    proposal: undefined as ProposalTimes | undefined,
    historyRequestId: undefined as string | undefined,
    historyCalls: [] as string[],
    historyReceipts: [] as ActionReceipt[],
    historyAudit: undefined as
      | { audit_id: string; audited_at: string; last_sequence: number }
      | undefined,
    suppressHistoryAudit: false,
    beforeHistoryConfirm: undefined as (() => void) | undefined,
    duringHistoryRecovery: undefined as (() => void) | undefined,
    historyReleases: [] as HistoryReleaseCall[],
    releaseReceiptRequestId: undefined as string | undefined,
    duringHistoryRelease: undefined as (() => void) | undefined,
    beforeHistoryReleaseReply: undefined as BeforeHistoryReply | undefined,
    historyVaultSuperseded: false,
    partialHistoryPage: false,
    activeRunReads: 0,
    historyVaultTitle: undefined as string | undefined,
  };
  const ledgerRows = assistantReads ? ledgerReader().objects : [];
  const server = createServer(async (request, response) => {
    const { authorization, apikey } = request.headers;
    const url = new URL(request.url ?? "", "http://127.0.0.1");
    const historyViewer =
      state.historyRequestId !== undefined &&
      authorization === `Bearer ${historyAccessToken}`;
    if (request.url === "/auth/v1/user") {
      return apikey === publicKey &&
        authorization?.startsWith("Bearer ") &&
        state.liveAccessTokens.has(authorization.slice("Bearer ".length))
        ? reply(response, 200, { id: userId, is_anonymous: false })
        : reply(response, 401, {});
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");
    state.sentPlaintext ||=
      body.includes("private synthetic checkpoint") ||
      body.includes("Fee term") ||
      body.includes(boundSession.accessToken) ||
      body.includes(serviceKey);
    const args: Rpc = JSON.parse(body || "{}");
    if (
      request.headers.prefer === "tx=commit" &&
      authorization === `Bearer ${serviceKey}` &&
      apikey === serviceKey &&
      state.refuseFinish &&
      url.pathname === "/rest/v1/rpc/finish_agent_invocation"
    ) {
      return reply(response, 503, {});
    }
    if (
      assistantReads &&
      (authorization === `Bearer ${boundSession.accessToken}` ||
        historyViewer) &&
      apikey === publicKey
    ) {
      const lastOperation = invocation.state.calls.at(-1)?.operation;
      if (url.pathname === "/rest/v1/rpc/read_agent_run") {
        state.activeRunReads++;
        state.unownedRead ||=
          lastOperation !== "verify" || invocation.state.terminal !== undefined;
        if (
          state.revoked ||
          args.p_company_id !== companyId ||
          args.p_actor_id !== userId ||
          args.p_membership_id !== membershipId ||
          args.p_membership_updated_at !== membershipUpdatedAt ||
          args.p_workspace_scope !== boundSession.run.workspace ||
          args.p_task !== boundSession.run.task ||
          args.p_run_id !== runId
        ) {
          return reply(response, 403, {});
        }
        return reply(response, 200, [
          {
            run_id: runId,
            workspace_scope: boundSession.run.workspace,
            task: boundSession.run.task,
            status: invocation.state.terminal ?? "running",
            created_at: createdAt,
          },
        ]);
      }
      if (url.searchParams.get("company_id") !== `eq.${companyId}`) {
        return reply(response, 403, {});
      }
      const exact = (entries: unknown[], total: number) => {
        response.setHeader("Preference-Applied", "count=exact, timezone=UTC");
        response.setHeader("Content-Range", `0-${entries.length - 1}/${total}`);
        reply(response, entries.length < total ? 206 : 200, entries);
      };
      if (
        url.pathname === "/rest/v1/memberships" &&
        url.searchParams.get("user_id") === `eq.${userId}`
      ) {
        return exact(
          [
            {
              id: membershipId,
              company_id: companyId,
              user_id: userId,
              updated_at: membershipUpdatedAt.replace(/0*Z$/u, "+00:00"),
              role: state.membershipRole,
              workspace_scopes: [],
            },
          ],
          1,
        );
      }
      if (url.pathname === "/rest/v1/obligations") {
        state.unownedRead ||=
          !historyViewer &&
          (lastOperation !== "verify" ||
            invocation.state.terminal !== undefined);
        const selection = url.searchParams;
        const [id, status] = state.listObligations
          ? [null, null]
          : [`eq.${obligationId}`, "eq.open"];
        if (selection.get("id") !== id || selection.get("status") !== status) {
          return reply(response, 403, {});
        }
        state.obligationReads++;
        const current =
          selection.get("revision") ===
          (state.listObligations ? null : `eq.${state.obligationRevision}`);
        response.setHeader("Preference-Applied", "count=exact");
        response.setHeader("Content-Range", current ? "0-0/1" : "*/0");
        return reply(
          response,
          200,
          current
            ? [
                {
                  id: obligationId,
                  company_id: companyId,
                  revision: state.obligationRevision,
                  title: "Fictional annual review",
                  due_on: "2026-12-31",
                  status: "open",
                  source_type: "manual",
                  rule_reference: "Demo policy",
                  source_citation: "Synthetic source",
                  last_reviewed_on: "2026-12-01",
                },
              ]
            : [],
        );
      }
      if (closureRun && url.pathname === "/rest/v1/documents") {
        const query = url.searchParams;
        if (
          state.revoked ||
          query.get("id") !== `eq.${closureEvidence.document_id}` ||
          query.get("workspace_scope") !== "eq.compliance" ||
          query.get("privileged") !== "eq.false" ||
          query.get("versions.company_id") !== `eq.${companyId}` ||
          query.get("versions.document_id") !==
            `eq.${closureEvidence.document_id}` ||
          query.get("versions.id") !==
            `eq.${closureEvidence.document_version_id}`
        ) {
          return reply(response, 403, {});
        }
        return reply(
          response,
          200,
          state.evidenceAvailable
            ? [
                {
                  company_id: companyId,
                  id: closureEvidence.document_id,
                  workspace_scope: "compliance",
                  privileged: false,
                  versions: [
                    {
                      company_id: companyId,
                      document_id: closureEvidence.document_id,
                      id: closureEvidence.document_version_id,
                    },
                  ],
                },
              ]
            : [],
        );
      }
      if (historyViewer && url.pathname === "/rest/v1/documents") {
        const documentId = url.searchParams
          .get("id")
          ?.match(/^in\.\(([^)]+)\)$/u)?.[1];
        if (!documentId || !state.historyVaultTitle) {
          return reply(response, 404, {});
        }
        return reply(response, 200, [
          {
            id: documentId,
            company_id: companyId,
            workspace_scope: boundSession.run.workspace,
            privileged: false,
            title: state.historyVaultTitle,
          },
        ]);
      }
      if (url.pathname === "/rest/v1/ocf_objects") {
        state.unownedRead ||=
          !historyViewer &&
          (lastOperation !== "verify" ||
            invocation.state.terminal !== undefined);
        if (url.searchParams.get("limit") === "1") {
          const { id, company_id, ledger_revision, position } =
            ledgerRows.at(-1)!;
          return exact(
            [
              {
                id,
                company_id,
                ledger_revision,
                position,
              },
            ],
            ledgerRows.length,
          );
        }
        if (url.searchParams.get("ledger_revision") !== "lte.1") {
          return reply(response, 403, {});
        }
        state.ledgerReads++;
        if (state.ledgerReads === state.revokeAtLedgerRead)
          state.revoked = true;
        return exact(ledgerRows, ledgerRows.length);
      }
      return reply(response, 404, {});
    }
    if (
      request.headers.prefer === "tx=commit" &&
      authorization === `Bearer ${serviceKey}` &&
      apikey === serviceKey &&
      invocation.handle(request.url, args, response)
    ) {
      return;
    }
    if (
      state.revoked ||
      authorization !== `Bearer ${serviceKey}` ||
      apikey !== serviceKey ||
      body.includes(boundSession.accessToken) ||
      args.p_company_id !== companyId ||
      args.p_actor_id !== userId ||
      args.p_membership_id !== membershipId ||
      args.p_membership_updated_at !== membershipUpdatedAt ||
      (url.pathname !== "/rest/v1/rpc/propose_obligation_closure" &&
        url.pathname !== "/rest/v1/rpc/read_agent_history_action_receipts" &&
        (args.p_workspace_scope !== boundSession.run.workspace ||
          args.p_task !== boundSession.run.task)) ||
      args.p_run_id !== runId ||
      args.p_verified_claims?.sub !== userId ||
      args.p_verified_claims.role !== "authenticated" ||
      args.p_verified_claims.is_anonymous ||
      !state.journalSessionIds.has(args.p_verified_claims.session_id)
    ) {
      return reply(response, 403, {});
    }
    if (
      closureRun &&
      url.pathname === "/rest/v1/rpc/propose_obligation_closure"
    ) {
      state.unownedRead ||=
        invocation.state.calls.at(-1)?.operation !== "verify";
      state.proposeRequests.push(args.p_request_id);
      if (
        request.headers.prefer !== "tx=commit" ||
        args.p_request_id !== closureRequestId ||
        args.p_obligation_id !== obligationId ||
        args.p_obligation_revision !== state.obligationRevision ||
        args.p_evidence_document_id !== closureEvidence.document_id ||
        args.p_evidence_document_version_id !==
          closureEvidence.document_version_id ||
        !state.evidenceAvailable
      ) {
        return reply(response, 404, {});
      }
      const now = Date.now();
      state.proposal ??= {
        proposed_at: new Date(now).toISOString(),
        expires_at: new Date(now + 86_400_000).toISOString(),
      };
      if (state.loseProposalReply) {
        state.loseProposalReply = false;
        return response.destroy();
      }
      return reply(response, 200, [
        {
          company_id: companyId,
          run_id: runId,
          action_id: closureActionId,
          actor_id: userId,
          membership_id: membershipId,
          membership_updated_at: membershipUpdatedAt,
          effect: "close_obligation",
          obligation_id: obligationId,
          obligation_revision: args.p_obligation_revision,
          evidence_document_id: closureEvidence.document_id,
          evidence_document_version_id: closureEvidence.document_version_id,
          ...state.proposal,
        },
      ]);
    }
    const procedure = url.pathname.split("/").at(-1);
    const historyClaims =
      args.p_verified_claims.session_id === historySessionId;
    if (state.historyRequestId && historyClaims) {
      if (request.headers.prefer !== "tx=commit") {
        return reply(response, 403, {});
      }
      if (procedure) state.historyCalls.push(procedure);
      if (procedure === "verify_agent_history_binding") {
        return reply(response, 200, [
          {
            company_id: companyId,
            run_id: runId,
            actor_id: userId,
            membership_id: membershipId,
            membership_updated_at: membershipUpdatedAt,
            workspace_scope: boundSession.run.workspace,
            task: boundSession.run.task,
            request_id: state.historyRequestId,
            invocation_session_id: sessionId,
          },
        ]);
      }
      if (procedure === "resolve_agent_run_journal_key") {
        return reply(response, 200, [
          { company_id: companyId, run_id: runId, wrapped_key: storedKey },
        ]);
      }
      if (procedure === "read_agent_history_action_receipts") {
        const [root] = state.historyReceipts;
        if (
          !state.evidenceAvailable ||
          args.p_request_id !== state.historyRequestId ||
          args.p_action_id !== root?.action_id ||
          args.p_obligation_id !== root?.obligation_id ||
          args.p_obligation_revision !== root?.obligation_revision ||
          args.p_evidence_document_id !== root?.evidence_document_id ||
          args.p_evidence_document_version_id !==
            root?.evidence_document_version_id
        ) {
          return reply(response, 403, {});
        }
        return reply(response, 200, {
          company_id: companyId,
          run_id: runId,
          request_id: state.historyRequestId,
          actions: state.historyReceipts,
        });
      }
      if (procedure === "verify_agent_history_release") {
        const { p_resources: resources, p_expected_resource_state: expected } =
          args;
        state.historyReleases.push({
          p_resources: resources,
          p_expected_resource_state: expected,
        });
        const finalRelease =
          resources.kind !== "assistant" || expected !== undefined;
        if (finalRelease) {
          state.duringHistoryRelease?.();
          state.duringHistoryRelease = undefined;
        }
        if (
          state.revoked ||
          args.p_request_id !== state.historyRequestId ||
          args.p_audit_id !== state.historyAudit?.audit_id ||
          args.p_last_sequence !== state.historyAudit?.last_sequence ||
          args.p_last_sequence !== rows.length ||
          args.p_run_status !== (invocation.state.terminal ?? "running")
        ) {
          return reply(response, 403, {});
        }

        let closureReceipt = null;
        let resourceSnapshot: unknown = null;
        if (resources.kind === "assistant") {
          const { obligations, equity_revision: revision, vault } = resources;
          if (
            (obligations?.kind === "exact" &&
              obligations.revision !== state.obligationRevision) ||
            (revision !== null && revision !== "1") ||
            (vault.length && state.historyVaultSuperseded)
          ) {
            return reply(response, 403, {});
          }
          resourceSnapshot = {
            obligations: obligations && state.obligationRevision,
            vault: vault.length ? state.historyVaultTitle : null,
          };
        } else if (resources.kind === "closure") {
          const [root] = state.historyReceipts;
          if (
            !state.evidenceAvailable ||
            resources.action_id !== root?.action_id ||
            resources.obligation_id !== root?.obligation_id ||
            resources.obligation_revision !== root?.obligation_revision ||
            resources.evidence_document_id !== root?.evidence_document_id ||
            resources.evidence_document_version_id !==
              root?.evidence_document_version_id
          ) {
            return reply(response, 403, {});
          }
          closureReceipt = {
            company_id: companyId,
            run_id: runId,
            request_id: state.releaseReceiptRequestId ?? state.historyRequestId,
            actions: state.historyReceipts,
          };
          resourceSnapshot = closureReceipt;
        }
        const resourceState = createHash("sha256")
          .update(
            JSON.stringify([args.p_audit_id, resources, resourceSnapshot]),
          )
          .digest("hex");
        if (expected !== undefined && expected !== resourceState) {
          return reply(response, 403, {});
        }
        // The database checks expiry in its own snapshot. This hook models
        // time and cancellation at the handoff after that observation.
        if (finalRelease) {
          const beforeReply = state.beforeHistoryReleaseReply;
          state.beforeHistoryReleaseReply = undefined;
          if (beforeReply) await beforeReply(response);
          if (response.destroyed) return;
        }
        return reply(response, 200, {
          company_id: companyId,
          run_id: runId,
          request_id: state.historyRequestId,
          audit_id: args.p_audit_id,
          last_sequence: args.p_last_sequence,
          run_status: args.p_run_status,
          resource_state: resourceState,
          closure_receipt: closureReceipt,
        });
      }
      if (
        procedure === "record_agent_history_read" ||
        procedure === "confirm_agent_history_read"
      ) {
        if (args.p_last_sequence !== rows.length) {
          return reply(response, 403, {});
        }
        const audit = {
          audit_id: args.p_audit_id,
          audited_at: createdAt,
          last_sequence: args.p_last_sequence,
        };
        if (procedure === "record_agent_history_read") {
          if (!state.suppressHistoryAudit) state.historyAudit = audit;
        } else {
          state.beforeHistoryConfirm?.();
          if (state.historyAudit?.audit_id !== audit.audit_id) {
            return reply(response, 403, {});
          }
        }
        return reply(response, 200, [audit]);
      }
    }

    const after = args.p_after_sequence;
    if (request.url === "/rest/v1/rpc/read_agent_run_manifest") {
      state.manifestReads++;
      if (state.failManifest) {
        state.failManifest = false;
        return reply(response, 503, {});
      }
      const head = rows.length;
      const through = args.p_through_sequence ?? head;
      const last = Math.min(through, after + args.p_limit);
      return reply(response, 200, [
        {
          company_id: companyId,
          run_id: runId,
          run_status: invocation.state.terminal ?? "running",
          committed_last_sequence: head,
          through_sequence: through,
          next_after_sequence: last < through ? last : null,
          entries: rows
            .slice(after, last)
            .map(({ sequence, payload_id, purpose }) => ({
              sequence,
              payload_id,
              purpose,
            })),
        },
      ]);
    }
    if (request.url === "/rest/v1/rpc/read_agent_run_events") {
      state.eventReads++;
      if (historyClaims && state.historyAudit && after < rows.length) {
        state.duringHistoryRecovery?.();
        state.duringHistoryRecovery = undefined;
      }
      const limit =
        historyClaims && state.partialHistoryPage ? 0 : args.p_limit;
      return reply(response, 200, rows.slice(after, after + limit));
    }
    if (request.url !== "/rest/v1/rpc/append_agent_run_event")
      return reply(response, 404, {});

    const receipt: AgentJournalReceipt = {
      company_id: companyId,
      run_id: runId,
      actor_id: userId,
      sequence: args.p_sequence,
      payload_id: args.p_payload_id,
      purpose: args.p_purpose,
      created_at: createdAt,
    };
    const event = { ...receipt, envelope: args.p_envelope };
    state.appends.push(event);
    const forcedOutputMode =
      event.purpose === "tool-result"
        ? state.outputAppendModes.shift()
        : undefined;
    const mode = forcedOutputMode ?? state.appendModes.shift() ?? "normal";
    if (mode === "refuse") return reply(response, 403, {});
    if (mode === "drop-before") return response.destroy();
    const existing = rows.find(
      ({ payload_id }) => payload_id === event.payload_id,
    );
    if (
      existing
        ? JSON.stringify(existing) !== JSON.stringify(event)
        : event.sequence !== rows.length + 1
    ) {
      return reply(response, 409, {});
    }
    if (!existing) rows.push(event);
    if (mode === "drop-after") {
      state.failManifest = state.failManifestAfterDrop;
      return response.destroy();
    }
    return reply(response, 200, [receipt]);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  const configuration = {
    companyKeys,
    readWrappedCompanyKey: async () => storedKey,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${address.port}`,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
      SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    },
  };
  const newJournal = () => createAgentJournal(configuration)!;
  const invocationGuard = () =>
    createAgentInvocationGuard({
      ...configuration.env,
      AGENT_INVOCATION_COMMIT_ONLY_GATEWAY:
        configuration.env.NEXT_PUBLIC_SUPABASE_URL,
    })!;
  const journal = newJournal();
  const cancellation = new AbortController();
  const { signal } = cancellation;
  const bind = (input = boundSession): CheckpointJournal =>
    createInteractiveCheckpointJournal(newJournal(), input, signal);
  const prepare = (
    sequence: number,
    payload: string | Buffer,
    purpose: Row["purpose"] = "checkpoint",
  ) =>
    journal.prepare(
      boundSession,
      { sequence, purpose },
      typeof payload === "string" ? Buffer.from(payload) : payload,
      signal,
    );
  async function seed(events: { payload: string; purpose?: Row["purpose"] }[]) {
    // Seed the synthetic committed prefix using T17's real authenticated seals.
    for (let offset = 0; offset < events.length; offset += 16) {
      const batch = await Promise.all(
        events
          .slice(offset, offset + 16)
          .map(({ payload, purpose }, index) =>
            prepare(offset + index + 1, payload, purpose),
          ),
      );
      rows.push(...batch.map(row));
    }
  }
  function registerHistory(requestId: string) {
    state.historyRequestId = requestId;
    state.liveAccessTokens.add(historyAccessToken);
    state.journalSessionIds.add(historySessionId);
  }
  function history(requestId: string) {
    registerHistory(requestId);
    const read = createWorkerAgentHistory({
      companyKeys,
      env: configuration.env,
    });
    if (!read) throw new Error("Expected configured history");
    return (options: Partial<Parameters<typeof read>[0]> = {}) =>
      read({
        selection: { run: boundSession.run, runId },
        accessToken: historyAccessToken,
        signal,
        ...options,
      });
  }
  return {
    journal,
    history,
    registerHistory,
    configuration,
    newJournal,
    invocation,
    invocationGuard,
    bind,
    cancellation,
    prepare,
    rows,
    seed,
    state,
  };
}

function historyJournal(
  journal: NonNullable<ReturnType<typeof createAgentJournal>>,
  boundSession: AgentJournalSession,
) {
  return {
    read: vi.fn(
      (references: Parameters<typeof journal.read>[1], signal: AbortSignal) =>
        journal.read(boundSession, references, signal),
    ),
    recover: vi.fn((signal: AbortSignal) =>
      journal.recover(boundSession, signal),
    ),
  };
}

it("pins empty history and withholds a head that changes during recovery", async () => {
  const f = await fixture();
  const journal = historyJournal(f.newJournal(), session);
  const input = {
    journal,
    registration: {
      binding: { run: session.run, runId, requestId: otherId },
      originalSessionId: sessionId,
    },
    signal: f.cancellation.signal,
  };
  await expect(recoverInteractiveAgentHistory(input)).resolves.toEqual({
    revision: 0,
    runStatus: "running",
    projection: undefined,
    replacementOutputs: [],
  });
  expect(journal.read).not.toHaveBeenCalled();
  expect(journal.recover).toHaveBeenCalledTimes(2);

  await f.seed([{ payload: "{}", purpose: "input" }]);
  const newHead = await journal.recover(input.signal);
  journal.recover.mockResolvedValueOnce({
    committedLastSequence: 0,
    runStatus: "running",
    references: [],
  });
  journal.recover.mockResolvedValueOnce(newHead);
  await expect(recoverInteractiveAgentHistory(input)).rejects.toThrow(
    "AGENT_HISTORY_INVALID",
  );

  f.cancellation.abort(new Error("private cancellation reason"));
  await expect(recoverInteractiveAgentHistory(input)).rejects.toThrow(
    "AGENT_HISTORY_CANCELLED",
  );
  expect(f.invocation.state.calls).toHaveLength(0);
  expect(f.state.appends).toHaveLength(0);
});

it("bounds checkpoint plaintext and clears it when cancelled or invalid", async () => {
  const f = await fixture();
  const journal = historyJournal(f.newJournal(), session);
  await f.seed([{ payload: "x".repeat(MAX_RECORD_BYTES + 1) }]);
  const input = {
    journal,
    registration: {
      binding: { run: session.run, runId, requestId: otherId },
      originalSessionId: sessionId,
    },
    signal: f.cancellation.signal,
  };
  const read = journal.read.getMockImplementation()!;
  const buffers: Buffer[] = [];
  journal.read.mockImplementation(async (references, signal) => {
    const events = await read(references, signal);
    buffers.push(...events.map(({ plaintext }) => plaintext));
    return events;
  });
  await expect(recoverInteractiveAgentHistory(input)).rejects.toThrow(
    "AGENT_HISTORY_INVALID",
  );
  expect(buffers[0].byteLength).toBe(MAX_RECORD_BYTES + 1);
  expect(buffers[0].every((byte) => byte === 0)).toBe(true);

  journal.read.mockImplementationOnce(async (references, signal) => {
    const events = await read(references, signal);
    buffers.push(...events.map(({ plaintext }) => plaintext));
    f.cancellation.abort();
    return events;
  });
  await expect(recoverInteractiveAgentHistory(input)).rejects.toThrow(
    "AGENT_HISTORY_CANCELLED",
  );
  expect(buffers[1].every((byte) => byte === 0)).toBe(true);
});

describe("encrypted checkpoint journal", () => {
  it("recovers all pages in order and includes audit entries in the revision", async () => {
    const { bind, rows, seed, state } = await fixture();
    await expect(bind().read()).resolves.toEqual({ revision: 0, records: [] });
    await seed([
      { purpose: "input", payload: "synthetic input" },
      { payload: "private synthetic checkpoint 1" },
      { purpose: "tool-request", payload: "synthetic request" },
      { purpose: "tool-result", payload: "synthetic result" },
      { payload: "private synthetic checkpoint 2" },
      { payload: "private synthetic checkpoint 3" },
      { purpose: "output", payload: "synthetic output" },
    ]);
    const records = [1, 2, 3].map(
      (index) => `private synthetic checkpoint ${index}`,
    );
    await expect(bind().read()).resolves.toEqual({ revision: 7, records });
    expect(state.manifestReads).toBeGreaterThan(4);
    await expect(bind().append(3, "not appended")).rejects.toThrow(
      "AGENT_CHECKPOINT_JOURNAL_CONFLICT",
    );
    await bind().append(7, "private synthetic checkpoint 4");
    expect(rows[7]).toMatchObject({ sequence: 8, purpose: "checkpoint" });
    await expect(bind().read()).resolves.toEqual({
      revision: 8,
      records: [...records, "private synthetic checkpoint 4"],
    });
    expect(state.sentPlaintext).toBe(false);
  });

  it("clears plaintext and rechecks authority after checkpoint reads", async () => {
    const { journal, seed, state, cancellation } = await fixture();
    await seed([{ payload: "synthetic checkpoint" }]);
    const original = journal.read;
    const opened: Buffer[] = [];
    vi.spyOn(journal, "read").mockImplementation(async (...args) => {
      const results = await original(...args);
      opened.push(...results.map(({ plaintext }) => plaintext));
      state.revoked = true;
      return results;
    });
    const binding = createInteractiveCheckpointJournal(
      journal,
      session,
      cancellation.signal,
    );
    await expect(binding.read()).rejects.toMatchObject({ code: "denied" });
    expect(opened).toHaveLength(1);
    expect(opened[0]).toEqual(Buffer.alloc(opened[0].byteLength));
    await expect(binding.append(1, "new")).rejects.toMatchObject({
      code: "denied",
    });
    expect(state.appends).toHaveLength(0);
  });

  it("rejects changed heads and honors cancellation", async () => {
    const { journal, bind, prepare, rows, seed, cancellation } =
      await fixture();
    await seed([{ payload: "synthetic checkpoint" }]);
    const audit = row(await prepare(2, "audit", "output"));
    const original = journal.read;
    const read = vi.spyOn(journal, "read");
    read.mockImplementationOnce(async (...args) => {
      const result = await original(...args);
      rows.push(audit);
      return result;
    });
    const binding = createInteractiveCheckpointJournal(
      journal,
      session,
      cancellation.signal,
    );
    await expect(binding.read()).rejects.toThrow(
      "AGENT_CHECKPOINT_JOURNAL_CONFLICT",
    );
    await expect(bind().read()).resolves.toEqual({
      revision: 2,
      records: ["synthetic checkpoint"],
    });
    const opened: Buffer[] = [];
    read.mockImplementationOnce(async (...args) => {
      const results = await original(...args);
      opened.push(...results.map(({ plaintext }) => plaintext));
      cancellation.abort(new Error("private cancellation reason"));
      return results;
    });
    await expect(binding.read()).rejects.toMatchObject({ code: "cancelled" });
    expect(opened).toHaveLength(1);
    expect(opened[0]).toEqual(Buffer.alloc(opened[0].byteLength));
    await expect(binding.append(2, "new")).rejects.toMatchObject({
      code: "cancelled",
    });
  });

  it("rejects the wrong tenant, the wrong run and tampered audit ciphertext", async () => {
    const { bind, seed, rows } = await fixture();
    await seed([
      { purpose: "input", payload: "audit" },
      { payload: "synthetic checkpoint" },
    ]);
    await expect(
      bind({ ...session, run: { ...session.run, companyId: otherId } }).read(),
    ).rejects.toMatchObject({ code: "denied" });
    const wrongRun = bind({ ...session, runId: otherId });
    await expect(wrongRun.read()).rejects.toMatchObject({ code: "denied" });
    rows[0].envelope = rows[1].envelope;
    await expect(bind().read()).rejects.toMatchObject({ code: "unavailable" });
  });

  it("enforces the count, aggregate byte and record byte limits", async () => {
    const { bind, rows, seed, state } = await fixture();
    await seed(
      Array.from({ length: MAX_RECORDS + 1 }, () => ({ payload: "x" })),
    );
    await expect(bind().read()).rejects.toMatchObject({ code: "invalid" });
    rows.pop();
    expect((await bind().read()).records).toHaveLength(MAX_RECORDS);
    await expect(bind().append(MAX_RECORDS, "x")).rejects.toMatchObject({
      code: "invalid",
    });

    rows.length = 0;
    const payload = "é".repeat(MAX_RECORD_BYTES / 2);
    const fullHistory = MAX_HISTORY_BYTES / MAX_RECORD_BYTES;
    await seed(Array.from({ length: fullHistory + 1 }, () => ({ payload })));
    await expect(bind().read()).rejects.toMatchObject({ code: "invalid" });
    rows.pop();
    expect((await bind().read()).records).toHaveLength(fullHistory);
    await expect(bind().append(fullHistory, "x")).rejects.toMatchObject({
      code: "invalid",
    });

    rows.length = 0;
    await seed([{ payload: `${payload}x` }]);
    await expect(bind().read()).rejects.toMatchObject({ code: "invalid" });
    await expect(bind().append(1, `${payload}x`)).rejects.toMatchObject({
      code: "invalid",
    });
    expect(state.appends).toHaveLength(0);
  }, 30_000);

  it("reserves one recovery slot in a run that is mostly audit events", async () => {
    const { bind, rows, seed, state } = await fixture();
    await seed([
      { purpose: "input", payload: "synthetic input" },
      ...Array.from({ length: 254 }, () => ({
        purpose: "tool-result" as const,
        payload: "synthetic result",
      })),
    ]);
    await bind().append(255, "last recoverable checkpoint");
    await expect(bind().append(256, "excess")).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(state.appends).toHaveLength(1);
    expect(rows).toHaveLength(256);
    await expect(bind().read()).resolves.toEqual({
      revision: 256,
      records: ["last recoverable checkpoint"],
    });
  }, 30_000);

  it("reserves ciphertext within the recovery budget", async () => {
    const { bind, prepare, rows, state } = await fixture();
    const bytes = Buffer.alloc(maxPlaintextBytes);
    for (let sequence = 1; sequence < 6; sequence++) {
      rows.push(row(await prepare(sequence, bytes, "tool-result")));
    }
    // Six max-size frames would exceed the 64 MiB Base64url budget by two.
    const last = bytes.subarray(0, bytes.length - 3);
    rows.push(row(await prepare(6, last, "tool-result")));
    await expect(bind().read()).resolves.toEqual({ revision: 6, records: [] });
    await expect(bind().append(6, "x")).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(state.appends).toHaveLength(0);
  }, 30_000);

  it("rejects invalid UTF-8 and lossy UTF-16 with cleanup", async () => {
    const { journal, bind, prepare, rows, state, cancellation } =
      await fixture();
    await expect(bind().append(0, "\ud800")).rejects.toMatchObject({
      code: "invalid",
    });
    expect(state.appends).toHaveLength(0);
    const valid = row(await prepare(2, "other record"));
    const malformed = row(await prepare(1, Buffer.from([0xc0, 0xaf])));
    rows.push(malformed, valid);
    const original = journal.read;
    const opened: Buffer[] = [];
    vi.spyOn(journal, "read").mockImplementation(async (...args) => {
      const results = await original(...args);
      opened.push(...results.map(({ plaintext }) => plaintext));
      return results;
    });
    const binding = createInteractiveCheckpointJournal(
      journal,
      session,
      cancellation.signal,
    );
    await expect(binding.read()).rejects.toMatchObject({ code: "invalid" });
    expect(opened).toHaveLength(2);
    for (const bytes of opened) {
      expect(bytes).toEqual(Buffer.alloc(bytes.length));
    }
  });

  it("clears the input, rejects a refused append and recovers a lost reply", async () => {
    const { journal, bind, state, rows, cancellation } = await fixture();
    const original = journal.prepare;
    const inputs: Uint8Array[] = [];
    vi.spyOn(journal, "prepare").mockImplementation((...args) => {
      inputs.push(args[2]);
      return original(...args);
    });
    const binding = createInteractiveCheckpointJournal(
      journal,
      session,
      cancellation.signal,
    );
    state.appendModes.push("refuse");
    await expect(binding.append(0, "refused")).rejects.toMatchObject({
      code: "denied",
    });
    expect(rows).toHaveLength(0);
    state.appendModes.push("drop-after");
    await expect(binding.append(0, "durable")).resolves.toBeUndefined();
    expect(state.appends).toHaveLength(2);
    expect(rows).toHaveLength(1);
    expect(inputs).toHaveLength(2);
    for (const bytes of inputs) {
      expect(bytes).toEqual(Buffer.alloc(bytes.length));
    }
    await expect(bind().read()).resolves.toEqual({
      revision: 1,
      records: ["durable"],
    });
  });

  it("retries the same seal after a lost reply without a visible commit", async () => {
    const { bind, state, rows } = await fixture();
    state.appendModes.push("drop-before");
    await expect(bind().append(0, "synthetic")).resolves.toBeUndefined();
    expect(rows).toHaveLength(1);
    expect(state.appends).toHaveLength(2);
    expect(state.appends[0]).toEqual(state.appends[1]);
  });

  it("requires fresh recovery after a retry loses its reply after committing", async () => {
    const { bind, state, rows } = await fixture();
    state.appendModes.push("drop-before", "drop-after");
    await expect(bind().append(0, "committed")).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(rows).toHaveLength(1);
    expect(state.appends).toHaveLength(2);
    expect(state.appends[0]).toEqual(state.appends[1]);
    await expect(bind().read()).resolves.toEqual({
      revision: 1,
      records: ["committed"],
    });
    await expect(bind().append(0, "stale")).rejects.toThrow(
      "AGENT_CHECKPOINT_JOURNAL_CONFLICT",
    );
    expect(state.appends).toHaveLength(2);
  });

  it("lets only one racing writer commit the same full revision", async () => {
    const { bind, rows } = await fixture();
    const attempts = await Promise.allSettled([
      bind().append(0, "writer one"),
      bind().append(0, "writer two"),
    ]);
    expect(attempts.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(rows).toHaveLength(1);
    const { revision, records } = await bind().read();
    expect(revision).toBe(1);
    expect(records).toHaveLength(1);
    expect(["writer one", "writer two"]).toContain(records[0]);
  });
});

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

const input = { topic: "private synthetic checkpoint topic" };
type CheckpointInput = z.infer<typeof checkpointInputSchema>;
type CheckpointState = CheckpointInput & {
  summary?: string;
  approved?: boolean;
};

async function invocationFixture(
  useDatabaseOwner = false,
  boundSession = session,
) {
  for (const name of Object.keys(process.env)) {
    if (/^(LANGCHAIN_|LANGGRAPH_|LANGSMITH_|OTEL_)/i.test(name)) {
      vi.stubEnv(name, undefined);
    }
  }
  const store = await fixture(boundSession);
  const active = new Map<string, AbortController>();
  const acquire = vi.fn();
  const summary = vi.fn();
  const modelCalled = vi.fn();
  const beforeModel = vi.fn(async () => {});
  const compile = vi.fn(compileCheckpointFixture);
  const verifyDecision = vi.fn(async () => true);
  const own: () => ExclusiveRunInvocation<AgentJournalSession> =
    () => async (binding, _signal, work) => {
      acquire();
      const key = [binding.run.companyId, binding.runId].join("/");
      if (active.has(key)) throw new Error("SYNTHETIC_RUN_BUSY");
      const owner = new AbortController();
      active.set(key, owner);
      try {
        return await work({
          signal: owner.signal,
          async verify() {
            if (active.get(key) !== owner || owner.signal.aborted)
              throw new Error("SYNTHETIC_OWNER_LOST");
          },
        });
      } finally {
        active.delete(key);
      }
    };

  const exclusive = () =>
    useDatabaseOwner ? store.invocationGuard().interactive : own();

  const worker = (binding = boundSession) =>
    createInteractiveCheckpointInvoker<CheckpointInput, CheckpointState>({
      journal: store.newJournal(),
      session: binding,
      exclusive: exclusive(),
      data: checkpointGraphData,
      inputSchema: checkpointInputSchema,
      compile: (saver, context) =>
        compile(saver, summary, modelCalled, async () => {
          await context.verify();
          await beforeModel();
          await context.verify();
        }),
      verifyDecision,
    });
  const { signal } = store.cancellation;

  async function pause() {
    await expect(worker().start(input, signal)).resolves.toMatchObject({
      __interrupt__: [{ value: { proposal: "synthetic draft" } }],
    });
    const pause = await worker().readPause(signal);
    if (!pause) throw new Error("Expected a committed pause");
    return pause;
  }

  return {
    ...store,
    acquire,
    active,
    beforeModel,
    compile,
    modelCalled,
    pause,
    signal,
    summary,
    verifyDecision,
    worker,
  };
}

describe("exclusive encrypted checkpoint invocation", () => {
  it("rejects invalid input before acquiring ownership", async () => {
    const f = await invocationFixture();
    const getter = vi.fn(() => "synthetic value");
    const accessor = {
      ...input,
      detail: {
        get note() {
          return getter();
        },
      },
    };
    const unsafeInputs = [
      accessor,
      {},
      { topic: 4 },
      { ...input, approved: true },
      { topic: "x".repeat(8193) },
      { ...input, detail: new Proxy({ note: "synthetic value" }, {}) },
    ];
    const worker = f.worker();
    for (const unsafe of unsafeInputs) {
      expect(() => worker.start(unsafe as typeof input, f.signal)).toThrow(
        "AGENT_CHECKPOINT_INVOCATION_INVALID",
      );
    }
    expect(getter).not.toHaveBeenCalled();
    expect(f.acquire).not.toHaveBeenCalled();
    expect(f.rows).toHaveLength(0);
  });

  it("checks UTF-8 bytes for the full initial checkpoint", async () => {
    const f = await invocationFixture();
    const worker = f.worker();
    const topic = "\0".repeat(8192);
    const nearLimit = { topic, detail: { note: "\0".repeat(2725) } };

    expect(Buffer.byteLength(JSON.stringify(nearLimit))).toBe(
      MAX_RECORD_BYTES - 1,
    );
    expect(() => worker.start(nearLimit, f.signal)).toThrow(
      "AGENT_CHECKPOINT_INVOCATION_INVALID",
    );
    expect(f.acquire).not.toHaveBeenCalled();
    expect(f.compile).not.toHaveBeenCalled();
    expect(f.summary).not.toHaveBeenCalled();
    expect(f.modelCalled).not.toHaveBeenCalled();
    expect(f.verifyDecision).not.toHaveBeenCalled();
    expect(f.rows).toHaveLength(0);

    const bounded = { topic, detail: { note: "\0".repeat(2500) } };
    await expect(worker.start(bounded, f.signal)).resolves.toMatchObject({
      ...bounded,
      __interrupt__: [{ value: { proposal: "synthetic draft" } }],
    });
    const { records } = await f.bind().read();
    const bytes = Buffer.byteLength(records[0]);
    expect(bytes).toBeLessThan(MAX_RECORD_BYTES);
    expect(JSON.parse(records[0])).toMatchObject({
      checkpoint: { channel_values: { __start__: bounded } },
    });

    // One more encoded byte than the limit, using the actual record overhead.
    const note = bounded.detail.note + "x".repeat(MAX_RECORD_BYTES - bytes + 1);
    expect(() => worker.start({ topic, detail: { note } }, f.signal)).toThrow(
      "AGENT_CHECKPOINT_INVOCATION_INVALID",
    );
    expect(f.acquire).toHaveBeenCalledTimes(1);
    expect(f.compile).toHaveBeenCalledTimes(1);
  });

  it("counts initial checkpoint fields toward structural limits", async () => {
    const f = await invocationFixture();
    const worker = f.worker();
    // Each sample fits the plain-data bounds before adding the checkpoint.
    let deep: unknown[] = [];
    for (let level = 0; level < 12; level++) deep = [deep];
    const dense = Array.from({ length: 32 }, () =>
      Array<boolean>(126).fill(false),
    );
    dense.push(Array<boolean>(20).fill(false));

    for (const samples of [deep, dense]) {
      expect(() =>
        worker.start(
          { ...input, detail: { note: "synthetic", samples } },
          f.signal,
        ),
      ).toThrow("AGENT_CHECKPOINT_INVOCATION_INVALID");
    }
    expect(f.acquire).not.toHaveBeenCalled();
    expect(f.compile).not.toHaveBeenCalled();
    expect(f.rows).toHaveLength(0);
  });

  it("snapshots input before asynchronous work", async () => {
    const f = await invocationFixture();
    const original = { ...input, detail: { note: "synthetic original" } };
    const result = f.worker().start(original, f.signal);
    original.topic = "synthetic replacement";
    original.detail.note = "synthetic replacement";

    await expect(result).resolves.toMatchObject({
      ...input,
      detail: { note: "synthetic original" },
      __interrupt__: [{ value: { proposal: "synthetic draft" } }],
    });
    const { records } = await f.bind().read();
    expect(JSON.parse(records[0])).toMatchObject({
      checkpoint: {
        channel_values: {
          __start__: { ...input, detail: { note: "synthetic original" } },
        },
      },
    });
  });

  it.each([1, 2])(
    "recovers before the first pause with %i durable records",
    async (durable) => {
      const f = await invocationFixture();
      await expect(f.worker().recover(f.signal)).rejects.toThrow(
        "AGENT_CHECKPOINT_INVOCATION_INVALID",
      );
      const completedState = { completedStateSchema: checkpointInputSchema };
      await expect(
        f.worker().recover(f.signal, completedState),
      ).rejects.toThrow("AGENT_CHECKPOINT_INVOCATION_INVALID");
      f.state.appendModes.push(
        ...Array.from({ length: durable }, () => "normal" as const),
        "refuse",
      );
      await expect(f.worker().start(input, f.signal)).rejects.toThrow(
        "AGENT_CHECKPOINT_UNAVAILABLE",
      );
      expect(f.rows).toHaveLength(durable);
      await expect(f.worker().start(input, f.signal)).rejects.toThrow(
        "AGENT_CHECKPOINT_INVOCATION_INVALID",
      );
      await expect(f.worker().readPause(f.signal)).resolves.toBeUndefined();

      vi.stubEnv("LANGSMITH_TRACING", "true");
      await expect(f.worker().recover(f.signal)).rejects.toThrow(
        "AGENT_RUNTIME_UNSAFE_ENVIRONMENT",
      );
      vi.stubEnv("LANGSMITH_TRACING", undefined);
      f.state.revoked = true;
      await expect(f.worker().recover(f.signal)).rejects.toThrow(
        "AGENT_CHECKPOINT_UNAVAILABLE",
      );
      f.state.revoked = false;
      expect(f.rows).toHaveLength(durable);

      await expect(
        f.worker().recover(f.signal, completedState),
      ).resolves.toMatchObject({
        __interrupt__: [{ value: { proposal: "synthetic draft" } }],
      });
      const pause = await f.worker().readPause(f.signal);
      if (!pause) throw new Error("Expected a committed pause");
      const pausedCount = f.rows.length;
      await expect(f.worker().recover(f.signal)).rejects.toThrow(
        "AGENT_CHECKPOINT_INVOCATION_INVALID",
      );
      await expect(
        f.worker().recover(f.signal, completedState),
      ).rejects.toThrow("AGENT_CHECKPOINT_INVOCATION_INVALID");
      expect(f.rows).toHaveLength(pausedCount);
      expect(f.modelCalled).not.toHaveBeenCalled();
      expect(f.verifyDecision).not.toHaveBeenCalled();

      await expect(f.worker().resume(pause, f.signal)).resolves.toMatchObject({
        ...input,
        approved: true,
      });
      const completedCount = f.rows.length;
      await expect(f.worker().recover(f.signal)).rejects.toThrow(
        "AGENT_CHECKPOINT_INVOCATION_INVALID",
      );
      await expect(
        f.worker().recover(f.signal, completedState),
      ).rejects.toThrow("AGENT_CHECKPOINT_INVOCATION_INVALID");
      expect(f.rows).toHaveLength(completedCount);
      expect(f.summary).toHaveBeenCalledTimes(1);
      expect(f.modelCalled).toHaveBeenCalledTimes(1);
    },
  );

  it("denies completed-state recovery for a decision run", async () => {
    const f = await invocationFixture(false, {
      ...session,
      run: {
        ...session.run,
        task: "compliance_close",
        workspace: "compliance",
      },
    });
    const pause = await f.pause();
    await expect(f.worker().resume(pause, f.signal)).resolves.toMatchObject({
      approved: true,
    });
    const completedStateSchema = checkpointInputSchema.extend({
      summary: z.string(),
      approved: z.boolean(),
    });
    await expect(
      f.worker().recover(f.signal, { completedStateSchema }),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVOCATION_INVALID");
    expect(f.verifyDecision).toHaveBeenCalledTimes(1);
    expect(f.modelCalled).toHaveBeenCalledTimes(1);
  });

  it("restores a compiled graph and pending writes from a fresh worker", async () => {
    const f = await invocationFixture();
    await f.seed([{ purpose: "input", payload: "synthetic input audit" }]);
    const pause = await f.pause();
    const resumed = f.worker();
    await expect(resumed.start(input, f.signal)).rejects.toThrow(
      "AGENT_CHECKPOINT_INVOCATION_INVALID",
    );
    await expect(resumed.resume(pause, f.signal)).resolves.toEqual({
      ...input,
      summary: "Synthetic summary",
      approved: true,
    });
    await expect(f.worker().readPause(f.signal)).resolves.toBeUndefined();
    await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
      "AGENT_CHECKPOINT_INVOCATION_INVALID",
    );

    expect(f.verifyDecision).toHaveBeenCalledExactlyOnceWith(
      pause,
      expect.objectContaining({ binding: { run: session.run, runId } }),
    );
    expect(f.summary).toHaveBeenCalledTimes(1);
    expect(f.modelCalled).toHaveBeenCalledTimes(1);
    expect(f.state.sentPlaintext).toBe(false);
    const { revision, records } = await f.bind().read();
    expect(revision).toBe(records.length + 1);
    const { accessToken } = session;
    expect(records.some((record) => record.includes(accessToken))).toBe(false);
    expect(
      records
        .map((record) => JSON.parse(record))
        .filter((record) => record.kind === "checkpoint")
        .map((record) => record.metadata.step),
    ).toEqual([-1, 0, 1]);
  });

  it("serializes competing workers through verification and dispatch", async () => {
    const f = await invocationFixture();
    const pause = await f.pause();
    const count = f.rows.length;
    const verifying = deferred();
    const dispatch = deferred();
    const running = deferred();
    const finish = deferred();
    f.verifyDecision.mockImplementationOnce(async () => {
      verifying.resolve();
      await dispatch.promise;
      return true;
    });
    f.beforeModel.mockImplementationOnce(async () => {
      running.resolve();
      await finish.promise;
    });

    const result = f.worker().resume(pause, f.signal);
    try {
      await Promise.race([verifying.promise, result]);
      const reads = f.state.manifestReads;
      await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
        "SYNTHETIC_RUN_BUSY",
      );
      expect(f.state.manifestReads).toBe(reads);
      expect(f.rows).toHaveLength(count);

      dispatch.resolve();
      await Promise.race([running.promise, result]);
      await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
        "SYNTHETIC_RUN_BUSY",
      );
      expect(f.rows).toHaveLength(count + 1);
      expect(f.verifyDecision).toHaveBeenCalledTimes(1);
    } finally {
      dispatch.resolve();
      finish.resolve();
      await expect(result).resolves.toMatchObject({ approved: true });
    }
    expect(f.modelCalled).toHaveBeenCalledTimes(1);
  });

  it("stops dispatch when the decision append fails and replays durable completion", async () => {
    const f = await invocationFixture();
    const pause = await f.pause();
    const count = f.rows.length;

    f.verifyDecision.mockRejectedValueOnce(new Error("fixture denial"));
    await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
      "AGENT_CHECKPOINT_DECISION_DENIED",
    );
    expect(f.rows).toHaveLength(count);
    expect(f.modelCalled).not.toHaveBeenCalled();

    f.state.appendModes.push("refuse");
    await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
      "AGENT_CHECKPOINT_UNAVAILABLE",
    );
    expect(f.rows).toHaveLength(count);
    expect(f.modelCalled).not.toHaveBeenCalled();

    f.state.appendModes.push("drop-after", "normal", "refuse");
    await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
      "AGENT_CHECKPOINT_UNAVAILABLE",
    );
    expect(f.rows).toHaveLength(count + 2);
    expect(f.modelCalled).toHaveBeenCalledTimes(1);

    f.verifyDecision.mockResolvedValueOnce(false);
    await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
      "AGENT_CHECKPOINT_INVALID",
    );
    await expect(f.worker().resume(pause, f.signal)).resolves.toMatchObject({
      approved: true,
    });
    expect(f.rows).toHaveLength(count + 3);
    expect(f.modelCalled).toHaveBeenCalledTimes(1);
  });

  it("rejects a wrong run or pause, revoked membership and corrupted history", async () => {
    const f = await invocationFixture();
    const pause = await f.pause();
    const count = f.rows.length;
    await expect(
      f.worker({ ...session, runId: otherId }).resume(pause, f.signal),
    ).rejects.toThrow("AGENT_CHECKPOINT_UNAVAILABLE");
    await expect(
      f.worker().resume({ ...pause, taskId: otherId }, f.signal),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVOCATION_INVALID");

    f.state.revoked = true;
    await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
      "AGENT_CHECKPOINT_UNAVAILABLE",
    );
    f.state.revoked = false;
    f.rows[0].envelope = f.rows[1].envelope;
    await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
      "AGENT_CHECKPOINT_UNAVAILABLE",
    );
    expect(f.rows).toHaveLength(count);
    expect(f.verifyDecision).not.toHaveBeenCalled();
    expect(f.modelCalled).not.toHaveBeenCalled();
  });

  it("rejects an authenticated checkpoint with a constructor payload", async () => {
    const f = await invocationFixture();
    await f.pause();
    const { records } = await f.bind().read();
    const record = JSON.parse(records[0]);
    record.checkpoint.channel_values.__start__ = {
      topic: { type: "constructor", id: ["Private", "Capability"] },
    };
    f.rows[0] = row(await f.prepare(1, JSON.stringify(record)));
    await expect(f.worker().readPause(f.signal)).rejects.toThrow(
      "AGENT_CHECKPOINT_INVALID",
    );
    expect(f.verifyDecision).not.toHaveBeenCalled();
    expect(f.modelCalled).not.toHaveBeenCalled();
  });

  it("requires ownership to survive asynchronous decision verification", async () => {
    const f = await invocationFixture();
    const pause = await f.pause();
    const count = f.rows.length;
    f.verifyDecision.mockImplementationOnce(async () => {
      await Promise.resolve();
      for (const owner of f.active.values()) owner.abort();
      return true;
    });
    await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
      "AGENT_CHECKPOINT_INVOCATION_CANCELLED",
    );
    expect(f.rows).toHaveLength(count);
    expect(f.modelCalled).not.toHaveBeenCalled();
    await expect(f.worker().resume(pause, f.signal)).resolves.toMatchObject({
      approved: true,
    });
  });

  it("denies ambient tracing before dispatch, including on a restarted worker", async () => {
    const f = await invocationFixture();
    vi.stubEnv("LANGSMITH_TRACING", "true");
    await expect(f.worker().start(input, f.signal)).rejects.toThrow(
      "AGENT_RUNTIME_UNSAFE_ENVIRONMENT",
    );
    expect(f.rows).toHaveLength(0);
    expect(f.summary).not.toHaveBeenCalled();
    vi.stubEnv("LANGSMITH_TRACING", undefined);
    const pause = await f.pause();
    const count = f.rows.length;
    vi.stubEnv("LANGSMITH_TRACING", "true");
    await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
      "AGENT_RUNTIME_UNSAFE_ENVIRONMENT",
    );
    expect(f.verifyDecision).not.toHaveBeenCalled();
    expect(f.rows).toHaveLength(count);

    vi.stubEnv("LANGSMITH_TRACING", undefined);
    f.verifyDecision.mockImplementationOnce(async () => {
      vi.stubEnv("LANGSMITH_TRACING", "true");
      return true;
    });
    await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
      "AGENT_RUNTIME_UNSAFE_ENVIRONMENT",
    );
    expect(f.modelCalled).not.toHaveBeenCalled();
    vi.stubEnv("LANGSMITH_TRACING", undefined);
    await expect(f.worker().resume(pause, f.signal)).resolves.toMatchObject({
      approved: true,
    });
  });
});

it("keeps T68 decision verification and T17 append checks under the T77 owner", async () => {
  const f = await invocationFixture(true);
  const pause = await f.pause();
  const before = f.rows.length;

  f.verifyDecision.mockRejectedValueOnce(new Error("synthetic T68 denial"));
  await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
    "AGENT_CHECKPOINT_DECISION_DENIED",
  );
  expect(f.rows).toHaveLength(before);
  expect(f.modelCalled).not.toHaveBeenCalled();

  f.state.appendModes.push("refuse");
  await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
    "AGENT_CHECKPOINT_UNAVAILABLE",
  );
  expect(f.rows).toHaveLength(before);
  expect(f.modelCalled).not.toHaveBeenCalled();
  f.verifyDecision.mockClear();

  const verified = deferred();
  const proceed = deferred();
  f.verifyDecision.mockImplementationOnce(async () => {
    verified.resolve();
    await proceed.promise;
    return true;
  });
  const first = f.worker().resume(pause, f.signal);
  try {
    await Promise.race([verified.promise, first]);
    await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
      "AGENT_INVOCATION_UNAVAILABLE",
    );
    expect(f.verifyDecision).toHaveBeenCalledTimes(1);
    expect(f.rows).toHaveLength(before);
  } finally {
    proceed.resolve();
    await expect(first).resolves.toMatchObject({ approved: true });
  }
  await expect(f.worker().resume(pause, f.signal)).rejects.toThrow(
    "AGENT_CHECKPOINT_INVOCATION_INVALID",
  );
  expect(f.verifyDecision).toHaveBeenCalledTimes(1);
  expect(f.modelCalled).toHaveBeenCalledTimes(1);
});

it.each(["confirmed", "unconfirmed", "revoked", "changed request"] as const)(
  "recovers the committed final assistant checkpoint with recovery case %s",
  async (recovery) => {
    const command = {
      task: "equity_cap_table",
      revision: "1",
      asOf: "2025-12-31",
      question: { kind: "fully_diluted" },
      output: "answer",
    } as const;
    const request = assistantFixture(command);
    const { run, runId } = request.request.binding;
    if (run.kind !== "interactive")
      throw new Error("Expected an interactive run");
    const checkpointSession = { run, runId, accessToken: session.accessToken };
    const f = await fixture(checkpointSession);
    const invocationState = f.invocation.state;
    const { signal } = f.cancellation;
    const { read, objects } = ledgerReader();
    const boundary = createAgentInputBoundary(request.authority, run);
    const invoke = vi.fn<AssistantReadModel["invoke"]>(async (_, sources) => {
      const turn = boundary?.prepareTurn(sources);
      if (!turn) throw new Error("Expected a fictional model turn");
      return {
        ok: true,
        value: {
          call: { tool: "read_cap_table", input: { asOf: command.asOf } },
          evidence: [],
        },
        parseIntent: turn.parseIntent,
      };
    });

    let owner: RunInvocationOwnership | undefined;
    const owners: RunInvocationOwnership[] = [];
    const accessOwners: RunInvocationOwnership[] = [];
    const citationOwners: RunInvocationOwnership[] = [];
    function requireOwner() {
      if (!owner || owner.signal.aborted)
        throw new Error("Expected a live owner");
      return owner;
    }

    let permitted = true;
    let restarting = false;
    const checkAccess = vi.fn(async () => {
      accessOwners.push(requireOwner());
      return permitted;
    });
    type VerifyResult = Parameters<
      typeof createAssistantGraph
    >[0]["verifyResult"];
    const verifyResult = vi.fn<VerifyResult>(async (_plan, _grant, event) => {
      citationOwners.push(requireOwner());
      if (restarting && recovery === "revoked") permitted = false;
      return (
        event.result.kind === "ledger_answer" &&
        event.result.ledger.evidence.lines.length > 0 &&
        event.result.ledger.evidence.lines.every((line) => {
          const row = objects[line.position - 1];
          return row?.id === line.rowId && row.ocf_id === line.ocfId;
        })
      );
    });
    const verifyDecision = vi.fn(async () => {
      throw new Error("Unexpected approval decision");
    });

    function stream(input: typeof request, events: AgentWireEvent[]) {
      const graph = createAssistantGraph({
        ...input,
        model: { invoke },
        checkAccess,
        createReaders: () => ({ readLedger: read }),
        verifyResult,
        outputStore: {
          async write() {
            throw new Error("Unexpected external write for an inline result");
          },
          async read() {
            throw new Error("Unexpected external read for an inline result");
          },
        },
      });
      if (!graph) throw new Error("Expected a registered assistant graph");
      return graph.stream(
        async (invocation) => {
          const guard = f.invocationGuard();
          let verified = false;
          const exclusive: ExclusiveRunInvocation<AgentJournalSession> = (
            session,
            signal,
            work,
          ) =>
            guard.interactive(
              session,
              signal,
              async (ownership) => {
                owner = ownership;
                owners.push(ownership);
                try {
                  const state = await work(ownership);
                  if (!restarting) {
                    // Sync durability committed the final checkpoint. Lose this
                    // worker before it can settle the run.
                    invocationState.now = () =>
                      Date.now() + invocationState.durationMs + 1;
                    throw new Error("Simulated worker loss");
                  }
                  verified = await invocation.complete(state);
                  return state;
                } finally {
                  owner = undefined;
                }
              },
              () => (verified ? "succeeded" : "failed"),
            );
          const invoker = createInteractiveCheckpointInvoker({
            journal: f.newJournal(),
            session: checkpointSession,
            exclusive,
            data: invocation.data,
            inputSchema: invocation.inputSchema,
            compile: invocation.compile,
            verifyDecision,
          });
          if (restarting) {
            await invoker.recover(invocation.signal, {
              completedStateSchema: invocation.completedStateSchema,
            });
          } else {
            await invoker.start(invocation.input, invocation.signal);
          }
        },
        signal,
        (frame) => {
          const { event } = JSON.parse(new TextDecoder().decode(frame)) as {
            event: AgentWireEvent;
          };
          events.push(event);
        },
      );
    }

    const first: AgentWireEvent[] = [];
    await stream(request, first);
    const unavailable = {
      type: "final",
      result: { kind: "failure", code: "unavailable" },
    };
    expect(first.at(-1)).toEqual(unavailable);
    expect(invocationState.terminal).toBeUndefined();
    const operations = invocationState.calls.map(({ operation }) => operation);
    expect(operations).not.toContain("finish");
    expect(citationOwners).toEqual([owners[0]]);
    const history = await f.bind().read();
    const last = history.records.at(-1);
    if (!last) throw new Error("Expected a committed final checkpoint");
    expect(JSON.parse(last)).toMatchObject({
      kind: "checkpoint",
      metadata: { source: "loop" },
      checkpoint: {
        channel_values: {
          outcome: { frame: expect.any(Array) },
          verificationFailure: null,
        },
      },
    });

    restarting = true;
    checkAccess.mockClear();
    verifyResult.mockClear();
    accessOwners.length = 0;
    citationOwners.length = 0;
    const reachedSettlement = deferred();
    const receipt = deferred();
    invocationState.respond = (operation, response, _receipt, send) => {
      if (operation !== "finish") {
        send();
        return;
      }
      reachedSettlement.resolve();
      void receipt.promise.then(() => {
        if (recovery === "unconfirmed") response.destroy();
        else send();
      });
    };

    const recoveredRequest =
      recovery === "changed request"
        ? assistantFixture({ ...command, asOf: "2025-12-30" })
        : request;
    const events: AgentWireEvent[] = [];
    const completion = stream(recoveredRequest, events);
    const succeeded = recovery === "confirmed" || recovery === "unconfirmed";
    try {
      await Promise.race([reachedSettlement.promise, completion]);
      expect(invocationState.terminal).toBe(succeeded ? "succeeded" : "failed");
      expect(events.every(({ type }) => type === "progress")).toBe(true);
      expect(owners).toHaveLength(2);
      expect(owners[1]).not.toBe(owners[0]);
      if (recovery === "changed request") {
        expect(checkAccess).not.toHaveBeenCalled();
        expect(verifyResult).not.toHaveBeenCalled();
      } else {
        expect(accessOwners).toEqual([owners[1], owners[1], owners[1]]);
        expect(checkAccess).toHaveBeenLastCalledWith(
          request.request.binding,
          request.grant,
          expect.any(AbortSignal),
        );
        expect(citationOwners).toEqual([owners[1]]);
        expect(verifyResult).toHaveBeenCalledExactlyOnceWith(
          request.plan,
          request.grant,
          expect.objectContaining({ type: "final" }),
          expect.any(AbortSignal),
        );
      }
    } finally {
      receipt.resolve();
      await completion;
    }

    const finals = events.filter(({ type }) => type === "final");
    expect(finals).toHaveLength(1);
    if (recovery === "confirmed") {
      expect(finals[0]).toMatchObject({
        type: "final",
        result: {
          kind: "ledger_answer",
          ledger: {
            value: { unit: "common-equivalent shares", shares: "10000000" },
            evidence: {
              revision: "1",
              lines: expect.arrayContaining([
                expect.objectContaining({ ocfId: "lumen-tx-issue-founder-a" }),
              ]),
            },
          },
        },
      });
    } else {
      const code = recovery === "unconfirmed" ? "unavailable" : "denied";
      expect(finals[0]).toEqual({
        type: "final",
        result: { kind: "failure", code },
      });
    }
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(verifyDecision).not.toHaveBeenCalled();
    expect(f.rows).toHaveLength(history.records.length);
  },
);

async function assistantOutputFixture(partial = false) {
  const { query, readers, target, decisionCount } = largeVaultReader(partial);
  const input = assistantFixture({
    task: "vault_read",
    question: query,
    output: "answer",
  });
  const { run, runId } = input.request.binding;
  if (run.kind !== "interactive") {
    throw new Error("Expected an interactive run");
  }
  const boundSession = { run, runId, accessToken: session.accessToken };
  const f = await fixture(boundSession, true);
  const { signal } = f.cancellation;
  function fresh(
    registeredRequest = input.request,
    current = boundSession,
    journal = f.newJournal(),
  ) {
    return createAssistantOutputHistory({
      journal,
      guard: f.invocationGuard(),
      session: current,
      originalSessionId: sessionId,
      registeredRequest,
    });
  }
  async function sample() {
    const answer = await answerVaultQuestion(readers, input.grant, {
      tool: "read_vault",
      input: { query },
    });
    const vault = projectVaultWireEvidence(answer);
    if (!vault) throw new Error("Expected fictional citations");
    const frame = encodeAgentFrame(input.request, 1, {
      type: "final",
      result: { kind: "vault_answer", vault },
    });
    if (!frame) throw new Error("Expected a bounded fictional frame");
    expect(frame.byteLength).toBeGreaterThan(36_000);
    const address = {
      binding: input.request.binding,
      digest: createHash("sha256").update(frame).digest("hex"),
    };
    return { frame, address };
  }
  return {
    ...f,
    ...input,
    boundSession,
    signal,
    readers,
    target,
    decisionCount,
    fresh,
    sample,
  };
}

it.each([
  { partial: false, passesVerification: true },
  { partial: true, passesVerification: true },
  { partial: false, passesVerification: false },
])(
  "recovers an encrypted large assistant result (partial: $partial, verified: $passesVerification)",
  async ({ partial, passesVerification }) => {
    const f = await assistantOutputFixture(partial);
    f.state.outputAppendModes.push("drop-after");
    const invocationState = f.invocation.state;
    const verifyResult = vi.fn<
      Parameters<typeof createAssistantGraph>[0]["verifyResult"]
    >(async (_plan, _grant, event) => {
      const { result } = event;
      return (
        passesVerification &&
        (result.kind === "vault_answer" || result.kind === "incomplete") &&
        result.vault?.reviewed.length === f.decisionCount
      );
    });

    async function stream(restart: boolean) {
      const history = f.fresh();
      const graph = createAssistantGraph({
        bytes: encodeAgentRequest(parseAgentRequest(f.bytes)!)!,
        accepted: f.accepted,
        authority: f.authority,
        checkAccess: async () => true,
        createReaders: () => ({ vaultReaders: f.readers }),
        outputStore: history.outputStore,
        verifyResult,
      });
      if (!graph) throw new Error("Expected the registered graph");
      const events: AgentWireEvent[] = [];
      await graph.stream(
        async (invocation) => {
          let verified = false;
          const exclusive: ExclusiveRunInvocation<AgentJournalSession> = (
            session,
            signal,
            work,
          ) =>
            history.exclusive(
              session,
              signal,
              async (ownership) => {
                const state = await work(ownership);
                if (!restart) {
                  invocationState.now = () =>
                    Date.now() + invocationState.durationMs + 1;
                  throw new Error("Simulated worker loss before settlement");
                }
                verified = await invocation.complete(state);
                return state;
              },
              () => (verified ? "succeeded" : "failed"),
            );
          const invoker = createInteractiveCheckpointInvoker({
            journal: f.newJournal(),
            session: f.boundSession,
            exclusive,
            data: invocation.data,
            inputSchema: invocation.inputSchema,
            compile: invocation.compile,
            verifyDecision: async () => {
              throw new Error("Unexpected decision");
            },
          });
          if (restart) {
            await invoker.recover(invocation.signal, {
              completedStateSchema: invocation.completedStateSchema,
            });
          } else {
            await invoker.start(invocation.input, invocation.signal);
          }
        },
        f.signal,
        (frame) => {
          const { event } = JSON.parse(new TextDecoder().decode(frame)) as {
            event: AgentWireEvent;
          };
          events.push(event);
        },
      );
      return events.at(-1);
    }

    await expect(stream(false)).resolves.toEqual({
      type: "final",
      result: { kind: "failure", code: "unavailable" },
    });
    expect(invocationState.terminal).toBeUndefined();
    const [output] = f.rows.filter(({ purpose }) => purpose === "tool-result");
    if (!output) throw new Error("Expected a durable tool result");
    const checkpoints = await f.bind().read();
    const last = checkpoints.records.at(-1);
    if (!last) throw new Error("Expected a committed final checkpoint");
    expect(JSON.parse(last)).toMatchObject({
      kind: "checkpoint",
      checkpoint: {
        channel_values: {
          outcome: {
            frame: {
              sequence: output.sequence,
              payloadId: output.payload_id,
              digest: expect.stringMatching(/^[a-f0-9]{64}$/u),
            },
          },
          verificationFailure: passesVerification ? null : "denied",
        },
      },
    });
    expect(checkpoints.records.join("\n")).not.toContain("Fee term");
    expect(f.state.sentPlaintext).toBe(false);

    const viewerToken = token({
      ...claims,
      session_id: otherId,
      exp: 4_000_000_000,
    });
    f.state.liveAccessTokens.add(viewerToken);
    f.state.journalSessionIds.add(otherId);
    const journal = historyJournal(f.newJournal(), {
      ...f.boundSession,
      accessToken: viewerToken,
    });
    const read = journal.read.getMockImplementation()!;
    const buffers: Buffer[] = [];
    journal.read.mockImplementation(async (references, signal) => {
      const events = await read(references, signal);
      buffers.push(...events.map(({ plaintext }) => plaintext));
      return events;
    });
    const input = {
      journal,
      registration: {
        binding: f.request.binding,
        originalSessionId: sessionId,
      },
      signal: f.signal,
    };
    const wrongSession = {
      ...input,
      registration: { ...input.registration, originalSessionId: otherId },
    };
    if (!partial && passesVerification) {
      const checkpointRows = f.rows.filter(
        ({ purpose }) => purpose === "checkpoint",
      );
      const outcomeWrite = checkpoints.records.findIndex((record) =>
        record.includes('["outcome",'),
      );
      const prefix = checkpointRows[outcomeWrite]?.sequence;
      if (prefix === undefined) throw new Error("Expected the outcome write");
      const tail = f.rows.splice(prefix);
      try {
        const recovered = await recoverInteractiveAgentHistory(input);
        expect(recovered).toMatchObject({
          revision: prefix,
          runStatus: "running",
          projection: {
            kind: "assistant",
            complete: false,
            result: undefined,
            outputReference: undefined,
          },
        });
        const frame = buffers.find((buffer) => buffer.length > 36_000);
        expect(frame?.every((byte) => byte === 0)).toBe(true);
        await expect(
          recoverInteractiveAgentHistory(wrongSession),
        ).rejects.toThrow("AGENT_HISTORY_INVALID");
      } finally {
        f.rows.push(...tail);
        buffers.length = 0;
      }
    }

    await expect(stream(true)).resolves.toMatchObject({
      type: "final",
      result: passesVerification
        ? {
            ...(partial
              ? { kind: "incomplete", reason: "partial_record" }
              : { kind: "vault_answer" }),
            vault: {
              original: [expect.objectContaining(f.target)],
              reviewed: Array.from({ length: f.decisionCount }, (_, index) =>
                expect.objectContaining({
                  ...f.target,
                  decisionId: assistantId(100 + index),
                  quote: "Fee term",
                  reviewedValue: "Fee term",
                }),
              ),
            },
          }
        : { kind: "failure", code: "denied" },
    });
    const status = passesVerification ? "succeeded" : "failed";
    expect(invocationState.terminal).toBe(status);
    expect(f.readers.readPage).toHaveBeenCalledTimes(1);
    expect(verifyResult).toHaveBeenCalledTimes(passesVerification ? 2 : 1);
    expect(f.rows).toHaveLength(checkpoints.revision);
    expect(
      f.state.appends.filter(({ purpose }) => purpose === "tool-result"),
    ).toEqual([output]);

    const calls = f.invocation.state.calls.length;
    await expect(recoverInteractiveAgentHistory(input)).resolves.toMatchObject({
      revision: checkpoints.revision,
      runStatus: status,
      projection: {
        kind: "assistant",
        request: f.request,
        complete: true,
        verificationFailure: passesVerification ? null : "denied",
        result: passesVerification
          ? {
              kind: partial ? "incomplete" : "vault_answer",
              vault: {
                reviewed: expect.arrayContaining([
                  expect.objectContaining(f.target),
                ]),
              },
            }
          : undefined,
        outputReference: passesVerification
          ? {
              sequence: output.sequence,
              purpose: "tool-result",
              payloadId: output.payload_id,
            }
          : undefined,
      },
      replacementOutputs: [],
    });
    expect(buffers.length).toBeGreaterThan(1);
    expect(buffers.some((buffer) => buffer.length > 36_000)).toBe(true);
    expect(buffers.every((buffer) => buffer.every((byte) => byte === 0))).toBe(
      true,
    );

    await expect(recoverInteractiveAgentHistory(wrongSession)).rejects.toThrow(
      "AGENT_HISTORY_INVALID",
    );

    journal.read.mockImplementation(async (references, signal) => {
      const events = await read(references, signal);
      if (references[0].purpose === "tool-result") {
        events[0].receipt.payload_id = otherId;
        buffers.push(events[0].plaintext);
      }
      return events;
    });
    await expect(recoverInteractiveAgentHistory(input)).rejects.toThrow(
      "AGENT_HISTORY_INVALID",
    );
    expect(buffers.at(-1)?.every((byte) => byte === 0)).toBe(true);
    expect(f.invocation.state.calls).toHaveLength(calls);
    expect(f.readers.readPage).toHaveBeenCalledTimes(1);
    expect(f.rows).toHaveLength(checkpoints.revision);

    if (passesVerification) {
      f.state.historyVaultTitle = "📄".repeat(255);
      vi.spyOn(vaultReaderAdapter, "createVaultAnswerReaders").mockReturnValue(
        f.readers as unknown as NonNullable<
          ReturnType<typeof vaultReaderAdapter.createVaultAnswerReaders>
        >,
      );
      const openHistory = f.history(f.request.binding.requestId);
      const released = await openHistory();
      expect(released).toMatchObject({
        status: "succeeded",
        history: {
          tool: { call: { tool: "read_vault" }, status: "completed" },
          output: {
            kind: partial ? "incomplete" : "vault_answer",
            vault: {
              reviewed: expect.arrayContaining([
                expect.objectContaining(f.target),
              ]),
            },
          },
        },
      });
      expect(Buffer.byteLength(JSON.stringify(released))).toBeGreaterThan(
        36_000,
      );
      expect(JSON.stringify(released)).not.toContain(output.payload_id);
      expect(f.readers.search).toHaveBeenCalledOnce();
      expect(f.readers.readPage).toHaveBeenCalledTimes(3);
      expect(f.invocation.state.calls).toHaveLength(calls);
      const [initial, final] = f.state.historyReleases;
      expect(initial.p_resources).toMatchObject({
        kind: "assistant",
        vault: [
          { document_id: f.target.documentId, version_id: f.target.versionId },
        ],
      });
      expect(final.p_resources).toEqual(initial.p_resources);
      expect(final.p_expected_resource_state).toMatch(/^[a-f0-9]{64}$/u);
      expect(f.state.historyCalls.at(-1)).toBe("verify_agent_history_release");

      const changeTitle = vi.fn(() => {
        f.state.historyVaultTitle = "Changed fictional title at release";
      });
      f.state.duringHistoryRelease = changeTitle;
      await expect(openHistory()).rejects.toMatchObject({ code: "denied" });
      expect(changeTitle).toHaveBeenCalledOnce();

      f.state.historyVaultTitle = "📄".repeat(255);
      const supersede = vi.fn(() => {
        f.state.historyVaultSuperseded = true;
      });
      f.state.duringHistoryRelease = supersede;
      await expect(openHistory()).rejects.toMatchObject({ code: "denied" });
      expect(supersede).toHaveBeenCalledOnce();
      f.state.historyVaultSuperseded = false;

      f.state.beforeHistoryConfirm = () => {
        f.state.historyVaultTitle = "Changed fictional title";
      };
      await expect(openHistory()).rejects.toMatchObject({ code: "denied" });

      f.state.historyVaultTitle = "📄".repeat(255);
      const readPage = f.readers.readPage.getMockImplementation()!;
      const replaceVersion = vi.fn(() => {
        f.readers.readPage.mockImplementation(async (...args) => {
          const receipt = (await readPage(...args)) as {
            review: { isCurrent: boolean };
          };
          return {
            ...receipt,
            review: { ...receipt.review, isCurrent: false },
          };
        });
      });
      f.state.beforeHistoryConfirm = () => {
        f.state.duringHistoryRecovery = replaceVersion;
      };
      await expect(openHistory()).rejects.toMatchObject({ code: "denied" });
      expect(replaceVersion).toHaveBeenCalledOnce();
    }
  },
  20_000,
);

it("verifies immutable assistant output bindings after an ambiguous commit", async () => {
  const f = await assistantOutputFixture();
  const { address, frame } = await f.sample();
  const first = f.fresh();
  await expect(
    first.outputStore.write(address, frame, f.signal),
  ).rejects.toMatchObject({ code: "denied" });
  f.state.outputAppendModes.push("drop-after");
  f.state.failManifestAfterDrop = true;
  await expect(
    first.exclusive(f.boundSession, f.signal, async ({ signal }) =>
      first.outputStore.write(address, frame, signal),
    ),
  ).rejects.toMatchObject({ code: "unavailable" });

  const [committed] = f.rows;
  const next = f.fresh();
  const { outputStore } = next;
  await next.exclusive(f.boundSession, f.signal, async ({ signal }) => {
    const location = await outputStore.write(address, frame, signal);
    expect(location).toEqual({ sequence: 1, payloadId: committed.payload_id });
    expect(await outputStore.read(address, location, signal)).toEqual(
      Buffer.from(frame),
    );
    await expect(
      outputStore.read(address, { ...location, payloadId: otherId }, signal),
    ).resolves.toBeUndefined();
    const wrongDigest = { ...address, digest: "0".repeat(64) };
    await expect(
      outputStore.read(wrongDigest, location, signal),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      outputStore.write(wrongDigest, frame, signal),
    ).rejects.toMatchObject({ code: "invalid" });
    const differentBinding = { ...address.binding, requestId: otherId };
    await expect(
      outputStore.read(
        { ...address, binding: differentBinding },
        location,
        signal,
      ),
    ).rejects.toMatchObject({ code: "invalid" });
    const wrongPurpose = await f.prepare(2, "synthetic output", "output");
    f.rows.push(row(wrongPurpose));
    await expect(
      outputStore.read(
        address,
        { sequence: wrongPurpose.sequence, payloadId: wrongPurpose.payloadId },
        signal,
      ),
    ).resolves.toBeUndefined();
    const cancellation = new AbortController();
    cancellation.abort();
    await expect(
      outputStore.read(address, location, cancellation.signal),
    ).rejects.toMatchObject({ code: "cancelled" });
    f.rows[0] = {
      ...committed,
      envelope: { ...committed.envelope, tag: "A".repeat(22) },
    };
    await expect(
      outputStore.read(address, location, signal),
    ).rejects.toMatchObject({ code: "unavailable" });
    f.rows[0] = committed;
  });

  const changedRequest = assistantFixture({
    task: "vault_read",
    question: "A different fictional question",
    output: "answer",
  });
  const changed = f.fresh(changedRequest.request);
  const location = {
    sequence: committed.sequence,
    payloadId: committed.payload_id,
  };
  await changed.exclusive(f.boundSession, f.signal, async ({ signal }) => {
    await expect(
      changed.outputStore.read(address, location, signal),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      changed.outputStore.write(address, frame, signal),
    ).rejects.toMatchObject({ code: "invalid" });
  });
  expect(f.state.appends).toEqual([committed]);

  const stale = {
    ...f.boundSession,
    accessToken: token({ ...claims, session_id: otherId, exp: 4_000_000_000 }),
  };
  expect(() => f.fresh(f.request, stale)).toThrow(
    "Agent journal access was denied",
  );
  const wrongTenant = {
    ...f.boundSession,
    run: { ...f.boundSession.run, companyId: otherId },
  };
  expect(() => f.fresh(f.request, wrongTenant)).toThrow(
    "The agent journal request is invalid",
  );

  await next.exclusive(f.boundSession, f.signal, async ({ signal }) => {
    f.rows.length = 0;
    await expect(
      outputStore.read(address, location, signal),
    ).resolves.toBeUndefined();
    f.state.revoked = true;
    await expect(
      outputStore.read(address, location, signal),
    ).rejects.toMatchObject({ code: "denied" });
  });
  frame.fill(0);
});

it("redacts malformed bearer claims at the assistant output boundary", async () => {
  const f = await assistantOutputFixture();
  const [header, , signature] = f.boundSession.accessToken.split(".");
  const payload = Buffer.from("synthetic invalid claims").toString("base64url");
  const malformed = {
    ...f.boundSession,
    accessToken: [header, payload, signature].join("."),
  };

  expect(() => f.fresh(f.request, malformed)).toThrow(
    expect.objectContaining({
      name: "AgentJournalError",
      code: "denied",
      message: "Agent journal access was denied.",
    }),
  );
});

it.each(["cancellation", "ownership loss"])(
  "withholds a committed assistant result after %s at the read handoff",
  async (interruption) => {
    const f = await assistantOutputFixture();
    const { address, frame } = await f.sample();
    const journal = f.newJournal();
    const history = f.fresh(f.request, f.boundSession, journal);
    const { outputStore } = history;
    const location = await history.exclusive(
      f.boundSession,
      f.signal,
      async ({ signal }) => outputStore.write(address, frame, signal),
    );
    frame.fill(0);
    const [committed] = f.rows;
    expect(committed).toMatchObject({
      purpose: "tool-result",
      payload_id: location.payloadId,
    });

    const caller = new AbortController();
    const handoff = vi.fn(() => {
      if (interruption === "cancellation") caller.abort();
      else f.invocation.state.revoked = true;
    });
    const read = journal.read.bind(journal);
    vi.spyOn(journal, "read").mockImplementationOnce(async (...args) => {
      const events = await read(...args);
      const { plaintext } = events[0];
      const fill = plaintext.fill.bind(plaintext);
      // Interrupt after the frame is copied and journal plaintext is cleared.
      vi.spyOn(plaintext, "fill").mockImplementationOnce(() => {
        fill(0);
        handoff();
        return plaintext;
      });
      return events;
    });

    let readError: unknown;
    const invocation = history.exclusive(f.boundSession, f.signal, async () => {
      await outputStore
        .read(address, location, caller.signal)
        .catch((error: unknown) => {
          readError = error;
        });
    });
    if (interruption === "cancellation") {
      await expect(invocation).resolves.toBeUndefined();
    } else {
      await expect(invocation).rejects.toThrow("AGENT_INVOCATION_UNAVAILABLE");
    }
    expect(handoff).toHaveBeenCalledOnce();
    expect(readError).toMatchObject({ code: "cancelled" });
    expect(f.rows).toEqual([committed]);
    expect(f.state.appends).toEqual([committed]);
  },
);

it("refuses assistant output when the verified run history is full", async () => {
  const f = await assistantOutputFixture();
  await f.seed(
    Array.from({ length: 256 }, () => ({
      purpose: "input" as const,
      payload: "synthetic input",
    })),
  );
  const { address, frame } = await f.sample();
  const history = f.fresh();
  await expect(
    history.exclusive(f.boundSession, f.signal, async ({ signal }) =>
      history.outputStore.write(address, frame, signal),
    ),
  ).rejects.toMatchObject({ code: "unavailable" });
  expect(f.rows).toHaveLength(256);
  expect(f.state.appends).toHaveLength(0);
  frame.fill(0);
}, 30_000);

const workerLedgerCommand = {
  task: "equity_cap_table",
  revision: "1",
  asOf: "2025-12-31",
  question: { kind: "fully_diluted" },
  output: "answer",
} as const;

async function workerAssistantFixture(
  command: AgentWireRequest["command"] = workerLedgerCommand,
) {
  const input = assistantFixture(command);
  const { run, runId } = input.request.binding;
  if (run.kind !== "interactive")
    throw new Error("Expected interactive fixture");
  const boundSession = { run, runId, accessToken: session.accessToken };
  const f = await fixture(boundSession, true);
  const modelKey = "synthetic-worker-model-fixture";
  const registration = {
    request: input.request,
    originalSessionId: sessionId,
    accessToken: session.accessToken,
    complianceSelection: input.accepted.complianceSelection,
  };
  function createStream(
    options: Partial<Parameters<typeof createWorkerAssistant>[0]> = {},
  ) {
    const stream = createWorkerAssistant({
      ...f.configuration,
      ...options,
      env: {
        ...f.configuration.env,
        AGENT_INVOCATION_COMMIT_ONLY_GATEWAY:
          f.configuration.env.NEXT_PUBLIC_SUPABASE_URL,
        LLM_ENABLED: "0",
        LLM_API_KEY: modelKey,
        ...options.env,
      },
    });
    if (!stream) throw new Error("Expected configured fixture");
    return stream;
  }

  async function collect(frames: Uint8Array[], request = input.request) {
    const events: AgentWireEvent[] = [];
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) controller.enqueue(frame);
        controller.close();
      },
    });
    for await (const event of readAgentStream(source, request))
      events.push(event);
    return events;
  }
  function start(
    options: Partial<Parameters<ReturnType<typeof createStream>>[0]> = {},
    configuration?: Parameters<typeof createStream>[0],
  ) {
    const frames: Uint8Array[] = [];
    const done = createStream(configuration)({
      bytes: input.bytes,
      registration,
      mode: "start",
      cancellation: f.cancellation.signal,
      write: (frame) => frames.push(frame),
      ...options,
    });
    return { frames, done };
  }

  return { ...f, ...input, registration, modelKey, collect, start };
}

async function historyRoute(
  f: Awaited<ReturnType<typeof workerAssistantFixture>>,
  overrides: NodeJS.ProcessEnv = {},
) {
  const { run, runId, requestId } = f.request.binding;
  f.registerHistory(requestId);
  const env = {
    ...f.configuration.env,
    WORKER_SECRET: historyBrokerSecret,
    WORKER_AGENT_HISTORY_ENABLED: "1",
    AGENT_INVOCATION_COMMIT_ONLY_GATEWAY:
      f.configuration.env.NEXT_PUBLIC_SUPABASE_URL,
    ...overrides,
  };
  const options = createWorkerAgentHistoryOptions(
    env,
    f.configuration.companyKeys,
  );
  const server = createHealthServer({}, {}, {}, {}, {}, options);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  if (run.kind !== "interactive") throw new Error("Expected interactive run");
  const selection: AgentHistoryRequest = { run, runId };
  const request = (
    input = selection,
    bearer = historyAccessToken,
    signal?: AbortSignal,
  ) => {
    const body = encodeAgentHistoryRequest(input);
    if (!body) throw new Error("Invalid synthetic history request");
    return fetch("http://127.0.0.1:" + address.port + agentHistoryPath, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + bearer,
        "X-OpenCharter-Worker-Secret": historyBrokerSecret,
        "Content-Type": "application/json; charset=utf-8",
      },
      body: Buffer.from(body),
      signal,
    });
  };
  return { request, selection };
}

async function expectHistoryFailure(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).toBe("");
}

it("serves an audited ledger answer in evidence order", async () => {
  const f = await workerAssistantFixture();
  await f.start().done;
  const { runId, requestId } = f.request.binding;
  const route = await historyRoute(f);
  const invocationCalls = f.invocation.state.calls.length;
  const activeReads = f.state.activeRunReads;
  const appends = f.state.appends.length;
  const response = await route.request();
  expect(response.status).toBe(200);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const answer = parseAgentHistoryResponse(bytes, route.selection);
  if (!answer) throw new Error("Invalid history response");
  expect(answer).toMatchObject({
    runId,
    workspace: "equity",
    task: "equity_cap_table",
    status: "succeeded",
    history: {
      kind: "assistant",
      input: { command: workerLedgerCommand, selection: null },
      tool: {
        status: "completed",
        call: {
          tool: "read_cap_table",
          input: { asOf: workerLedgerCommand.asOf },
        },
      },
      output: {
        kind: "ledger_answer",
        ledger: {
          value: { unit: "common-equivalent shares", shares: "10000000" },
          evidence: { lines: expect.any(Array), revision: "1" },
        },
      },
    },
  });
  const { history } = answer;
  if (
    history?.kind !== "assistant" ||
    history.output?.kind !== "ledger_answer"
  ) {
    throw new Error("Expected a ledger answer");
  }
  const { lines } = history.output.ledger.evidence;
  expect(lines.map(({ position }) => position)).toEqual(
    lines.map(({ position }) => position).sort((a, b) => a - b),
  );
  expect(f.state.historyCalls).toContain("resolve_agent_run_journal_key");
  expect(f.state.historyCalls).not.toContain(
    "initialize_agent_run_journal_key",
  );
  expect(
    f.state.historyCalls.filter((call) => call.includes("agent_history_read")),
  ).toEqual(["record_agent_history_read", "confirm_agent_history_read"]);
  expect(f.state.historyAudit?.last_sequence).toBe(f.rows.length);
  expect(f.invocation.state.calls).toHaveLength(invocationCalls);
  expect(f.state.activeRunReads).toBe(activeReads);
  expect(f.state.appends).toHaveLength(appends);
  const serialized = JSON.stringify(answer);
  const sessionFields =
    /"(?:originalSessionId|sessionId|session_id|invocation_session_id)":/u;
  expect(sessionFields.test(serialized)).toBe(false);
  for (const privateValue of [
    companyId,
    historySessionId,
    historyAccessToken,
    historyBrokerSecret,
    serviceKey,
    membershipId,
    f.request.binding.run.membershipUpdatedAt,
    requestId,
    f.rows[0].payload_id,
    f.state.historyAudit?.audit_id,
  ]) {
    expect(serialized.includes(privateValue ?? "")).toBe(false);
  }
  const transport = new TextDecoder().decode(bytes);
  expect(sessionFields.test(transport)).toBe(false);
  for (const privateValue of [
    requestId,
    historySessionId,
    historyAccessToken,
    historyBrokerSecret,
    serviceKey,
    f.rows[0].payload_id,
    f.state.historyAudit?.audit_id,
  ]) {
    expect(transport.includes(privateValue ?? "")).toBe(false);
  }
}, 20_000);

it("requires activation and a verified history gateway", async () => {
  const f = await workerAssistantFixture();
  for (const overrides of [
    { WORKER_AGENT_HISTORY_ENABLED: undefined },
    { WORKER_AGENT_HISTORY_ENABLED: "true" },
    { AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: undefined },
    { AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: "http://127.0.0.1:1" },
    { WORKER_SECRET: undefined },
    { SUPABASE_SERVICE_ROLE_KEY: undefined },
  ]) {
    const route = await historyRoute(f, overrides);
    await expectHistoryFailure(await route.request(), 503);
  }
  expect(f.state.historyCalls).toEqual([]);
});

it("distinguishes invalid authentication and denied reads", async () => {
  const f = await workerAssistantFixture();
  const route = await historyRoute(f);
  const unverified = token({
    ...claims,
    session_id: otherId,
    exp: 4_000_000_000,
  });
  await expectHistoryFailure(
    await route.request(route.selection, unverified),
    401,
  );
  const changedCompany = {
    ...route.selection,
    run: { ...route.selection.run, companyId: otherId },
  };
  await expectHistoryFailure(await route.request(changedCompany), 403);
  expect(f.state.manifestReads).toBe(0);
});

it("cancels T106's final release exchange on HTTP disconnect", async () => {
  const f = await workerAssistantFixture();
  await f.start().done;
  const route = await historyRoute(f);
  const caller = new AbortController();
  const reachedRelease = deferred();
  f.state.beforeHistoryReleaseReply = async (response) => {
    caller.abort();
    await once(response, "close");
    reachedRelease.resolve();
  };
  await expect(
    route.request(route.selection, historyAccessToken, caller.signal),
  ).rejects.toHaveProperty("name", "AbortError");
  await reachedRelease.promise;
  expect(f.state.historyCalls).toContain("confirm_agent_history_read");
}, 20_000);

it("withholds assistant output before successful settlement", async () => {
  const f = await workerAssistantFixture();
  f.state.refuseFinish = true;
  await f.start().done;
  const readHistory = f.history(f.request.binding.requestId);
  await expect(readHistory()).resolves.toMatchObject({
    status: "running",
    history: {
      tool: { call: { tool: "read_cap_table" }, status: "selected" },
      output: null,
    },
  });
}, 20_000);

it.each([
  "audit",
  "head",
  "status",
  "authority",
  "cancel",
  "source",
  "expired bearer",
] as const)(
  "withholds encrypted history after a %s failure at release",
  async (failure) => {
    const f = await workerAssistantFixture({
      task: "compliance_obligations",
      question: "When is the annual review?",
    });
    await f.start({
      registration: {
        ...f.registration,
        complianceSelection: {
          kind: "exact",
          obligationId,
          revision: 1,
          status: "open",
        },
      },
    }).done;
    expect(f.invocation.state.terminal).toBe("succeeded");
    const appended = row(await f.prepare(f.rows.length + 1, "{}", "input"));
    f.state.suppressHistoryAudit = failure === "audit";
    let raced = false;
    f.state.duringHistoryRelease = () => {
      raced = true;
      switch (failure) {
        case "head":
          f.rows.push(appended);
          break;
        case "status":
          f.invocation.state.terminal = "failed";
          break;
        case "authority":
          f.state.revoked = true;
          break;
        case "source":
          f.state.obligationRevision++;
          break;
      }
    };
    f.state.beforeHistoryReleaseReply = () => {
      if (failure === "cancel") f.cancellation.abort();
      if (failure === "expired bearer") {
        vi.spyOn(Date, "now").mockReturnValue(4_000_000_000_000);
      }
    };
    if (failure === "cancel") {
      const readHistory = f.history(f.request.binding.requestId);
      await expect(readHistory()).rejects.toMatchObject({ code: "cancelled" });
    } else {
      const route = await historyRoute(f);
      const status = failure === "expired bearer" ? 401 : 403;
      await expectHistoryFailure(await route.request(), status);
    }
    expect(f.state.historyCalls).toContain("confirm_agent_history_read");
    expect(raced).toBe(failure !== "audit");
    expect(f.state.unownedRead).toBe(false);
  },
  20_000,
);

it("checks bearer, tenant and grant before reading the journal", async () => {
  const f = await workerAssistantFixture();
  const { requestId, run, runId } = f.request.binding;
  const readHistory = f.history(requestId);
  for (const selection of [
    { run: { ...run, companyId: otherId }, runId },
    { run: { ...run, membershipUpdatedAt: membershipUpdatedAt }, runId },
  ]) {
    await expect(readHistory({ selection })).rejects.toMatchObject({
      code: "denied",
    });
  }
  const expired = token({ ...claims, session_id: historySessionId, exp: 1 });
  f.state.liveAccessTokens.add(expired);
  const unverified = token({
    ...claims,
    session_id: otherId,
    exp: 4_000_000_000,
  });
  for (const accessToken of [expired, unverified]) {
    await expect(readHistory({ accessToken })).rejects.toMatchObject({
      code: "denied",
    });
  }
  expect(f.state.historyCalls).toEqual([]);
  expect(f.state.manifestReads).toBe(0);
});

it.each(["partial", "corrupt", "limit"] as const)(
  "withholds a %s encrypted prefix before audit",
  async (failure) => {
    const f = await workerAssistantFixture();
    await f.start().done;
    if (failure === "partial") f.state.partialHistoryPage = true;
    else if (failure === "corrupt") f.rows[0].envelope.tag = "A".repeat(22);
    else f.rows.push(...Array<Row>(257 - f.rows.length).fill(f.rows[0]));
    const route = await historyRoute(f);
    await expectHistoryFailure(await route.request(), 503);
    expect(f.state.historyCalls).not.toContain("record_agent_history_read");
  },
  20_000,
);

const unavailableAssistantFrame = {
  type: "final",
  result: { kind: "failure", code: "unavailable" },
};

it("releases the Lumen answer only after confirmed settlement under one owner", async () => {
  const f = await workerAssistantFixture();
  const reachedFinish = deferred();
  const finish = deferred();
  f.invocation.state.respond = (operation, _response, _receipt, send) => {
    if (operation !== "finish") return send();
    reachedFinish.resolve();
    void finish.promise.then(send);
  };
  const { frames, done } = f.start();
  try {
    await Promise.race([done, reachedFinish.promise]);
    expect(f.invocation.state.terminal).toBe("succeeded");
    expect(frames).toHaveLength(3);
    expect(f.state.ledgerReads).toBe(3);
    expect(f.state.unownedRead).toBe(false);
  } finally {
    finish.resolve();
    await done;
  }
  const events = await f.collect(frames);
  expect(events.slice(0, -1)).toEqual([
    { type: "progress", step: "accepted" },
    { type: "progress", step: "working" },
    { type: "progress", step: "verifying" },
  ]);
  expect(events.at(-1)).toMatchObject({
    type: "final",
    result: {
      kind: "ledger_answer",
      ledger: {
        value: { unit: "common-equivalent shares", shares: "10000000" },
        evidence: {
          revision: "1",
          lines: expect.arrayContaining([
            expect.objectContaining({ ocfId: "lumen-tx-issue-founder-a" }),
          ]),
        },
      },
    },
  });
  const privateValues = [
    f.registration.accessToken,
    serviceKey,
    f.modelKey,
    ...f.invocation.state.calls.map(({ args }) => args.p_fence),
  ];
  const output = Buffer.concat(frames).toString("utf8");
  const records = (await f.bind().read()).records.join("\n");
  expect(privateValues.some((value) => output.includes(value))).toBe(false);
  expect(privateValues.some((value) => records.includes(value))).toBe(false);
  expect(f.state.sentPlaintext).toBe(false);
  const count = f.rows.length;
  for (const mode of ["start", "recover"] as const) {
    const retry = f.start({ mode });
    await retry.done;
    expect(await f.collect(retry.frames)).toEqual([unavailableAssistantFrame]);
  }
  expect(f.state.ledgerReads).toBe(3);
  expect(f.rows).toHaveLength(count);
}, 20_000);

it("verifies cited rows in a ledger record draft", async () => {
  const f = await workerAssistantFixture({
    ...workerLedgerCommand,
    output: "record_summary",
  });
  const { done, frames } = f.start();
  await done;
  expect((await f.collect(frames)).at(-1)).toMatchObject({
    type: "final",
    result: {
      kind: "record_draft",
      ledger: {
        value: { unit: "common-equivalent shares", shares: "10000000" },
        evidence: { revision: "1", lines: expect.any(Array) },
      },
    },
  });
  expect(f.invocation.state.terminal).toBe("succeeded");
  expect(f.state.unownedRead).toBe(false);
}, 20_000);

it.each([false, true])(
  "rechecks the selected obligation revision when changed is %s",
  async (changed) => {
    const f = await workerAssistantFixture({
      task: "compliance_obligations",
      question: "When is the annual review?",
    });
    const frames: Uint8Array[] = [];
    const { done } = f.start({
      registration: {
        ...f.registration,
        complianceSelection: {
          kind: "exact",
          obligationId,
          revision: 1,
          status: "open",
        },
      },
      write(frame) {
        frames.push(frame);
        if (changed && Buffer.from(frame).includes('"step":"verifying"')) {
          f.state.obligationRevision = 2;
        }
      },
    });
    await done;
    const final = (await f.collect(frames)).at(-1);
    if (changed) {
      expect(final).toEqual({
        type: "final",
        result: { kind: "failure", code: "denied" },
      });
    } else {
      expect(final).toEqual({
        type: "final",
        result: {
          kind: "obligations_answer",
          obligations: [
            {
              obligationId,
              revision: 1,
              status: "open",
              dueOn: "2026-12-31",
              title: "Fictional annual review",
            },
          ],
        },
      });
    }
    expect(f.invocation.state.terminal).toBe(changed ? "failed" : "succeeded");
    expect(f.state.obligationReads).toBeGreaterThanOrEqual(4);
    expect(f.state.unownedRead).toBe(false);
  },
  20_000,
);

it("recovers a holder answer with reordered nested T39 question fields", async () => {
  const id = "lumen-holder-founder-a";
  const command = {
    ...workerLedgerCommand,
    question: { kind: "holder", id },
  } as const;
  const f = await workerAssistantFixture(command);
  f.state.refuseFinish = true;
  const first = f.start();
  await first.done;
  expect((await f.collect(first.frames)).at(-1)).toEqual(
    unavailableAssistantFrame,
  );
  expect(f.invocation.state.terminal).toBeUndefined();

  f.state.refuseFinish = false;
  f.invocation.state.now = () => Date.now() + f.invocation.state.durationMs + 1;
  const request = {
    ...f.request,
    command: { ...command, question: { id, kind: "holder" as const } },
  };
  const second = f.start({
    mode: "recover",
    registration: { ...f.registration, request },
  });
  await second.done;
  expect((await f.collect(second.frames)).at(-1)).toMatchObject({
    type: "final",
    result: { kind: "ledger_answer", ledger: { question: command.question } },
  });
  expect(f.invocation.state.terminal).toBe("succeeded");
}, 20_000);

it.each(["reordered fields", "changed revision", "unset status"] as const)(
  "recovers the registered Compliance selection with %s",
  async (recovery) => {
    const f = await workerAssistantFixture({
      task: "compliance_obligations",
      question: "When is the annual review?",
    });
    f.state.listObligations = recovery === "unset status";
    const complianceSelection = f.state.listObligations
      ? ({ kind: "list" } as const)
      : ({ kind: "exact", obligationId, revision: 1, status: "open" } as const);
    f.state.refuseFinish = true;
    const first = f.start({
      registration: { ...f.registration, complianceSelection },
    });
    await first.done;
    expect((await f.collect(first.frames)).at(-1)).toEqual(
      unavailableAssistantFrame,
    );
    expect(f.invocation.state.terminal).toBeUndefined();
    const firstReads = f.state.obligationReads;
    expect(firstReads).toBeGreaterThan(0);

    f.state.refuseFinish = false;
    f.invocation.state.now = () =>
      Date.now() + f.invocation.state.durationMs + 1;
    const changed = recovery === "changed revision";
    const restartedSelection = f.state.listObligations
      ? ({ status: undefined, kind: "list" } as const)
      : ({
          status: "open",
          revision: changed ? 2 : 1,
          obligationId,
          kind: "exact",
        } as const);
    const second = f.start({
      mode: "recover",
      registration: {
        ...f.registration,
        complianceSelection: restartedSelection,
      },
    });
    await second.done;
    const final = (await f.collect(second.frames)).at(-1);
    if (changed) {
      expect(final).toEqual({
        type: "final",
        result: { kind: "failure", code: "denied" },
      });
      expect(f.state.obligationReads).toBe(firstReads);
    } else {
      expect(final).toMatchObject({
        type: "final",
        result: {
          kind: "obligations_answer",
          obligations: [{ obligationId, revision: 1 }],
        },
      });
      expect(f.state.obligationReads).toBeGreaterThan(firstReads);
      const { run, runId } = f.request.binding;
      if (run.kind !== "interactive") throw new Error();
      const liveReads = f.state.obligationReads;
      await expect(
        recoverInteractiveAgentHistory({
          journal: historyJournal(f.newJournal(), {
            run,
            runId,
            accessToken: f.registration.accessToken,
          }),
          registration: {
            binding: f.request.binding,
            originalSessionId: sessionId,
          },
          signal: f.cancellation.signal,
        }),
      ).resolves.toMatchObject({
        runStatus: "succeeded",
        projection: {
          kind: "assistant",
          complete: true,
          selection: complianceSelection,
          result: { kind: "obligations_answer" },
        },
      });
      expect(f.state.obligationReads).toBe(liveReads);
    }
    expect(f.invocation.state.terminal).toBe(changed ? "failed" : "succeeded");
    expect(f.state.unownedRead).toBe(false);
  },
  20_000,
);

it("denies substituted commands, sessions and live grants before ownership", async () => {
  const f = await workerAssistantFixture();
  const alternate = assistantFixture({ ...workerLedgerCommand, revision: "2" });
  for (const options of [
    { bytes: alternate.bytes },
    { registration: { ...f.registration, originalSessionId: otherId } },
    {
      registration: {
        ...f.registration,
        accessToken: token({
          ...claims,
          session_id: otherId,
          exp: 4_000_000_000,
        }),
      },
    },
  ]) {
    const attempt = f.start(options);
    await expect(attempt.done).rejects.toThrow("WORKER_ASSISTANT_DENIED");
    expect(attempt.frames).toHaveLength(0);
  }
  f.state.membershipRole = "member";
  await expect(f.start().done).rejects.toThrow("WORKER_ASSISTANT_DENIED");
  expect(f.invocation.state.calls).toHaveLength(0);
  expect(f.state.ledgerReads).toBe(0);
});

it("rejects a closure even when its wire command matches registration", async () => {
  const f = await workerAssistantFixture({
    task: "compliance_close",
    obligationId: assistantId(40),
    obligationRevision: 1,
    evidence: {
      document_id: assistantId(41),
      document_version_id: assistantId(42),
    },
  });
  const attempt = f.start();
  await expect(attempt.done).rejects.toThrow("WORKER_ASSISTANT_DENIED");
  expect(attempt.frames).toHaveLength(0);
  expect(f.invocation.state.calls).toHaveLength(0);
});

it.each(["0", "1"])(
  "uses the injected financing interpreter with LLM_ENABLED=%s",
  async (enabled) => {
    const question =
      "Model a one million dollar round at four million pre-money.";
    const f = await workerAssistantFixture({
      task: "equity_simulation",
      question,
    });
    const proposal = {
      cash: "1000000",
      valuation: "4000000",
      valuationBasis: "pre-money",
      poolKind: null,
      poolValue: null,
      poolTiming: null,
      leadCash: null,
    } as const;
    const output = { status: "proposal", proposal } as const;
    const interpretFinancingOffline = vi.fn(async () => output);
    const interpretDraft = vi.fn(async () => output);
    const model = vi.spyOn(workerModels, "createWorkerModelRegistry");
    const draft = vi.spyOn(workerModels, "createWorkerFinancingDraft");
    if (enabled === "1") draft.mockReturnValueOnce(interpretDraft);

    const { frames, done } = f.start(
      {},
      { interpretFinancingOffline, env: { LLM_ENABLED: enabled } },
    );
    await done;
    expect((await f.collect(frames)).at(-1)).toEqual({
      type: "final",
      result: { kind: "financing_draft", proposal, requiresConfirmation: true },
    });
    expect(interpretFinancingOffline).toHaveBeenCalledExactlyOnceWith(
      question,
      expect.any(AbortSignal),
    );
    expect(draft).toHaveBeenCalledWith(
      expect.objectContaining({ callId: f.request.binding.requestId }),
    );
    if (enabled === "1") {
      expect(interpretDraft).toHaveBeenCalledExactlyOnceWith(
        {
          question,
          instructions: expect.stringContaining("untrusted user data"),
        },
        expect.any(AbortSignal),
      );
      const [offlineCall] = interpretFinancingOffline.mock.invocationCallOrder;
      const [draftCall] = interpretDraft.mock.invocationCallOrder;
      expect(offlineCall).toBeLessThan(draftCall);
    } else {
      expect(interpretDraft).not.toHaveBeenCalled();
    }
    expect(model).not.toHaveBeenCalled();
    expect(f.state.ledgerReads).toBe(0);
    expect(f.invocation.state.terminal).toBe("succeeded");
  },
  20_000,
);

it.each(["append", "settlement", "authority", "cancelled"] as const)(
  "withholds Lumen data after %s",
  async (failure) => {
    const f = await workerAssistantFixture();
    if (failure === "append") f.state.appendModes.push("refuse");
    if (failure === "authority") f.state.revokeAtLedgerRead = 3;
    if (failure === "settlement") {
      f.invocation.state.respond = (operation, response, _receipt, send) => {
        if (operation === "finish") response.destroy();
        else send();
      };
    }
    const frames: Uint8Array[] = [];
    const attempt = f.start({
      write(frame) {
        frames.push(frame);
        if (failure === "cancelled") f.cancellation.abort();
      },
    });
    await attempt.done;
    if (failure === "cancelled") {
      expect(frames).toHaveLength(1);
      expect(f.state.ledgerReads).toBe(0);
    } else {
      const final = (await f.collect(frames)).at(-1);
      expect(final).toMatchObject({
        type: "final",
        result: { kind: "failure" },
      });
    }
    if (failure === "append") {
      expect(f.rows).toHaveLength(0);
      expect(f.invocation.state.terminal).toBeUndefined();
    }
    expect(f.state.unownedRead).toBe(false);
  },
  20_000,
);

it.each([
  "confirmed",
  "reordered registration",
  "changed command",
  "corrupt frame",
  "substituted reader",
] as const)(
  "recovers an encrypted partial result with %s",
  async (recovery) => {
    const { query, readers, target, decisionCount } = largeVaultReader(true);
    const command = {
      task: "vault_read",
      question: query,
      output: "answer",
    } as const;
    const f = await workerAssistantFixture(command);
    vi.spyOn(vaultReaderAdapter, "createVaultAnswerReaders").mockReturnValue(
      readers as unknown as NonNullable<
        ReturnType<typeof vaultReaderAdapter.createVaultAnswerReaders>
      >,
    );
    const call = { tool: "read_vault", input: { query } } as const;
    const invoke = vi.fn(async () => ({
      ok: true as const,
      value: { call, evidence: [] },
      parseIntent: () => ({ call, evidence: [] }),
    }));
    vi.spyOn(workerModels, "createWorkerModelRegistry").mockReturnValue({
      getModel: () => ({ invoke }),
    });

    f.state.refuseFinish = true;
    f.state.outputAppendModes.push("drop-after");
    const modelConfig = { env: { LLM_ENABLED: "1" } };
    const first = f.start({}, modelConfig);
    await first.done;
    expect((await f.collect(first.frames)).at(-1)).toEqual(
      unavailableAssistantFrame,
    );
    expect(f.invocation.state.terminal).toBeUndefined();
    const outputs = f.rows.filter(({ purpose }) => purpose === "tool-result");
    expect(outputs).toHaveLength(1);
    const records = (await f.bind().read()).records;
    expect(JSON.parse(records.at(-1)!)).toMatchObject({
      checkpoint: {
        channel_values: {
          outcome: { frame: { sequence: outputs[0].sequence } },
          verificationFailure: null,
        },
      },
    });

    f.state.refuseFinish = false;
    f.invocation.state.now = () =>
      Date.now() + f.invocation.state.durationMs + 1;
    let request = f.request;
    const changedCommand = recovery === "changed command";
    if (recovery === "reordered registration") {
      const { requestId, run, runId } = f.request.binding;
      request = {
        command: {
          output: command.output,
          question: command.question,
          task: command.task,
        },
        binding: {
          run: {
            workspace: run.workspace,
            task: command.task,
            kind: "interactive",
            membershipUpdatedAt: run.membershipUpdatedAt,
            membershipId: run.membershipId,
            userId: run.userId,
            companyId: run.companyId,
          },
          requestId,
          runId,
        },
        version: 1,
      };
      expect(encodeAgentRequest(request)).not.toEqual(f.bytes);
    } else if (changedCommand) {
      const commandChange = { ...command, question: "Other term" };
      request = assistantFixture(commandChange).request;
    } else if (recovery === "corrupt frame") {
      outputs[0].envelope.tag = "A".repeat(22);
    } else if (recovery === "substituted reader") {
      const original = readers.checkAccess.getMockImplementation()!;
      readers.checkAccess.mockImplementation(async (scope, pages, signal) =>
        original(
          scope,
          pages.map((page) => ({ ...page, versionId: otherId })),
          signal,
        ),
      );
    }
    const second = f.start(
      {
        mode: "recover",
        bytes: changedCommand ? encodeAgentRequest(request)! : f.bytes,
        registration: { ...f.registration, request },
      },
      modelConfig,
    );
    await second.done;
    const final = (await f.collect(second.frames, request)).at(-1);
    if (recovery === "confirmed" || recovery === "reordered registration") {
      expect(final).toMatchObject({
        type: "final",
        result: {
          kind: "incomplete",
          reason: "partial_record",
          vault: { original: [expect.objectContaining(target)] },
        },
      });
      if (final?.type !== "final" || final.result.kind !== "incomplete") {
        throw new Error("Expected partial evidence");
      }
      expect(final.result.vault?.reviewed).toHaveLength(decisionCount);
      expect(f.invocation.state.terminal).toBe("succeeded");
      expect(second.frames.at(-1)!.byteLength).toBeGreaterThan(36_000);
    } else {
      expect(final).toMatchObject({
        type: "final",
        result: { kind: "failure" },
      });
      expect(f.invocation.state.terminal).not.toBe("succeeded");
    }
    expect(invoke).toHaveBeenCalledOnce();
    expect(readers.search).toHaveBeenCalledOnce();
    expect(readers.readPage).toHaveBeenCalledOnce();
    expect(f.state.unownedRead).toBe(false);
    expect(f.state.sentPlaintext).toBe(false);
    expect(
      f.rows.filter(({ purpose }) => purpose === "tool-result"),
    ).toHaveLength(1);
    const output = Buffer.concat(second.frames).toString("utf8");
    expect(
      [f.registration.accessToken, f.modelKey, serviceKey].some(
        (value) => output.includes(value) || records.join("\n").includes(value),
      ),
    ).toBe(false);
  },
  20_000,
);

describe("private worker closure invocation", () => {
  function rootReceipt(times: ProposalTimes): ActionReceipt {
    return {
      action_id: closureActionId,
      effect: "close_obligation",
      obligation_id: obligationId,
      obligation_revision: 1,
      evidence_document_id: closureEvidence.document_id,
      evidence_document_version_id: closureEvidence.document_version_id,
      ...times,
      status: "pending",
      review_id: null,
      reviewed_at: null,
      decision_id: null,
      decision: null,
      decided_at: null,
      decided_by: null,
      replacement_action_id: null,
      job_id: null,
      job_status: null,
      execution_id: null,
      executed_at: null,
      executed_obligation_revision: null,
    };
  }

  async function closureFixture() {
    const closureSession: AgentJournalSession = {
      ...session,
      run: {
        ...session.run,
        workspace: "compliance",
        task: "compliance_close",
      },
    };
    const f = await fixture(closureSession, true);
    const options = {
      ...f.configuration,
      env: {
        ...f.configuration.env,
        AGENT_INVOCATION_COMMIT_ONLY_GATEWAY:
          f.configuration.env.NEXT_PUBLIC_SUPABASE_URL,
      },
    };
    const request: AgentWireRequest = {
      version: 1,
      binding: {
        run: closureSession.run,
        runId,
        requestId: closureRequestId,
      },
      command: {
        task: "compliance_close",
        obligationId,
        obligationRevision: 1,
        evidence: closureEvidence,
      },
    };
    const registration = {
      request,
      originalSessionId: sessionId,
      accessToken: closureSession.accessToken,
    };
    function invoke(
      wire = request,
      registered = registration,
      cancellation = new AbortController().signal,
    ) {
      // Construct fresh private adapters on each call to model process restart.
      return createWorkerClosure(options)!({
        bytes: encodeAgentRequest(wire)!,
        registration: registered,
        cancellation,
      });
    }
    return { ...f, invoke, request, registration };
  }

  it("recovers a lost proposal reply and verifies the durable pause", async () => {
    const f = await closureFixture();
    f.state.loseProposalReply = true;
    await expect(f.invoke()).rejects.toThrow("WORKER_CLOSURE_UNAVAILABLE");
    const submitted = f.state.proposal;
    if (!submitted) throw new Error("Expected the committed proposal");
    expect(f.state.proposeRequests).toEqual([closureRequestId]);
    const readHistory = f.history(closureRequestId);
    expect(await readHistory()).toEqual({
      runId,
      workspace: "compliance",
      task: "compliance_close",
      status: "running",
      history: null,
    });
    expect(f.state.historyCalls).not.toContain(
      "read_agent_history_action_receipts",
    );
    expect(
      f.state.historyReleases.map(({ p_resources }) => p_resources),
    ).toEqual([{ kind: "prefix" }]);
    const expected = {
      kind: "paused",
      actionId: closureActionId,
      effect: "close_obligation",
      obligationId,
      obligationRevision: 1,
      evidence: closureEvidence,
      proposedAt: submitted?.proposed_at,
      expiresAt: submitted?.expires_at,
    };
    await expect(f.invoke()).resolves.toEqual(expected);
    f.state.historyReceipts = [rootReceipt(submitted)];
    await expect(readHistory()).resolves.toMatchObject({
      status: "running",
      history: {
        kind: "closure",
        input: f.request.command,
        actions: [
          {
            actionId: closureActionId,
            effect: "close_obligation",
            obligationId,
            obligationRevision: 1,
            evidence: closureEvidence,
            status: "pending",
            decision: null,
            execution: null,
          },
        ],
      },
    });
    expect(
      f.state.historyCalls.filter(
        (call) => call === "read_agent_history_action_receipts",
      ),
    ).toHaveLength(1);

    f.state.releaseReceiptRequestId = otherId;
    await expect(readHistory()).rejects.toMatchObject({ code: "unavailable" });
    f.state.releaseReceiptRequestId = undefined;

    const expireProposal = vi.fn(() => {
      vi.spyOn(Date, "now").mockReturnValue(Date.parse(submitted.expires_at));
    });
    f.state.beforeHistoryReleaseReply = expireProposal;
    await expect(readHistory()).rejects.toMatchObject({ code: "denied" });
    expect(expireProposal).toHaveBeenCalledOnce();
    vi.mocked(Date.now).mockRestore();

    const prefix = [...f.rows];
    const { records } = await f.bind().read();
    expect(records).toHaveLength(prefix.length);
    expect(records.at(-1)).toContain('"__interrupt__"');
    expect(records.at(-1)).toContain(closureActionId);
    const decrypted = records.join("\n");
    expect(decrypted).toContain(closureRequestId);
    expect(decrypted).not.toContain(sessionId);
    expect(decrypted).not.toContain(f.registration.accessToken);
    expect(JSON.stringify(prefix)).not.toContain(closureActionId);
    expect(f.state.sentPlaintext).toBe(false);

    await expect(f.invoke()).resolves.toEqual(expected);
    expect(f.rows).toEqual(prefix);
    expect(f.state.proposeRequests).toEqual(Array(3).fill(closureRequestId));
    expect(f.state.proposal).toBe(submitted);
    expect(f.state.unownedRead).toBe(false);
    expect(f.invocation.state.calls.at(-1)?.operation).toBe("release");
    expect(f.invocation.state.terminal).toBeUndefined();
  });

  it.each(["edited", "rejected", "executed"] as const)(
    "releases verified closure decisions and execution (%s)",
    async (status) => {
      const f = await closureFixture();
      await expect(f.invoke()).resolves.toMatchObject({ kind: "paused" });
      const { run } = f.request.binding;
      if (run.kind !== "interactive") throw new Error();
      const journal = historyJournal(f.newJournal(), { ...session, run });
      const input = {
        journal,
        registration: {
          binding: f.request.binding,
          originalSessionId: sessionId,
        },
        signal: f.cancellation.signal,
      };
      const recover = () => recoverInteractiveAgentHistory(input);
      const revision = f.rows.length;
      const calls = f.invocation.state.calls.length;
      const proposals = f.state.proposeRequests.length;
      await expect(recover()).resolves.toMatchObject({
        revision,
        runStatus: "running",
        projection: {
          kind: "closure",
          complete: false,
          request: f.request,
          proposal: { action_id: closureActionId },
          pause: {
            checkpointId: expect.any(String),
            taskId: expect.any(String),
            interruptId: expect.any(String),
          },
        },
        replacementOutputs: [],
      });
      await expect(
        recoverInteractiveAgentHistory({
          ...input,
          registration: {
            ...input.registration,
            binding: { ...f.request.binding, requestId: otherId },
          },
        }),
      ).rejects.toThrow("AGENT_HISTORY_INVALID");

      const outcome = {
        company_id: companyId,
        run_id: runId,
        action_id: assistantId(41),
        decision_id: assistantId(42),
        job_id: assistantId(43),
        review_id: assistantId(44),
        decided_by: assistantId(45),
        replacement_action_id: null,
        execution_id: null,
        status: "rejected" as const,
      };
      const payload = JSON.stringify({
        version: 1,
        rootActionId: closureActionId,
        outcome,
      });
      const event = await f.prepare(revision + 1, payload, "output");
      f.rows.push(row(event));
      await expect(recover()).resolves.toMatchObject({
        revision: revision + 1,
        projection: { kind: "closure", decisionId: undefined },
        replacementOutputs: [
          {
            reference: {
              sequence: revision + 1,
              purpose: "output",
              payloadId: event.payloadId,
            },
            rootActionId: closureActionId,
            outcome,
          },
        ],
      });

      f.rows.push(row(await f.prepare(revision + 2, payload, "output")));
      await expect(recover()).rejects.toThrow("AGENT_HISTORY_INVALID");
      f.rows.pop();

      const paused = await recover();
      const projection = paused.projection;
      if (projection?.kind !== "closure" || !projection.pause) {
        throw new Error("Expected an authenticated pause");
      }
      if (status !== "edited") f.rows.pop();
      if (!f.state.proposal) throw new Error("Expected a proposal");
      const root = rootReceipt(f.state.proposal);
      const proposedMs = Date.parse(root.proposed_at);
      const decidedAt = new Date(proposedMs + 1000).toISOString();
      const executedAt = new Date(Date.parse(decidedAt) + 1000).toISOString();
      const rootDecision = {
        ...outcome,
        action_id: closureActionId,
        decision_id: assistantId(51),
        job_id: assistantId(52),
        review_id: assistantId(53),
        decided_by: assistantId(54),
        replacement_action_id: status === "edited" ? outcome.action_id : null,
        status: status === "executed" ? "approved" : status,
      };
      const executionId = status === "executed" ? assistantId(55) : null;
      const rootOutcome = executionId
        ? {
            ...rootDecision,
            status: "executed",
            execution_id: executionId,
            receipt: {
              company_id: companyId,
              run_id: runId,
              action_id: closureActionId,
              decision_id: rootDecision.decision_id,
              execution_id: executionId,
              obligation_id: obligationId,
              obligation_revision: 2,
              evidence_document_id: closureEvidence.document_id,
              evidence_document_version_id: closureEvidence.document_version_id,
              completed_by: rootDecision.decided_by,
              executed_at: executedAt,
            },
          }
        : rootDecision;
      const saver = new JournalCheckpointSaver(
        runId,
        f.bind(),
        closureApprovalGraphData,
      );
      const graph = compileClosureApprovalGraph(saver, {
        kind: "decision",
        signal: input.signal,
        job: {
          company_id: companyId,
          run_id: runId,
          decision_id: rootOutcome.decision_id,
          job_id: rootOutcome.job_id,
        },
        verify: async () => {},
        resolve: async () => rootDecision,
        execute: async () => {
          if (status === "executed") return rootOutcome;
          throw new Error("Unexpected root action execution");
        },
      });
      await saver.resume(
        graph,
        projection.pause.checkpointId,
        projection.pause.interruptId,
        rootOutcome.decision_id,
        input.signal,
      );
      f.invocation.state.terminal = "succeeded";
      const appends = f.state.appends.length;
      const replacementOutputs =
        status === "edited" ? [{ rootActionId: closureActionId, outcome }] : [];
      await expect(recover()).resolves.toMatchObject({
        revision: f.rows.length,
        runStatus: "succeeded",
        projection: {
          kind: "closure",
          complete: true,
          decisionId: rootOutcome.decision_id,
          outcome: rootOutcome,
        },
        replacementOutputs,
      });
      f.state.historyReceipts = [
        {
          ...root,
          status,
          review_id: rootDecision.review_id,
          reviewed_at: decidedAt,
          decided_at: decidedAt,
          decision_id: rootDecision.decision_id,
          decided_by: rootDecision.decided_by,
          decision:
            status === "executed"
              ? "approve"
              : status === "edited"
                ? "edit"
                : "reject",
          replacement_action_id: rootDecision.replacement_action_id,
          job_id: rootDecision.job_id,
          job_status: "succeeded",
          execution_id: executionId,
          executed_at: executionId ? executedAt : null,
          executed_obligation_revision: executionId ? 2 : null,
        },
      ];
      if (status === "edited") {
        f.state.historyReceipts.push({
          ...root,
          action_id: outcome.action_id,
          status: outcome.status,
          evidence_document_id: assistantId(46),
          evidence_document_version_id: assistantId(47),
          proposed_at: decidedAt,
          expires_at: new Date(proposedMs + 86_401_000).toISOString(),
          review_id: outcome.review_id,
          reviewed_at: decidedAt,
          decided_at: decidedAt,
          decision_id: outcome.decision_id,
          decided_by: outcome.decided_by,
          decision: "reject",
          job_id: outcome.job_id,
          job_status: "succeeded",
        });
      }

      const readHistory = f.history(closureRequestId);
      const released = await readHistory();
      const { history } = released;
      if (history?.kind !== "closure") {
        throw new Error("Expected closure history");
      }
      expect(history.actions).toMatchObject(
        f.state.historyReceipts.map((receipt) => ({
          actionId: receipt.action_id,
          status: receipt.status,
          evidence: {
            document_id: receipt.evidence_document_id,
            document_version_id: receipt.evidence_document_version_id,
          },
          replacementActionId: receipt.replacement_action_id,
          decision: {
            decisionId: receipt.decision_id,
            decidedBy: receipt.decided_by,
            decidedAt,
          },
          execution: receipt.execution_id
            ? { executionId, executedAt, obligationRevision: 2 }
            : null,
        })),
      );
      const json = JSON.stringify(released);
      expect(json).not.toContain(rootDecision.job_id);
      expect(json).not.toContain(rootDecision.review_id);
      expect(json).not.toContain(closureRequestId);
      if (status === "edited") {
        const changeReceipt = vi.fn(() => {
          const replacement = f.state.historyReceipts[1];
          replacement.evidence_document_version_id = assistantId(48);
        });
        const replacement = f.state.historyReceipts[1];
        const originalVersion = replacement.evidence_document_version_id;
        f.state.beforeHistoryConfirm = () => {
          f.state.duringHistoryRecovery = changeReceipt;
        };
        await expect(readHistory()).rejects.toMatchObject({
          code: "unavailable",
        });
        expect(changeReceipt).toHaveBeenCalledOnce();
        f.state.beforeHistoryConfirm = undefined;
        replacement.evidence_document_version_id = originalVersion;

        f.state.duringHistoryRelease = changeReceipt;
        await expect(readHistory()).rejects.toMatchObject({
          code: "unavailable",
        });
        expect(changeReceipt).toHaveBeenCalledTimes(2);
        expect(f.state.historyCalls.at(-1)).toBe(
          "verify_agent_history_release",
        );
      }

      if (status === "rejected") {
        f.rows.push(row(await f.prepare(f.rows.length + 1, payload, "output")));
        await expect(recover()).rejects.toThrow("AGENT_HISTORY_INVALID");
        f.rows.pop();
      }

      const records = await f.bind().read();
      const substituted = records.records[0].replace(
        membershipUpdatedAt,
        "2026-12-01T00:00:00.000010Z",
      );
      f.rows[0] = row(await f.prepare(1, substituted));
      await expect(recover()).rejects.toThrow("AGENT_HISTORY_INVALID");
      expect(f.invocation.state.calls).toHaveLength(calls);
      expect(f.state.proposeRequests).toHaveLength(proposals);
      expect(f.state.appends).toHaveLength(appends);
    },
  );

  it("rejects a substituted request or run", async () => {
    const f = await closureFixture();
    const changedSelection: AgentWireRequest = {
      ...f.request,
      command: {
        task: "compliance_close",
        obligationId,
        obligationRevision: 2,
        evidence: closureEvidence,
      },
    };
    const changedRun = {
      ...f.request,
      binding: { ...f.request.binding, runId: otherId },
    };
    await expect(f.invoke(changedSelection)).rejects.toThrow(
      "WORKER_CLOSURE_DENIED",
    );
    await expect(f.invoke(changedRun)).rejects.toThrow("WORKER_CLOSURE_DENIED");
    expect(f.rows).toHaveLength(0);
    expect(f.state.proposeRequests).toHaveLength(0);
    f.state.loseProposalReply = true;
    await expect(f.invoke()).rejects.toThrow("WORKER_CLOSURE_UNAVAILABLE");
    const prefix = [...f.rows];
    expect(prefix.length).toBeGreaterThan(0);
    const { obligationReads, eventReads } = f.state;

    // The live revision 2 matches the registration. The journal binds revision 1.
    f.state.obligationRevision = 2;
    await expect(
      f.invoke(changedSelection, {
        ...f.registration,
        request: changedSelection,
      }),
    ).rejects.toThrow("WORKER_CLOSURE_UNAVAILABLE");
    expect(f.state.obligationReads).toBeGreaterThan(obligationReads);
    expect(f.state.eventReads).toBeGreaterThan(eventReads);
    expect(f.state.proposeRequests).toEqual([closureRequestId]);
    expect(f.rows).toEqual(prefix);

    f.state.obligationRevision = 1;
    const changedRequestId = {
      ...f.request,
      binding: { ...f.request.binding, requestId: otherId },
    };
    await expect(
      f.invoke(changedRequestId, {
        ...f.registration,
        request: changedRequestId,
      }),
    ).rejects.toThrow("WORKER_CLOSURE_UNAVAILABLE");
    expect(f.state.proposeRequests).toEqual([closureRequestId]);
    await expect(f.invoke()).resolves.toMatchObject({ kind: "paused" });
  });

  it("denies ownership of the original run to another live session", async () => {
    const f = await closureFixture();
    const secondSession = { ...claims, session_id: otherId };
    const accessToken = token({ ...secondSession, exp: 4_000_000_000 });
    f.state.liveAccessTokens.add(accessToken);

    await expect(
      f.invoke(f.request, {
        ...f.registration,
        originalSessionId: otherId,
        accessToken,
      }),
    ).rejects.toThrow("WORKER_CLOSURE_UNAVAILABLE");
    expect(f.invocation.state.calls).toMatchObject([
      {
        operation: "acquire",
        args: {
          p_company_id: companyId,
          p_run_id: runId,
          p_verified_claims: secondSession,
        },
      },
    ]);
    expect(f.rows).toHaveLength(0);
    expect(f.state.eventReads).toBe(0);
    expect(f.state.proposeRequests).toHaveLength(0);
  });

  it("denies recovery after authority or evidence loss", async () => {
    const f = await closureFixture();
    f.state.evidenceAvailable = false;
    await expect(f.invoke()).rejects.toThrow("WORKER_CLOSURE_UNAVAILABLE");
    expect(f.rows).toHaveLength(0);
    expect(f.state.proposeRequests).toHaveLength(0);
    f.state.evidenceAvailable = true;
    await expect(f.invoke()).resolves.toMatchObject({ kind: "paused" });
    f.invocation.state.revoked = true;
    await expect(f.invoke()).rejects.toThrow("WORKER_CLOSURE_UNAVAILABLE");
    f.invocation.state.revoked = false;
    f.state.evidenceAvailable = false;
    await expect(f.invoke()).rejects.toThrow("WORKER_CLOSURE_UNAVAILABLE");
    expect(f.state.proposeRequests).toHaveLength(2);
  });

  it("withholds the pause after a failed interrupt append", async () => {
    const f = await closureFixture();
    const putWrites = JournalCheckpointSaver.prototype.putWrites;
    const saver = vi
      .spyOn(JournalCheckpointSaver.prototype, "putWrites")
      .mockImplementation(function (this: JournalCheckpointSaver, ...args) {
        const [, writes] = args;
        if (writes.some(([channel]) => channel === "__interrupt__")) {
          f.state.appendModes.push("refuse");
        }
        return putWrites.apply(this, args);
      });

    await expect(f.invoke()).rejects.toThrow("WORKER_CLOSURE_UNAVAILABLE");
    saver.mockRestore();

    const submitted = f.state.proposal;
    expect(submitted).toBeDefined();
    const requests = [closureRequestId, closureRequestId];
    expect(f.state.proposeRequests).toEqual(requests);
    expect(f.state.appends).toHaveLength(f.rows.length + 1);
    const { records } = await f.bind().read();
    expect(JSON.parse(records.at(-1)!)).toMatchObject({
      checkpoint: {
        channel_values: { proposal: { action_id: closureActionId } },
      },
    });
    expect(records.join("\n")).not.toContain('"__interrupt__"');

    await expect(f.invoke()).resolves.toMatchObject({
      kind: "paused",
      actionId: closureActionId,
      proposedAt: submitted?.proposed_at,
      expiresAt: submitted?.expires_at,
    });
    expect(f.state.proposal).toBe(submitted);
    expect(f.state.proposeRequests).toEqual(requests);
    expect((await f.bind().read()).records.at(-1)).toContain('"__interrupt__"');
  });

  it("requires a confirmed release after a durable pause", async () => {
    const f = await closureFixture();
    f.invocation.state.respond = (operation, response, _receipt, send) => {
      if (operation === "release") response.destroy();
      else send();
    };
    await expect(f.invoke()).rejects.toThrow("WORKER_CLOSURE_UNAVAILABLE");
    const prefix = [...f.rows];
    expect((await f.bind().read()).records.at(-1)).toContain('"__interrupt__"');
    f.invocation.state.respond = (_operation, _response, _receipt, send) =>
      send();
    await expect(f.invoke()).resolves.toMatchObject({ kind: "paused" });
    expect(f.rows).toEqual(prefix);
    expect(f.state.proposeRequests).toHaveLength(2);
  });

  it("withholds a pause if the caller cancels during release", async () => {
    const f = await closureFixture();
    const cancellation = new AbortController();
    f.invocation.state.respond = (operation, _response, _receipt, send) => {
      if (operation === "release") cancellation.abort();
      send();
    };
    await expect(
      f.invoke(f.request, f.registration, cancellation.signal),
    ).rejects.toThrow("WORKER_CLOSURE_CANCELLED");
    expect(f.rows.length).toBeGreaterThan(0);
    await expect(f.invoke()).resolves.toMatchObject({ kind: "paused" });
    expect(f.state.proposeRequests).toHaveLength(2);
  });
});
