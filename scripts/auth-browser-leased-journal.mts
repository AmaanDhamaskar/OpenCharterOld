import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  closureApprovalGraphData,
  closureApprovalProposalSchema,
  compileClosureApprovalGraph,
  JournalCheckpointSaver,
  runWithAgentPrivacy,
} from "../packages/agent/src/index.ts";
import { createInteractiveCheckpointJournal } from "../apps/worker/src/agent/checkpoints/index.ts";
import type { createAgentInvocationGuard } from "../apps/worker/src/agent/invocations/index.ts";
import { createAgentJournal } from "../apps/worker/src/agent/journal/index.ts";
import { rowSchema } from "../apps/worker/src/agent/journal/schema.ts";
import { createWorkerDecisionContinuation } from "../apps/worker/src/agent/resume/index.ts";
import { createWorkerSweepRunner } from "../apps/worker/src/agent/sweeps/index.ts";
import {
  loadMasterKey,
  openAgentPayload,
} from "../packages/signing/src/index.ts";

type Assert = (condition: unknown, message: string) => asserts condition;
type ProbeOptions = {
  env: NodeJS.ProcessEnv;
  guard: NonNullable<ReturnType<typeof createAgentInvocationGuard>>;
  companyId: string;
  userId: string;
  membershipId: string;
  membershipUpdatedAt: string;
  accessToken: string;
  serviceKey: string;
  deadline: AbortSignal;
  query(sql: string, signal: AbortSignal): Promise<string>;
  request(path: string, bearer: string, body?: object): Promise<Response>;
  requireCheck: Assert;
};

export function createLeasedGatewayProbe(options: ProbeOptions) {
  const {
    env,
    guard,
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    accessToken,
    serviceKey,
    deadline,
    query,
    request,
  } = options;
  const requireCheck: Assert = options.requireCheck;
  const original = process.env.APP_ENCRYPTION_KEY;
  const master = randomBytes(32);
  const companyKeys = (() => {
    try {
      process.env.APP_ENCRYPTION_KEY = master.toString("base64");
      return loadMasterKey();
    } finally {
      master.fill(0);
      if (original === undefined) delete process.env.APP_ENCRYPTION_KEY;
      else process.env.APP_ENCRYPTION_KEY = original;
    }
  })();
  const offline = { ...env, LLM_ENABLED: "0" };
  const journal = createAgentJournal({ env, companyKeys });
  const sweep = createWorkerSweepRunner({
    env: offline,
    journal: { companyKeys },
    compliance: { now: () => new Date(), timeZone: "UTC", leadDays: 30 },
  });
  const decision = createWorkerDecisionContinuation({
    env: offline,
    companyKeys,
  });
  requireCheck(journal && sweep && decision, "Leased workers are unavailable.");

  async function storedKey(): Promise<unknown> {
    const result = await query(
      `select coalesce((select wrapped_key from public.company_keys
        where company_id = '${companyId}'), 'null'::jsonb);`,
      deadline,
    );
    return JSON.parse(result);
  }

  let canonical: unknown;
  async function verifyEvents(runId: string, after: number) {
    const result = await query(
      `select coalesce(jsonb_agg(to_jsonb(event) order by event.sequence), '[]'::jsonb)
       from (
         select e.company_id, e.run_id, r.actor_id, e.sequence, e.payload_id,
           e.purpose, e.created_at, e.envelope
         from opencharter_private.agent_run_events e
         join opencharter_private.agent_runs r
           on r.company_id = e.company_id and r.id = e.run_id
         where e.company_id = '${companyId}' and e.run_id = '${runId}'
           and e.sequence > ${after}
       ) as event;`,
      deadline,
    );
    const rows: unknown[] = JSON.parse(result);
    requireCheck(rows.length > 0, "The worker committed no journal events.");
    const key = companyKeys.unwrapCompanyKey(companyId, canonical);
    try {
      for (const [index, row] of rows.entries()) {
        const parsed = rowSchema.safeParse(row);
        requireCheck(parsed.success, "The committed journal row was invalid.");
        const event = parsed.data;
        const plaintext = openAgentPayload(
          key,
          {
            companyId,
            runId,
            payloadId: event.payload_id,
            purpose: event.purpose,
          },
          event.envelope,
        );
        try {
          requireCheck(
            event.actor_id === userId &&
              event.sequence === after + index + 1 &&
              plaintext.readUInt32BE(0) === event.sequence,
            "The canonical key did not authenticate the expected leased event.",
          );
        } finally {
          plaintext.fill(0);
        }
      }
    } finally {
      key.fill(0);
    }
    requireCheck(
      isDeepStrictEqual(await storedKey(), canonical),
      "The stored company key changed.",
    );
  }

  return {
    async runFreshSweep(claim: unknown, runId: string) {
      requireCheck(
        (await storedKey()) === null,
        "The fresh sweep fixture already has a Vault key.",
      );
      await sweep(claim, deadline).catch(() => {
        requireCheck(false, "The fresh sweep worker could not settle.");
      });
      canonical = await storedKey();
      requireCheck(canonical, "The fresh sweep did not commit a Vault key.");
      await verifyEvents(runId, 0);

      const otherKey = randomBytes(32);
      const candidate = (() => {
        try {
          return companyKeys.wrapCompanyKey(companyId, otherKey);
        } finally {
          otherKey.fill(0);
        }
      })();
      const vault = await request(
        "/rest/v1/rpc/ensure_vault_company_key",
        serviceKey,
        {
          p_company_id: companyId,
          p_actor_id: userId,
          p_workspace_scope: "compliance",
          p_privileged: false,
          p_wrapped_key: candidate,
        },
      );
      requireCheck(
        vault.ok && isDeepStrictEqual(await vault.json(), canonical),
        "Vault did not reuse the sweep company key.",
      );
      const denied = await request(
        `/rest/v1/company_keys?select=company_id,wrapped_key&company_id=eq.${companyId}`,
        serviceKey,
      );
      await denied.body?.cancel();
      requireCheck(denied.status === 403, "Direct key access was granted.");

      const scaled = await query(
        `with fraction as (select '.' || repeat('0', 16383) as digits),
         updated as (
           update public.company_keys
           set wrapped_key = wrapped_key || jsonb_build_object(
             'formatVersion', ((wrapped_key ->> 'formatVersion') || digits)::numeric,
             'masterKeyVersion', ((wrapped_key ->> 'masterKeyVersion') || digits)::numeric
           )
           from fraction
           where company_id = '${companyId}'
           returning wrapped_key
         )
         select scale((wrapped_key ->> 'formatVersion')::numeric) = 16383
           and scale((wrapped_key ->> 'masterKeyVersion')::numeric) = 16383
         from updated;`,
        deadline,
      );
      requireCheck(scaled === "t", "The Vault key lost full decimal scale.");
    },

    async seedPause(runId: string, proposal: unknown) {
      const exact = closureApprovalProposalSchema.parse(proposal);
      const session = {
        runId,
        accessToken,
        run: {
          kind: "interactive",
          companyId,
          userId,
          membershipId,
          membershipUpdatedAt,
          task: "compliance_close",
          workspace: "compliance",
        },
      } as const;
      await guard.interactive(session, deadline, async (owner) => {
        const storage = createInteractiveCheckpointJournal(
          journal,
          session,
          owner.signal,
          owner,
        );
        const saver = new JournalCheckpointSaver(
          runId,
          storage,
          closureApprovalGraphData,
        );
        const input = {
          request: {
            companyId,
            runId,
            userId,
            membershipId,
            membershipUpdatedAt,
            requestId: exact.requestId,
            displayedObligation: {
              id: exact.obligation_id,
              revision: exact.obligation_revision,
            },
            selection: {
              obligationId: exact.obligation_id,
              evidence: {
                document_id: exact.evidence_document_id,
                document_version_id: exact.evidence_document_version_id,
              },
            },
          },
        };
        const graph = compileClosureApprovalGraph(saver, {
          kind: "proposal",
          input,
          signal: owner.signal,
          verify: () => owner.verify(owner.signal),
          async propose() {
            return exact;
          },
        });
        const config = saver.invocationConfig();
        await runWithAgentPrivacy(graph, "invoke", input, config);
      });
      await verifyEvents(runId, 0);
    },

    async runDecision(claim: unknown, runId: string) {
      const current = await query(
        `select count(*) from opencharter_private.agent_run_events
         where company_id = '${companyId}' and run_id = '${runId}';`,
        deadline,
      );
      const before = Number(current);
      const hasPause = Number.isSafeInteger(before) && before > 0;
      requireCheck(hasPause, "The decision has no durable pause.");
      const result = await decision(claim, deadline).catch(() => {
        throw new Error("The leased decision worker failed.");
      });
      await verifyEvents(runId, before);
      return result;
    },
  };
}
