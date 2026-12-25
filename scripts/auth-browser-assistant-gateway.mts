import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createWorkerAgentOptions } from "../apps/worker/src/agent/http/worker.ts";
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
  readHistoryToken(): Promise<string>;
  serviceKey: string;
  deadline: AbortSignal;
  query(sql: string, signal: AbortSignal): Promise<string>;
  request(path: string, bearer: string, body?: object): Promise<Response>;
  requireCheck(condition: unknown, message: string): asserts condition;
};

function assistantFixture(env: NodeJS.ProcessEnv) {
  const old = process.env.APP_ENCRYPTION_KEY;
  const master = randomBytes(32);
  try {
    process.env.APP_ENCRYPTION_KEY = master.toString("base64");
    const companyKeys = loadMasterKey();
    const { worker } = createWorkerAgentOptions({
      ...env,
      WORKER_AGENT_RUN_ENABLED: "1",
      WORKER_SECRET: randomBytes(32).toString("base64url"),
    });
    return {
      worker,
      companyKeys,
      journal: createAgentJournal({ env, companyKeys }),
    };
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
  readHistoryToken,
  serviceKey,
  deadline,
  query,
  request,
  requireCheck,
}: Options) {
  const { worker, journal, companyKeys } = assistantFixture(env);
  requireCheck(
    journal && worker,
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
  await guard.interactive(probeSession, deadline, async (owner) => {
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
      const pending = journal.prepare(
        probeSession,
        { sequence: 1, purpose: "checkpoint" },
        plaintext,
        owner.signal,
      );
      const readOnlyDenied = await pending.then(
        () => false,
        (error: unknown) =>
          error instanceof AgentJournalError && error.code === "unavailable",
      );
      requireCheck(
        readOnlyDenied,
        "A read-only journal lookup accepted a missing company key.",
      );
    } finally {
      plaintext.fill(0);
    }
  });
  const noKey = await query(
    `select count(*) = 0 from public.company_keys where company_id = '${companyId}';`,
    deadline,
  );
  requireCheck(noKey === "t", "A read-only lookup initialized a company key.");

  const runAssistant = async (question: string) => {
    const accepted = await register(question);
    const bytes = encodeAgentRequest(accepted);
    requireCheck(bytes, "The fictional assistant request is invalid.");
    const recheck = await stage(
      "Could not confirm the fictional assistant registration.",
      () =>
        worker.confirmRegistration(
          accepted,
          accessToken,
          originalSessionId,
          deadline,
        ),
    );
    const frames: Uint8Array[] = [];
    await stage("The assistant rejected the fictional request.", async () => {
      await worker.assistant({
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
    return { result, runId };
  };

  const incomplete = await runAssistant("unrecordedzircon");
  const missing = incomplete.result;
  requireCheck(
    missing.kind === "incomplete" && missing.reason === "missing_evidence",
    "The production assistant did not report missing evidence.",
  );

  // The worker initialized the key. Vault must retain that same envelope.
  const candidate = generateCompanyKey();
  const wrapped = (() => {
    try {
      return companyKeys.wrapCompanyKey(companyId, candidate);
    } finally {
      candidate.fill(0);
    }
  })();
  const selected = await request(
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
  requireCheck(selected.ok, "Vault could not read the company key.");
  const stored: unknown = await selected.json();
  requireCheck(
    !isDeepStrictEqual(stored, wrapped),
    "The first assistant run did not initialize the canonical company key.",
  );
  const key = companyKeys.unwrapCompanyKey(companyId, stored);
  const evidence = (() => {
    try {
      return assistantEvidence(companyId, userId, key);
    } finally {
      key.fill(0);
    }
  })();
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

  const scaledKey = await query(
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
  requireCheck(
    scaledKey === "t",
    "The disposable Vault key did not retain both full-scale decimal versions.",
  );

  const cited = await runAssistant("Starlight");
  const answer = cited.result;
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

  const historyToken = await readHistoryToken();
  for (const { runId } of [incomplete, cited]) {
    const recovered = await journal.recover(
      { run, runId, accessToken: historyToken },
      deadline,
    );
    requireCheck(
      recovered.runStatus === "succeeded" &&
        recovered.committedLastSequence > 1 &&
        recovered.references.length === recovered.committedLastSequence,
      "The later Auth session did not authenticate the terminal journal.",
    );
  }
}
