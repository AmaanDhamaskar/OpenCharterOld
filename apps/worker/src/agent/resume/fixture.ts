import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import {
  closureApprovalGraphData,
  compileClosureApprovalGraph,
  JournalCheckpointSaver,
  runWithAgentPrivacy,
} from "@opencharter/agent";
import {
  loadMasterKey,
  openAgentPayload,
  sealAgentPayload,
} from "@opencharter/signing";
import { vi } from "vitest";
import type { z } from "zod";
import type { actionJob, actionResolution } from "../actions/schema.ts";
import { invocationDatabase } from "../invocations/fixture.ts";
import type { TrackJobCleanup } from "../invocations/index.ts";
import type { AgentJournalRow } from "../journal/schema.ts";
import { createWorkerDecisionContinuation } from "./index.ts";

const id = (number: number) =>
  `5ed5c446-6596-4650-a650-${String(number).padStart(12, "0")}`;
const createdAt = "2026-01-01T00:00:00.000001Z";
const companyId = id(1);
const runId = id(2);
const actorId = id(3);
const sessionId = id(4);
const memberId = id(5);
const proposal = {
  company_id: companyId,
  run_id: runId,
  action_id: id(6),
  actor_id: actorId,
  membership_id: memberId,
  membership_updated_at: createdAt,
  requestId: id(7),
  effect: "close_obligation",
  obligation_id: id(8),
  obligation_revision: 3,
  evidence_document_id: id(9),
  evidence_document_version_id: id(10),
  proposed_at: "2026-01-02T00:00:00.000123Z",
  expires_at: "2026-01-03T00:00:00.000123Z",
};
const replacementActionId = id(11);
function token(role: string) {
  return [
    Buffer.from('{"alg":"HS256"}').toString("base64url"),
    Buffer.from(JSON.stringify({ role })).toString("base64url"),
    Buffer.alloc(32, 8).toString("base64url"),
  ].join(".");
}

const serviceKey = token("service_role");
const publicKey = token("anon");

type Resolution = z.output<typeof actionResolution>;
type Claim = z.output<typeof actionJob>;
type Job = { claim: Claim; decision: Resolution; settled: boolean };
type CheckpointRecord =
  | { kind: "writes"; taskId: string }
  | {
      kind: "checkpoint";
      checkpoint: {
        channel_values: Record<string, unknown>;
        channel_versions: Record<string, number>;
      };
    };
type Args = {
  p_company_id: string;
  p_run_id: string;
  p_job_id: string;
  p_lease_token: string;
  p_fence: string;
  p_invocation_id: string;
  p_action_id: string;
  p_decision_id: string;
  p_after_sequence: number;
  p_through_sequence: number | null;
  p_limit: number;
  p_sequence: number;
  p_payload_id: string;
  p_purpose: AgentJournalRow["purpose"];
  p_envelope: AgentJournalRow["envelope"];
  p_outcome: string;
};

function send(response: ServerResponse, value: unknown) {
  response
    .writeHead(200, { "Content-Type": "application/json" })
    .end(JSON.stringify(value));
}

export async function continuationFixture(cleanups: (() => Promise<void>)[]) {
  const db = invocationDatabase(companyId, runId, {
    role: "authenticated",
    sub: actorId,
    session_id: sessionId,
    is_anonymous: false,
  });
  const caller = new AbortController();
  const jobs: Job[] = [];
  const events: AgentJournalRow[] = [];
  const requests: string[] = [];
  const settlements: { jobId: string; outcome: string }[] = [];
  const executions: string[] = [];
  const state = {
    rootRequestId: proposal.requestId,
    awaitingReplacement: false,
    expireAtExecution: false,
    expireOnLineageRead: 0,
    dropExecutionReply: false,
    refuseSettlement: false,
    loseAfterApprovalWrite: false,
    lineageReads: 0,
    lineageDecision: (decision: Resolution): Resolution => decision,
    onLineage: () => {},
  };
  vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"));
  const companyKeys = loadMasterKey();
  const key = Buffer.alloc(32, 2);
  const wrapped = companyKeys.wrapCompanyKey(companyId, key);

  const context = (row: Pick<AgentJournalRow, "payload_id" | "purpose">) => ({
    companyId,
    runId,
    payloadId: row.payload_id,
    purpose: row.purpose,
  });
  function reveal(row: AgentJournalRow) {
    const plaintext = openAgentPayload(key, context(row), row.envelope);
    try {
      if (plaintext.readUInt32BE(0) !== row.sequence) throw new Error();
      return plaintext.subarray(4).toString("utf8");
    } finally {
      plaintext.fill(0);
    }
  }

  function sealCheckpoint(
    row: Omit<AgentJournalRow, "envelope">,
    payload: string,
  ) {
    const plaintext = Buffer.alloc(4 + Buffer.byteLength(payload));
    plaintext.writeUInt32BE(row.sequence);
    plaintext.write(payload, 4);
    try {
      return {
        ...row,
        envelope: sealAgentPayload(key, context(row), plaintext),
      };
    } finally {
      plaintext.fill(0);
    }
  }

  function seedCheckpoint(payload: string) {
    const row = {
      company_id: companyId,
      run_id: runId,
      actor_id: actorId,
      sequence: events.length + 1,
      payload_id: randomUUID(),
      purpose: "checkpoint" as const,
      created_at: createdAt,
    };
    events.push(sealCheckpoint(row, payload));
  }

  function expire(job: Job) {
    job.decision = {
      ...job.decision,
      status: "expired",
      execution_id: null,
      replacement_action_id: null,
    };
  }

  const server = createServer(async (request, response) => {
    const path = request.url ?? "";
    requests.push(path);
    if (
      request.headers.authorization !== `Bearer ${serviceKey}` ||
      request.headers.apikey !== serviceKey ||
      request.headers.prefer !== "tx=commit"
    ) {
      response.writeHead(401).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const args = JSON.parse(Buffer.concat(chunks).toString()) as Args;
    if (db.handle(path, args, response)) return;
    const job = jobs.find(({ claim }) => claim.job_id === args.p_job_id);
    if (
      !job ||
      job.settled ||
      db.state.revoked ||
      args.p_company_id !== companyId ||
      args.p_run_id !== runId ||
      args.p_lease_token !== job.claim.lease_token ||
      Date.parse(job.claim.lease_expires_at) <= db.state.now()
    ) {
      response.writeHead(404).end();
      return;
    }
    const operation = path.replace("/rest/v1/rpc/", "");
    if (operation === "resolve_agent_action_job") {
      send(response, job.decision);
      return;
    }
    if (
      args.p_action_id !== job.decision.action_id ||
      args.p_decision_id !== job.decision.decision_id
    ) {
      response.writeHead(404).end();
      return;
    }
    const isRoot = job.decision.action_id === proposal.action_id;
    const evidence = {
      evidence_document_id: isRoot ? proposal.evidence_document_id : id(12),
      evidence_document_version_id: isRoot
        ? proposal.evidence_document_version_id
        : id(13),
    };
    if (operation === "execute_agent_action_job") {
      if (state.expireAtExecution) expire(job);
      if (
        job.decision.status !== "approved" &&
        job.decision.status !== "executed"
      ) {
        response.writeHead(409).end();
        return;
      }
      if (job.decision.status === "approved") {
        executions.push(job.decision.action_id);
        job.decision = {
          ...job.decision,
          status: "executed",
          execution_id: id(14),
          replacement_action_id: null,
        };
      }
      if (state.dropExecutionReply) {
        response.destroy();
        return;
      }
      send(response, {
        company_id: companyId,
        run_id: runId,
        action_id: job.decision.action_id,
        decision_id: job.decision.decision_id,
        execution_id: job.decision.execution_id,
        obligation_id: proposal.obligation_id,
        obligation_revision: proposal.obligation_revision + 1,
        ...evidence,
        completed_by: job.decision.decided_by,
        executed_at: "2026-01-02T02:00:00Z",
      });
      return;
    }

    const owner = db.state.calls.at(-1);
    if (
      owner?.operation !== "verify" ||
      owner.args.p_fence !== args.p_fence ||
      owner.args.p_invocation_id !== args.p_invocation_id ||
      owner.args.p_job_id !== args.p_job_id
    ) {
      response.writeHead(404).end();
      return;
    }
    const remaining =
      state.awaitingReplacement ||
      jobs.some((sibling) => sibling !== job && !sibling.settled);
    const head = events.length;
    switch (operation) {
      case "read_agent_decision_lineage":
        if (state.expireOnLineageRead === state.lineageReads + 1) expire(job);
        send(response, {
          decision: state.lineageDecision(job.decision),
          actor_id: actorId,
          membership_id: memberId,
          membership_updated_at: "2026-01-01T01:00:00.000001+01:00",
          effect: "close_obligation",
          obligation_id: proposal.obligation_id,
          obligation_revision: proposal.obligation_revision,
          root: {
            action_id: proposal.action_id,
            request_id: state.rootRequestId,
            evidence_document_id: proposal.evidence_document_id,
            evidence_document_version_id: proposal.evidence_document_version_id,
            proposed_at: proposal.proposed_at,
            expires_at: proposal.expires_at,
          },
          ...evidence,
          has_remaining_decision_work: remaining,
        });
        state.lineageReads++;
        state.onLineage();
        return;
      case "resolve_agent_job_journal_key":
        send(response, [
          { company_id: companyId, run_id: runId, wrapped_key: wrapped },
        ]);
        return;
      case "read_agent_job_manifest": {
        const through = args.p_through_sequence ?? head;
        const last = Math.min(through, args.p_after_sequence + args.p_limit);
        send(response, [
          {
            company_id: companyId,
            run_id: runId,
            run_status: "running",
            committed_last_sequence: head,
            through_sequence: through,
            next_after_sequence: last < through ? last : null,
            entries: events
              .slice(args.p_after_sequence, last)
              .map(({ sequence, payload_id, purpose }) => ({
                sequence,
                payload_id,
                purpose,
              })),
          },
        ]);
        return;
      }
      case "read_agent_job_events":
        send(
          response,
          events.slice(
            args.p_after_sequence,
            args.p_after_sequence + args.p_limit,
          ),
        );
        return;
      case "append_agent_job_event": {
        const receipt = {
          company_id: companyId,
          run_id: runId,
          actor_id: actorId,
          sequence: args.p_sequence,
          payload_id: args.p_payload_id,
          purpose: args.p_purpose,
          created_at: createdAt,
        };
        if (receipt.sequence !== head + 1) {
          response.writeHead(409).end();
          return;
        }
        const row = { ...receipt, envelope: args.p_envelope };
        events.push(row);
        if (
          state.loseAfterApprovalWrite &&
          reveal(row).includes('["__resume__",')
        ) {
          state.loseAfterApprovalWrite = false;
          db.state.now = () => Date.parse(job.claim.lease_expires_at) + 1;
          response.destroy();
          return;
        }
        send(response, [receipt]);
        return;
      }
      case "settle_agent_decision_job": {
        const outcome = remaining ? "intermediate" : "succeeded";
        if (
          state.refuseSettlement ||
          args.p_outcome !== outcome ||
          job.decision.status === "approved"
        ) {
          response.writeHead(409).end();
          return;
        }
        settlements.push({ jobId: job.claim.job_id, outcome });
        const result = db.handle(
          outcome === "succeeded"
            ? "/rest/v1/rpc/finish_agent_invocation"
            : "/rest/v1/rpc/release_agent_invocation",
          { ...args, p_status: outcome },
          response,
        );
        if (!result) throw new Error();
        job.settled = true;
        db.state.jobs.delete(job.claim.job_id);
        return;
      }
      default:
        response.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(async () => {
    key.fill(0);
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  const url = `http://127.0.0.1:${address.port}`;
  const options = {
    env: {
      NEXT_PUBLIC_SUPABASE_URL: url,
      SUPABASE_SERVICE_ROLE_KEY: serviceKey,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
      AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: url,
    },
    companyKeys,
  };

  return {
    caller,
    db,
    events,
    executions,
    requests,
    settlements,
    state,
    proposal,
    replacementActionId,
    async pause() {
      const saver = new JournalCheckpointSaver(
        runId,
        {
          async read() {
            return { revision: events.length, records: events.map(reveal) };
          },
          async append(revision, payload) {
            if (revision !== events.length) throw new Error();
            seedCheckpoint(payload);
          },
        },
        closureApprovalGraphData,
      );
      const input = {
        request: {
          companyId,
          runId,
          userId: actorId,
          membershipId: memberId,
          membershipUpdatedAt: createdAt,
          requestId: proposal.requestId,
          displayedObligation: {
            id: proposal.obligation_id,
            revision: proposal.obligation_revision,
          },
          selection: {
            obligationId: proposal.obligation_id,
            evidence: {
              document_id: proposal.evidence_document_id,
              document_version_id: proposal.evidence_document_version_id,
            },
          },
        },
      };
      const graph = compileClosureApprovalGraph(saver, {
        kind: "proposal",
        input,
        signal: caller.signal,
        async verify() {},
        async propose() {
          return proposal;
        },
      });
      return runWithAgentPrivacy(
        graph,
        "invoke",
        input,
        saver.invocationConfig(),
      );
    },
    job(
      status: "approved" | "rejected" | "edited" | "expired",
      replacement = false,
    ) {
      const claim: Claim = {
        company_id: companyId,
        run_id: runId,
        job_id: id(replacement ? 18 : 15),
        decision_id: id(replacement ? 19 : 16),
        kind: "action_resume",
        lease_token: randomUUID(),
        lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
        attempt: 1,
      };
      const common = {
        company_id: companyId,
        run_id: runId,
        job_id: claim.job_id,
        decision_id: claim.decision_id,
        action_id: replacement ? replacementActionId : proposal.action_id,
        review_id: id(replacement ? 20 : 17),
        decided_by: id(21),
        execution_id: null,
      };
      const decision: Resolution =
        status === "edited"
          ? { ...common, status, replacement_action_id: replacementActionId }
          : { ...common, status, replacement_action_id: null };
      const job = { claim, decision, settled: false };
      jobs.push(job);
      db.registerClaim(claim);
      return job;
    },
    reclaim(job: Job) {
      const now = db.state.now() + 1;
      db.state.now = () => now;
      job.claim.lease_token = randomUUID();
      job.claim.lease_expires_at = new Date(now + 60_000).toISOString();
      job.claim.attempt++;
      db.registerClaim(job.claim);
    },
    run(
      claim: unknown,
      signal = caller.signal,
      trackCleanup?: TrackJobCleanup,
    ) {
      const continuation = createWorkerDecisionContinuation(options);
      if (!continuation) throw new Error();
      return continuation(claim, signal, trackCleanup);
    },
    rewriteCheckpoint(
      index: number,
      update: (record: CheckpointRecord) => void,
    ) {
      const row = events[index];
      if (row?.purpose !== "checkpoint") {
        throw new Error("Expected a checkpoint");
      }
      const record = JSON.parse(reveal(row)) as CheckpointRecord;
      update(record);
      events[index] = sealCheckpoint(row, JSON.stringify(record));
    },
    plaintext() {
      return events.map(reveal);
    },
    containsPrivateData(data: string) {
      return [
        serviceKey,
        publicKey,
        sessionId,
        ...jobs.map((job) => job.claim.lease_token),
        ...db.state.calls.flatMap(({ args }) =>
          args.p_invocation_id ? [args.p_fence, args.p_invocation_id] : [],
        ),
      ].some((value) => data.includes(value));
    },
  };
}
