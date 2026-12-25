import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createWorkerAssistant } from "../apps/worker/src/agent/assistant/index.ts";
import { createAgentRouteSupabase } from "../apps/worker/src/agent/http/supabase.ts";
import type { createAgentInvocationGuard } from "../apps/worker/src/agent/invocations/index.ts";
import {
  AgentJournalError,
  createAgentJournal,
  type AgentJournalSession,
} from "../apps/worker/src/agent/journal/index.ts";
import {
  encodeAgentRequest,
  readAgentStream,
  type AgentWireRequest,
} from "../packages/core/src/index.ts";
import {
  generateCompanyKey,
  loadMasterKey,
} from "../packages/signing/src/index.ts";
import { assistantEvidence } from "./auth-browser-assistant-evidence.mts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

type Options = {
  env: NodeJS.ProcessEnv;
  guard: NonNullable<ReturnType<typeof createAgentInvocationGuard>>;
  companyId: string;
  userId: string;
  membershipId: string;
  membershipUpdatedAt: string;
  originalSessionId: string;
  accessToken: string;
  serviceKey: string;
  deadline: AbortSignal;
  query(sql: string, signal: AbortSignal): Promise<string>;
  request(path: string, bearer: string, body?: object): Promise<Response>;
  requireCheck(condition: unknown, message: string): asserts condition;
};

function assistantFixture(
  env: NodeJS.ProcessEnv,
  companyId: string,
  userId: string,
) {
  const old = process.env.APP_ENCRYPTION_KEY;
  const master = randomBytes(32);
  const key = generateCompanyKey();
  try {
    process.env.APP_ENCRYPTION_KEY = master.toString("base64");
    const companyKeys = loadMasterKey();
    const wrapped = companyKeys.wrapCompanyKey(companyId, key);
    // Inject the same synthetic envelope used by the Vault fixture.
    const options = {
      env,
      companyKeys,
      async readWrappedCompanyKey(id: string, signal: AbortSignal) {
        signal.throwIfAborted();
        if (id !== companyId) throw new Error("Fictional key unavailable.");
        return wrapped;
      },
    };
    return {
      wrapped,
      assistant: createWorkerAssistant({
        ...options,
        async interpretFinancingOffline() {
          throw new Error("Unexpected assistant gateway financing request.");
        },
      }),
      journal: createAgentJournal(options),
      evidence: assistantEvidence(companyId, userId, key),
    };
  } finally {
    master.fill(0);
    key.fill(0);
    if (old === undefined) delete process.env.APP_ENCRYPTION_KEY;
    else process.env.APP_ENCRYPTION_KEY = old;
  }
}

export async function verifyAssistantGateway({
  env,
  guard,
  companyId,
  userId,
  membershipId,
  membershipUpdatedAt,
  originalSessionId,
  accessToken,
  serviceKey,
  deadline,
  query,
  request,
  requireCheck,
}: Options) {
  const { assistant, evidence, journal, wrapped } = assistantFixture(
    env,
    companyId,
    userId,
  );
  const supabase = createAgentRouteSupabase(env);
  requireCheck(
    journal && assistant && supabase,
    "Could not configure the disposable assistant.",
  );

  const initialized = await request(
    "/rest/v1/rpc/ensure_vault_company_key",
    serviceKey,
    {
      p_company_id: companyId,
      p_actor_id: userId,
      p_workspace_scope: "record",
      p_privileged: false,
      p_wrapped_key: wrapped,
    },
  );
  requireCheck(initialized.ok, "Could not initialize the fictional vault key.");
  requireCheck(
    isDeepStrictEqual(await initialized.json(), wrapped),
    "The disposable Vault and assistant keys differ.",
  );
  await query(evidence.sql, deadline);

  const denied = await request(
    `/rest/v1/company_keys?select=company_id,wrapped_key&company_id=eq.${companyId}`,
    serviceKey,
  );
  await denied.body?.cancel();
  requireCheck(
    denied.status === 403,
    "The service credential gained direct company key access.",
  );

  const run = {
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    kind: "interactive",
    workspace: "record",
    task: "vault_read",
  } as const;

  async function register(question: string): Promise<AgentWireRequest> {
    const requestId = randomUUID();
    const response = await request(
      "/rest/v1/rpc/create_agent_run",
      accessToken,
      {
        p_company_id: companyId,
        p_actor_id: userId,
        p_membership_id: membershipId,
        p_membership_updated_at: membershipUpdatedAt,
        p_workspace_scope: run.workspace,
        p_task: run.task,
        p_request_id: requestId,
      },
    );
    requireCheck(
      response.ok,
      "Could not register the fictional assistant run.",
    );
    const rows = await response.json();
    requireCheck(
      Array.isArray(rows) &&
        rows.length === 1 &&
        rows[0]?.status === "queued" &&
        typeof rows[0]?.run_id === "string" &&
        uuid.test(rows[0].run_id),
      "The fictional assistant registration receipt is invalid.",
    );
    return {
      version: 1,
      binding: { run, runId: rows[0].run_id, requestId },
      command: { task: "vault_read", question, output: "answer" },
    };
  }

  async function stage<Result>(message: string, work: () => Promise<Result>) {
    let result: { value: Result } | undefined;
    try {
      result = { value: await work() };
    } catch {
      // Gate failures identify only the synthetic operation.
    }
    requireCheck(result, message);
    return result.value;
  }

  const probe = await register("Starlight");
  const probeSession = { run, runId: probe.binding.runId, accessToken };
  await guard.interactive(
    probeSession,
    deadline,
    async (owner) => {
      await owner.verify(owner.signal);
      const initial = await stage(
        "The initial assistant manifest was rejected.",
        () => journal.recover(probeSession, owner.signal),
      );
      requireCheck(
        initial.runStatus === "running" &&
          initial.committedLastSequence === 0 &&
          initial.references.length === 0,
        "The initial assistant manifest does not describe an empty running journal.",
      );
      const staleSession: AgentJournalSession = {
        ...probeSession,
        run: { ...run, membershipId: randomUUID() },
      };
      const stale = journal.recover(staleSession, owner.signal);
      const staleDenied = await stale.then(
        () => false,
        (error: unknown) =>
          error instanceof AgentJournalError && error.code === "denied",
      );
      requireCheck(
        staleDenied,
        "The assistant journal accepted a substituted grant.",
      );
      const plaintext = Buffer.from("Fictional checkpoint transport probe");
      try {
        const prepared = await stage(
          "The first assistant checkpoint could not be prepared.",
          () =>
            journal.prepare(
              probeSession,
              { sequence: 1, purpose: "checkpoint" },
              plaintext,
              owner.signal,
            ),
        );
        await stage(
          "The first assistant checkpoint could not be committed.",
          () => journal.append(probeSession, prepared, owner.signal),
        );
      } finally {
        plaintext.fill(0);
      }
    },
    () => "succeeded",
  );

  const runAssistant = async (question: string) => {
    const accepted = await register(question);
    const bytes = encodeAgentRequest(accepted);
    requireCheck(bytes, "The fictional assistant request is invalid.");
    const recheck = await stage(
      "Could not confirm the fictional assistant registration.",
      () =>
        supabase.confirmRegistration(
          accepted,
          accessToken,
          originalSessionId,
          deadline,
        ),
    );
    const frames: Uint8Array[] = [];
    await stage("The assistant rejected the fictional request.", async () => {
      await assistant({
        bytes,
        registration: { request: accepted, originalSessionId, accessToken },
        mode: "start",
        cancellation: deadline,
        write: (frame) => frames.push(frame),
      });
    });
    const progress: string[] = [];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) controller.enqueue(frame);
        controller.close();
      },
    });
    let result;
    for await (const event of readAgentStream(stream, accepted, deadline)) {
      if (event.type === "progress") progress.push(event.step);
      else result = event.result;
    }
    requireCheck(
      progress.join(",") === "accepted,working,verifying",
      "The production assistant did not report verified progress.",
    );
    requireCheck(result, "The production assistant did not return a result.");

    await stage("The fictional assistant did not settle.", async () => {
      await recheck("succeeded");
    });
    const runId = accepted.binding.runId;
    const durable = await query(
      `select count(*) > 1 and min(sequence) = 1 and max(sequence) = count(*)
           and bool_and(purpose = 'checkpoint') and not exists (
             select 1 from opencharter_private.agent_run_invocations
             where company_id = '${companyId}' and run_id = '${runId}'
           )
         from opencharter_private.agent_run_events
         where company_id = '${companyId}' and run_id = '${runId}';`,
      deadline,
    );
    requireCheck(
      durable === "t",
      "The assistant did not commit its journal and release ownership.",
    );
    return result;
  };

  const answer = await runAssistant("Starlight");
  requireCheck(
    answer.kind === "vault_answer" &&
      answer.vault.original.length === 1 &&
      answer.vault.original[0].documentId === evidence.documentId &&
      answer.vault.original[0].versionId === evidence.versionId &&
      answer.vault.original[0].title === evidence.title &&
      answer.vault.original[0].page === 1 &&
      answer.vault.original[0].quote === evidence.quote,
    "The production assistant did not cite the exact fictional page.",
  );
  const missing = await runAssistant("unrecordedzircon");
  requireCheck(
    missing.kind === "incomplete" && missing.reason === "missing_evidence",
    "The production assistant did not report missing evidence.",
  );
}
