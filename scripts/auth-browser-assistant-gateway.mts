import { randomBytes, randomUUID } from "node:crypto";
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

function makeKeys() {
  const old = process.env.APP_ENCRYPTION_KEY;
  const master = randomBytes(32);
  try {
    process.env.APP_ENCRYPTION_KEY = master.toString("base64");
    return loadMasterKey();
  } finally {
    master.fill(0);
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
  const companyKeys = makeKeys();
  const key = generateCompanyKey();
  try {
    const response = await request("/rest/v1/company_keys", serviceKey, {
      company_id: companyId,
      wrapped_key: companyKeys.wrapCompanyKey(companyId, key),
    });
    await response.body?.cancel();
    requireCheck(
      response.status === 201,
      "Could not seed the assistant gateway key.",
    );
  } finally {
    key.fill(0);
  }

  const supabase = createAgentRouteSupabase(env);
  requireCheck(supabase, "Could not configure assistant registration.");
  const options = {
    env,
    companyKeys,
    readWrappedCompanyKey: supabase.readWrappedCompanyKey,
  };
  const journal = createAgentJournal(options);
  const assistant = createWorkerAssistant({
    ...options,
    async interpretFinancingOffline() {
      throw new Error("Unexpected assistant gateway financing request.");
    },
  });
  requireCheck(
    journal && assistant,
    "Could not configure the disposable assistant.",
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

  async function register(): Promise<AgentWireRequest> {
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
      command: {
        task: "vault_read",
        question: "What documents discuss the fictional Starlight renewal?",
        output: "answer",
      },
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

  const probe = await register();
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

  const accepted = await register();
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
  const events = [];
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(frame);
      controller.close();
    },
  });
  for await (const event of readAgentStream(stream, accepted, deadline)) {
    events.push(event);
  }
  requireCheck(
    events[0]?.type === "progress" && events[0].step === "accepted",
    "The production assistant stopped before its first accepted progress.",
  );
  const last = events.at(-1);
  requireCheck(
    last?.type === "final" &&
      last.result.kind === "incomplete" &&
      last.result.reason === "missing_evidence",
    "The production assistant did not return a bound missing-evidence result.",
  );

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
    "The fictional assistant did not commit its journal and release ownership.",
  );
}
