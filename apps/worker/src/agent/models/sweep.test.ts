import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { setImmediate } from "node:timers/promises";
import { loadMasterKey, type WrappedCompanyKey } from "@opencharter/signing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requestModelJson } from "../../../../../packages/agent/src/models/transport/index.ts";
import {
  chooseExplanation,
  describeNote,
  explanationRequest,
} from "../../../../../packages/agent/src/sweeps/graphs/explanation.ts";
import type { RunInvocationOwnership } from "../checkpoints/invoke.ts";
import { invocationDatabase } from "../invocations/fixture.ts";
import { createAgentInvocationGuard } from "../invocations/index.ts";
import { createAgentJobAdapters } from "../jobs/index.ts";
import type { AgentJournalRow } from "../journal/schema.ts";
import { createWorkerSweepExplainer } from "./index.ts";

vi.mock(
  "@opencharter/core/server/agent-network-diagnostics",
  () => import("../../../../../packages/core/src/agent-startup.fixture.ts"),
);

vi.mock("../../../../../packages/agent/src/models/transport/index.ts");
const provider = vi.mocked(requestModelJson);
const providerKey = "synthetic-drafting-credential";
const fallbackKey = "synthetic-default-credential";
const callId = "00000000-0000-8000-8000-000000000001";
const nextCallId = "00000000-0000-8000-8000-000000000002";
const factText = "Synthetic source material. ".repeat(30);

const detectors = {
  record_integrity_sweep: {
    task: "record_integrity",
    workspace: "equity",
    request: explanationRequest(
      callId,
      "corporate_consent_missing",
      "Ask counsel to verify and link the consent record.",
    ),
  },
  compliance_sweep: {
    task: "compliance_deadlines",
    workspace: "compliance",
    request: explanationRequest(
      callId,
      "approaching",
      "Review the deadline with the designated reviewer.",
    ),
  },
};
type SweepKind = keyof typeof detectors;
type BudgetState = "reserved" | "settled" | "retained" | "halted";
type JournalAppend = (row: AgentJournalRow) => "commit" | "lost" | "drop";

function token(claims: object) {
  return [
    Buffer.from('{"alg":"HS256"}').toString("base64url"),
    Buffer.from(JSON.stringify(claims)).toString("base64url"),
    Buffer.alloc(32, 3).toString("base64url"),
  ].join(".");
}

const anon = token({ role: "anon" });
const service = token({ role: "service_role" });
const closeServers: (() => Promise<void>)[] = [];

beforeEach(() => {
  provider.mockReset();
  for (const key of Object.keys(process.env)) {
    if (/^(LANGCHAIN_|LANGGRAPH_|LANGSMITH_|OTEL_)/iu.test(key)) {
      vi.stubEnv(key, undefined);
    }
  }
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  for (const close of closeServers.splice(0)) await close();
});

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

function respond(
  response: ServerResponse,
  value: unknown,
  preference = "tx=commit",
) {
  respondJson(response, JSON.stringify(value), preference);
}

function respondJson(
  response: ServerResponse,
  body: string,
  preference = "tx=commit",
) {
  response
    .writeHead(200, {
      "Content-Type": "application/json",
      "Content-Range": "0-0/1",
      "Preference-Applied": preference,
    })
    .end(body);
}

async function fixture(kind: SweepKind = "record_integrity_sweep") {
  const company = randomUUID();
  const run = randomUUID();
  const actor = randomUUID();
  const membership = randomUUID();
  const schedule = randomUUID();
  const job = randomUUID();
  const factId = randomUUID();
  const claims = {
    sub: actor,
    role: "authenticated",
    is_anonymous: false,
    session_id: randomUUID(),
  };
  const membershipVersion = "2026-12-01T00:00:00.123456";
  const bearer = token({ ...claims, exp: 4_000_000_000 });
  const invocation = invocationDatabase(company, run, claims);
  const eventLog: string[] = [];
  const auth = vi.fn();
  const exchanges: { operation: string; args: Record<string, unknown> }[] = [];
  const factReads: Record<string, unknown>[] = [];
  const durable = new Map<string, { state: BudgetState; owner: unknown }>();
  const journalAppend: JournalAppend = () => "commit";
  const hooks = {
    denied: false,
    commitReserve: true,
    commitSettle: true,
    settlementFailure: false,
    reply: respond,
    factsReply: respond,
    completeFacts: false,
    journalAppend,
  };

  const rows: AgentJournalRow[] = [];
  const journalAppends: AgentJournalRow[] = [];
  let wrappedKey: WrappedCompanyKey | undefined;
  const revision = "a".repeat(64);
  const server = createServer(async (request, response) => {
    if (request.url === "/auth/v1/user") {
      auth();
      if (
        request.headers.authorization !== "Bearer " + bearer ||
        request.headers.apikey !== anon
      ) {
        response.writeHead(401).end();
      } else {
        response
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ id: actor, is_anonymous: false }));
      }
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const args = JSON.parse(raw) as Record<string, unknown>;
    if (
      request.method !== "POST" ||
      request.headers.apikey !== service ||
      request.headers.authorization !== "Bearer " + service ||
      request.headers.prefer !== "tx=commit" ||
      [bearer, anon, service, providerKey, fallbackKey].some((value) =>
        raw.includes(value),
      )
    ) {
      response.writeHead(403).end();
      return;
    }
    if (invocation.handle(request.url, args, response)) return;

    const operation = request.url?.split("/").at(-1);
    const last = invocation.state.calls.at(-1);
    if (
      last?.operation !== "verify" ||
      invocation.state.revoked ||
      args.p_company_id !== company ||
      args.p_run_id !== run ||
      args.p_job_id !== job ||
      args.p_lease_token !== last.args.p_lease_token ||
      args.p_invocation_id !== last.args.p_invocation_id ||
      args.p_fence !== last.args.p_fence ||
      Object.hasOwn(args, "p_verified_claims")
    ) {
      response.writeHead(403).end();
      return;
    }

    if (operation === "read_sweep_facts") {
      factReads.push(args);
      if (
        args.p_offset !== 0 ||
        (args.p_limit !== 1 && !(hooks.completeFacts && args.p_limit === 50)) ||
        (args.p_expected_revision !== null &&
          !(hooks.completeFacts && args.p_expected_revision === revision)) ||
        Object.keys(args).length !== 9
      ) {
        response.writeHead(400).end();
        return;
      }
      const equity = kind === "record_integrity_sweep";
      hooks.factsReply(response, {
        ...binding(activeAttempt),
        revision,
        ledger_revision: equity ? "9007199254740993" : null,
        targets: null,
        offset: 0,
        next_offset: equity ? 1 : null,
        complete: !equity,
        items: equity
          ? [
              {
                row: {
                  company_id: company,
                  id: factId,
                  ledger_revision: "1",
                  position: 1,
                  ocf_id: "fictional-issuer",
                  object_type: "ISSUER",
                  source: "native",
                  payload: {
                    id: "fictional-issuer",
                    object_type: "ISSUER",
                    name: factText,
                  },
                },
                transaction: null,
              },
            ]
          : [
              {
                companyId: company,
                obligationId: factId,
                workspace: "compliance",
                privileged: false,
                sourceType: "manual",
                status: "open",
                revision: 1,
                dueOn: "2026-12-01",
                reviewerRole: "admin",
                ruleReference: "Synthetic rule",
                sourceCitation: factText,
                lastReviewedOn: "2026-12-01",
              },
            ],
      });
      return;
    }
    if (operation === "resolve_agent_job_journal_key") {
      if (
        !wrappedKey ||
        args.p_company_id !== company ||
        args.p_run_id !== run
      ) {
        response.writeHead(403).end();
        return;
      }
      respond(response, [
        { company_id: company, run_id: run, wrapped_key: wrappedKey },
      ]);
      return;
    }
    if (operation === "read_agent_job_manifest") {
      const after = Number(args.p_after_sequence);
      const through = Number(args.p_through_sequence ?? rows.length);
      const end = Math.min(through, after + Number(args.p_limit));
      respond(response, [
        {
          company_id: company,
          run_id: run,
          run_status: "running",
          committed_last_sequence: rows.length,
          through_sequence: through,
          next_after_sequence: end < through ? end : null,
          entries: rows
            .slice(after, end)
            .map(({ sequence, payload_id, purpose }) => ({
              sequence,
              payload_id,
              purpose,
            })),
        },
      ]);
      return;
    }
    if (operation === "read_agent_job_events") {
      const after = Number(args.p_after_sequence);
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(rows.slice(after, after + Number(args.p_limit))));
      return;
    }
    if (operation === "append_agent_job_event") {
      const receipt = {
        company_id: company,
        run_id: run,
        actor_id: actor,
        sequence: args.p_sequence as number,
        payload_id: args.p_payload_id as string,
        created_at: membershipVersion + "Z",
        purpose: args.p_purpose as AgentJournalRow["purpose"],
      };
      const row = {
        ...receipt,
        envelope: args.p_envelope as AgentJournalRow["envelope"],
      };
      journalAppends.push(row);
      const existing = rows[row.sequence - 1];
      if (
        existing
          ? JSON.stringify(existing) !== JSON.stringify(row)
          : row.sequence !== rows.length + 1
      ) {
        response.writeHead(409).end();
        return;
      }
      const mode = hooks.journalAppend(row);
      if (mode === "drop") {
        response.destroy();
        return;
      }
      if (!existing) rows.push(row);
      if (mode === "lost") response.destroy();
      else respond(response, [receipt]);
      return;
    }
    if (
      operation !== "reserve_sweep_model_call" &&
      operation !== "settle_sweep_model_call"
    ) {
      response.writeHead(404).end();
      return;
    }
    exchanges.push({ operation, args });
    eventLog.push(operation);
    if (hooks.denied || typeof args.p_call_id !== "string") {
      response.writeHead(403).end();
      return;
    }

    const id = args.p_call_id;
    const existing = durable.get(id);
    const identity = {
      company_id: company,
      run_id: run,
      call_id: id,
      month_start: "2026-12-01",
    };
    const maximum = { input: 100, output: 20, cost: 351 };
    if (operation === "reserve_sweep_model_call") {
      if (!existing && hooks.commitReserve) {
        durable.set(id, { state: "reserved", owner: args.p_invocation_id });
      }
      hooks.reply(response, [
        {
          ...identity,
          reserved_at: "2026-12-01T00:00:00.000001+00:00",
          reserved_input_tokens: maximum.input,
          reserved_output_tokens: maximum.output,
          reserved_cost_usd_micros: maximum.cost,
          state: existing?.state ?? "reserved",
          created: !existing,
        },
      ]);
      return;
    }
    if (
      !existing ||
      existing.owner !== args.p_invocation_id ||
      hooks.settlementFailure
    ) {
      response.writeHead(503).end();
      return;
    }

    const input = Number(args.p_reported_input_tokens);
    const output = Number(args.p_reported_output_tokens);
    const cost = Number(args.p_reported_cost_usd_micros);
    const reported = args.p_outcome === "reported";
    const overrun =
      input > maximum.input || output > maximum.output || cost > maximum.cost;
    const state =
      args.p_outcome === "invalid" || overrun
        ? "halted"
        : reported
          ? "settled"
          : "retained";
    if (hooks.commitSettle) existing.state = state;
    hooks.reply(response, [
      {
        ...identity,
        settled_at: "2026-12-01T00:00:00.000002+00:00",
        charged_input_tokens: state === "settled" ? input : maximum.input,
        charged_output_tokens: state === "settled" ? output : maximum.output,
        charged_cost_usd_micros: state === "settled" ? cost : maximum.cost,
        state,
      },
    ]);
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  closeServers.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  const endpoint = `http://127.0.0.1:${address.port}`;
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: endpoint,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anon,
    SUPABASE_SERVICE_ROLE_KEY: service,
    AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: endpoint,
    LLM_ENABLED: "1",
    LLM_MAX_INPUT_TOKENS: "100",
    LLM_MAX_OUTPUT_TOKENS: "20",
    LLM_RUN_BUDGET_USD: "0.000351",
    LLM_MONTHLY_BUDGET_USD: "0.0009",
    LLM_PROVIDER: "openai",
    LLM_MODEL: "fixture-default",
    LLM_API_KEY: fallbackKey,
    LLM_MAX_BILLABLE_INPUT_TOKENS: "100",
    LLM_MAX_BILLABLE_OUTPUT_TOKENS: "20",
    LLM_INPUT_USD_PER_MILLION_TOKENS: "1",
    LLM_OUTPUT_USD_PER_MILLION_TOKENS: "1",
    LLM_PROVIDER_DRAFTING: "openai",
    LLM_MODEL_DRAFTING: "fixture-drafting",
    LLM_API_KEY_DRAFTING: providerKey,
    LLM_MAX_BILLABLE_INPUT_TOKENS_DRAFTING: "100",
    LLM_MAX_BILLABLE_OUTPUT_TOKENS_DRAFTING: "20",
    LLM_INPUT_USD_PER_MILLION_TOKENS_DRAFTING: "2.500001",
    LLM_OUTPUT_USD_PER_MILLION_TOKENS_DRAFTING: "5.000001",
  };
  let activeAttempt = 1;
  function lease(attempt = 1) {
    activeAttempt = attempt;
    const token = randomUUID();
    const expiry = Date.now() + 60_000;
    const claim = {
      company_id: company,
      run_id: run,
      job_id: job,
      lease_token: token,
      lease_expires_at: new Date(expiry)
        .toISOString()
        .replace("Z", "123+00:00"),
      kind,
      attempt,
      decision_id: null,
    };
    invocation.registerClaim(claim);
    return claim;
  }
  function binding(attempt = 1) {
    const { task, workspace } = detectors[kind];
    return {
      company_id: company,
      run_id: run,
      job_id: job,
      invocation_id: invocation.state.calls.at(-1)?.args.p_invocation_id,
      actor_id: actor,
      membership_id: membership,
      membership_updated_at: membershipVersion + "+00:00",
      role: "admin",
      workspace_scopes: [],
      workspace,
      task,
      schedule_id: schedule,
      schedule_version: "12",
      job_kind: kind,
      attempt,
    };
  }
  const guard = createAgentInvocationGuard(env)!;
  const request = detectors[kind].request;
  const result = {
    summary: request.summaries[1],
    proposedNextStep: request.proposedNextStep,
  };
  function model(
    usage: unknown = {
      prompt_tokens: 7,
      completion_tokens: 3,
      total_tokens: 10,
    },
  ) {
    return {
      ok: true as const,
      value: {
        object: "chat.completion",
        id: "synthetic-model-reply",
        created: 1,
        model: "fixture",
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content: JSON.stringify(result) },
          },
        ],
        usage,
      },
    };
  }
  const signal = new AbortController().signal;
  return {
    auth,
    args: { company, run, job },
    binding,
    durable,
    env,
    eventLog,
    exchanges,
    factReads,
    guard,
    journalAppends,
    rows,
    newJobAdapters() {
      hooks.completeFacts = true;
      vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"));
      const companyKeys = loadMasterKey();
      const key = Buffer.alloc(32, 2);
      try {
        wrappedKey ??= companyKeys.wrapCompanyKey(company, key);
      } finally {
        key.fill(0);
      }
      return createAgentJobAdapters({
        guard: createAgentInvocationGuard(env)!,
        env,
        journal: { companyKeys },
      });
    },
    hooks,
    invocation: invocation.state,
    lease,
    model,
    request,
    result,
    session: {
      run: {
        companyId: company,
        userId: actor,
        membershipId: membership,
        membershipUpdatedAt: membershipVersion + "Z",
        kind: "interactive",
        workspace: "equity",
        task: "equity_cap_table",
      } as const,
      runId: run,
      accessToken: bearer,
    },
    signal,
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
function explain(
  f: Fixture,
  { attempt = 1, request = f.request, signal = f.signal } = {},
) {
  return f.guard.job(f.lease(attempt), f.signal, async (ownership) => {
    const invoke = await createWorkerSweepExplainer({
      guard: f.guard,
      ownership,
      binding: f.binding(attempt),
      env: f.env,
    });
    expect(invoke).toBeDefined();
    return invoke?.(request, signal);
  });
}

const reserve = "reserve_sweep_model_call";
const settle = "settle_sweep_model_call";

it.each(["record_integrity_sweep", "compliance_sweep"] as const)(
  "uses exact live %s authority through durable settlement",
  async (kind) => {
    const f = await fixture(kind);
    const claim = f.lease();
    provider.mockImplementation(async () => {
      f.eventLog.push("provider");
      return f.model();
    });

    await expect(
      f.guard.job(claim, f.signal, async (ownership) => {
        const input = {
          guard: f.guard,
          ownership,
          binding: f.binding(),
          env: f.env,
        };
        const run = await createWorkerSweepExplainer(input);
        return run?.(f.request, f.signal);
      }),
    ).resolves.toEqual(f.result);

    expect(f.eventLog).toEqual([reserve, reserve, "provider", settle, reserve]);
    const [first, confirmed, settled, final] = f.exchanges;
    expect(first.args).toEqual({
      p_company_id: f.args.company,
      p_run_id: f.args.run,
      p_job_id: f.args.job,
      p_lease_token: claim.lease_token,
      p_invocation_id: f.invocation.calls[1].args.p_invocation_id,
      p_fence: f.invocation.calls[0].args.p_fence,
      p_call_id: callId,
      p_input_tokens: 100,
      p_output_tokens: 20,
      p_cost_usd_micros: 351,
      p_input_token_limit: 100,
      p_output_token_limit: 20,
      p_run_cost_limit_usd_micros: 351,
      p_monthly_ceiling_usd_micros: 900,
    });
    expect(f.factReads).toEqual([
      {
        p_company_id: f.args.company,
        p_run_id: f.args.run,
        p_job_id: f.args.job,
        p_lease_token: claim.lease_token,
        p_invocation_id: first.args.p_invocation_id,
        p_fence: first.args.p_fence,
        p_offset: 0,
        p_limit: 1,
        p_expected_revision: null,
      },
    ]);
    expect(confirmed).toEqual(first);
    expect(final).toEqual(first);
    expect(settled.args).toMatchObject({
      p_invocation_id: first.args.p_invocation_id,
      p_fence: first.args.p_fence,
      p_call_id: callId,
      p_outcome: "reported",
      p_reported_input_tokens: 7,
      p_reported_output_tokens: 3,
      p_reported_cost_usd_micros: 33,
    });
    const [settings, task, body] = provider.mock.calls[0];
    expect(task).toBe("drafting");
    expect(JSON.parse(body)).toMatchObject({ model: f.env.LLM_MODEL_DRAFTING });
    expect(settings).toBeDefined();
    const messages = JSON.stringify(JSON.parse(body).messages);
    expect(messages).toContain(f.request.instruction);
    expect(messages).toContain(f.request.summaries[1]);
    expect(messages).not.toContain(factText);
    const visible = JSON.stringify([body, f.result, [...f.durable.keys()]]);
    for (const credential of [
      service,
      anon,
      providerKey,
      fallbackKey,
      f.session.accessToken,
      claim.lease_token,
      first.args.p_fence,
    ]) {
      expect(visible.includes(String(credential))).toBe(false);
    }
    expect(f.auth).not.toHaveBeenCalled();
  },
);

it("denies interactive, decision and stale leases", async () => {
  const f = await fixture();
  const build = (ownership: Parameters<typeof f.guard.sweepBudget>[0]) =>
    createWorkerSweepExplainer({
      guard: f.guard,
      ownership,
      binding: f.binding(),
      env: f.env,
    });
  const claim = f.lease();
  for (const job of [
    { ...claim, kind: "interactive" },
    { ...claim, kind: "action_resume", decision_id: randomUUID() },
  ]) {
    await f.guard.job(job, f.signal, async (ownership) => {
      await expect(build(ownership)).resolves.toBeUndefined();
    });
  }
  await f.guard.interactive(f.session, f.signal, async (ownership) => {
    await expect(build(ownership)).resolves.toBeUndefined();
  });
  const work = vi.fn(async () => {});
  await expect(f.guard.job(f.session, f.signal, work)).rejects.toThrow(
    "AGENT_INVOCATION_UNAVAILABLE",
  );
  f.lease(2);
  await expect(f.guard.job(claim, f.signal, work)).rejects.toThrow(
    "AGENT_INVOCATION_UNAVAILABLE",
  );
  expect(work).not.toHaveBeenCalled();
  expect(f.factReads).toEqual([]);
  expect(f.exchanges).toEqual([]);
  expect(provider).not.toHaveBeenCalled();
});

it("binds a single exact fact grant to the live invocation", async () => {
  const f = await fixture();
  const otherGuard = createAgentInvocationGuard(f.env)!;
  const claim = f.lease();
  const retired = await f.guard.job(claim, f.signal, async (ownership) => {
    const binding = f.binding();
    return { ownership, binding };
  });
  await f.guard.job(claim, f.signal, async (ownership) => {
    const binding = f.binding();
    const input = { guard: f.guard, ownership, binding, env: f.env };
    const substitutions = [
      { ...binding, company_id: randomUUID() },
      { ...binding, run_id: randomUUID() },
      { ...binding, job_id: randomUUID() },
      { ...binding, attempt: 2 },
      { ...binding, actor_id: randomUUID() },
      { ...binding, membership_id: randomUUID() },
      { ...binding, membership_updated_at: "2026-12-01T00:00:00.123457Z" },
      { ...binding, schedule_version: "13" },
      { ...binding, schedule_id: randomUUID() },
      { ...binding, role: "finance" },
      { ...binding, workspace_scopes: ["equity"] },
      { ...binding, workspace: "compliance" },
      { ...binding, task: "compliance_deadlines" },
      {
        ...binding,
        job_kind: "compliance_sweep",
        task: "compliance_deadlines",
        workspace: "compliance",
      },
      { ...binding, accessToken: f.session.accessToken },
      retired.binding,
    ];
    async function rejectSubstitutions() {
      for (const binding of substitutions) {
        await expect(
          createWorkerSweepExplainer({ ...input, binding }),
        ).resolves.toBeUndefined();
      }
    }

    await rejectSubstitutions();
    expect(f.factReads).toHaveLength(6);
    await expect(
      createWorkerSweepExplainer({ ...input, ...retired }),
    ).resolves.toBeUndefined();
    await expect(
      createWorkerSweepExplainer({ ...input, guard: otherGuard }),
    ).resolves.toBeUndefined();
    const run = await createWorkerSweepExplainer({
      ...input,
      binding: {
        ...binding,
        membership_updated_at: "2026-11-30T19:00:00.123456-05:00",
      },
    });
    expect(run).toBeDefined();
    await rejectSubstitutions();
    expect(f.factReads).toHaveLength(7);
    await expect(
      run?.(detectors.compliance_sweep.request, f.signal),
    ).resolves.toBeUndefined();
    await expect(
      run?.({ ...f.request, callId: claim.lease_token }, f.signal),
    ).resolves.toBeUndefined();
  });
  expect(f.exchanges).toEqual([]);
  expect(provider).not.toHaveBeenCalled();
});

it.each(["foreign grant", "malformed page", "rollback", "oversized"] as const)(
  "refuses a %s enrollment response before any accounting",
  async (failure) => {
    const f = await fixture();
    f.hooks.factsReply = (response, value) => {
      const page = value as ReturnType<typeof f.binding>;
      switch (failure) {
        case "foreign grant":
          return respond(response, { ...page, invocation_id: randomUUID() });
        case "malformed page":
          return respond(response, { ...page, items: [{}, {}] });
        case "rollback":
          return respond(response, page, "tx=rollback");
        case "oversized":
          return response
            .writeHead(200, {
              "Content-Type": "application/json",
              "Content-Length": 13 * 1024 * 1024,
            })
            .end();
      }
    };

    await f.guard.job(f.lease(), f.signal, async (ownership) => {
      await expect(
        createWorkerSweepExplainer({
          guard: f.guard,
          ownership,
          binding: f.binding(),
          env: f.env,
        }),
      ).resolves.toBeUndefined();
      await ownership.verify(ownership.signal);
    });
    expect(f.factReads).toHaveLength(1);
    expect(f.exchanges).toEqual([]);
    expect(provider).not.toHaveBeenCalled();
  },
);

it("rejects an enrollment when authority is lost during its read", async () => {
  const f = await fixture();
  f.hooks.factsReply = (response, value) => {
    f.invocation.revoked = true;
    respond(response, value);
  };
  await expect(
    f.guard.job(f.lease(), f.signal, async (ownership) => {
      await expect(
        createWorkerSweepExplainer({
          guard: f.guard,
          ownership,
          binding: f.binding(),
          env: f.env,
        }),
      ).resolves.toBeUndefined();
      expect(ownership.signal.aborted).toBe(true);
    }),
  ).rejects.toThrow("AGENT_INVOCATION_UNAVAILABLE");
  expect(f.factReads).toHaveLength(1);
  expect(f.exchanges).toEqual([]);
  expect(provider).not.toHaveBeenCalled();
});

it("declines a sweep explanation before reservation when diagnostics are enabled", async () => {
  const f = await fixture();
  provider.mockResolvedValue(f.model());
  await f.guard.job(f.lease(), f.signal, async (ownership) => {
    const invoke = await createWorkerSweepExplainer({
      guard: f.guard,
      ownership,
      binding: f.binding(),
      env: f.env,
    });
    expect(invoke).toBeDefined();
    vi.stubEnv("SSLKEYLOGFILE", "fixture.keys");
    await expect(invoke?.(f.request, f.signal)).resolves.toBeUndefined();
    expect(f.exchanges).toEqual([]);
    expect(f.durable.size).toBe(0);
    expect(provider).not.toHaveBeenCalled();

    vi.stubEnv("SSLKEYLOGFILE", undefined);
    await expect(invoke?.(f.request, f.signal)).resolves.toEqual(f.result);
    expect(provider).toHaveBeenCalledOnce();
  });
});

it("declines a denied budget and a rollback reply", async () => {
  const f = await fixture();
  f.hooks.denied = true;
  await expect(explain(f)).resolves.toBeUndefined();
  expect(f.eventLog).toEqual([reserve]);

  f.hooks.denied = false;
  f.hooks.commitReserve = false;
  f.hooks.reply = (response, value) => respond(response, value, "tx=rollback");
  await expect(explain(f)).resolves.toBeUndefined();
  expect(f.eventLog).toEqual([reserve, reserve]);
  expect(f.durable.size).toBe(0);
  expect(provider).not.toHaveBeenCalled();
});

it("requires an independently durable reservation and settlement", async () => {
  const reserveRollback = await fixture();
  reserveRollback.hooks.commitReserve = false;
  await expect(explain(reserveRollback)).resolves.toBeUndefined();
  expect(reserveRollback.eventLog).toEqual([reserve, reserve, settle, settle]);
  expect(reserveRollback.durable.size).toBe(0);
  expect(provider).not.toHaveBeenCalled();

  const settleRollback = await fixture();
  settleRollback.hooks.commitSettle = false;
  provider.mockResolvedValue(settleRollback.model());
  await expect(explain(settleRollback)).resolves.toBeUndefined();
  expect(settleRollback.durable.get(callId)?.state).toBe("reserved");
  expect(settleRollback.eventLog).toEqual([reserve, reserve, settle, reserve]);
  expect(provider).toHaveBeenCalledOnce();
});

it("rejects a fractional charge in the reservation confirmation", async () => {
  const f = await fixture();
  provider.mockResolvedValue(f.model());
  f.hooks.reply = (response, value) => {
    if (f.eventLog.length === 2 && f.eventLog.at(-1) === reserve) {
      const body = JSON.stringify(value).replace(
        '"reserved_cost_usd_micros":351',
        '"reserved_cost_usd_micros":351.00000000000000001',
      );
      respondJson(response, body);
    } else {
      respond(response, value);
    }
  };

  await expect(explain(f)).resolves.toBeUndefined();
  expect(f.eventLog).toEqual([reserve, reserve, settle]);
  expect(f.exchanges.at(-1)?.args.p_outcome).toBe("uncertain");
  expect(f.durable.get(callId)?.state).toBe("retained");
  expect(provider).not.toHaveBeenCalled();
});

it("withholds output after fractional settlement replies", async () => {
  const f = await fixture();
  provider.mockResolvedValue(f.model());
  f.hooks.reply = (response, value) => {
    if (f.eventLog.at(-1) === settle) {
      const body = JSON.stringify(value).replace(
        '"charged_cost_usd_micros":33',
        '"charged_cost_usd_micros":33.00000000000000001',
      );
      respondJson(response, body);
    } else {
      respond(response, value);
    }
  };

  await expect(explain(f)).resolves.toBeUndefined();
  expect(f.eventLog).toEqual([reserve, reserve, settle, settle]);
  expect(f.exchanges[2]).toEqual(f.exchanges[3]);
  expect(f.durable.get(callId)?.state).toBe("settled");
  expect(provider).toHaveBeenCalledOnce();
});

it("dispatches at most once across concurrent calls and restart", async () => {
  const f = await fixture();
  provider.mockResolvedValue(f.model());
  const settled = await f.guard.job(f.lease(), f.signal, async (ownership) => {
    const run = await createWorkerSweepExplainer({
      guard: f.guard,
      ownership,
      binding: f.binding(),
      env: f.env,
    });
    expect(run).toBeDefined();
    return Promise.all([run!(f.request, f.signal), run!(f.request, f.signal)]);
  });
  expect(settled.filter(Boolean)).toEqual([f.result]);

  const restarted = createAgentInvocationGuard(f.env)!;
  await restarted.job(f.lease(2), f.signal, async (ownership) => {
    const run = await createWorkerSweepExplainer({
      guard: restarted,
      ownership,
      binding: f.binding(2),
      env: f.env,
    });
    await expect(run?.(f.request, f.signal)).resolves.toBeUndefined();
  });
  expect(f.durable.size).toBe(1);
  expect(f.durable.get(callId)?.state).toBe("settled");
  expect(provider).toHaveBeenCalledOnce();
});

it("withholds dispatch when the first reservation reply is lost", async () => {
  const f = await fixture();
  f.hooks.reply = (response) => response.destroy();
  await expect(explain(f)).resolves.toBeUndefined();
  expect(f.durable.get(callId)?.state).toBe("reserved");
  f.hooks.reply = respond;
  await expect(explain(f, { attempt: 2 })).resolves.toBeUndefined();
  expect(f.eventLog).toEqual([reserve, reserve]);
  expect(provider).not.toHaveBeenCalled();
});

it.each(["reservation", "provider", "settlement"] as const)(
  "withholds output after loss of authority during %s",
  async (stage) => {
    const f = await fixture();
    const revoke = () => {
      f.invocation.revoked = true;
    };
    f.hooks.reply = (response, value) => {
      const afterReserve = stage === "reservation" && f.eventLog.length === 2;
      const afterSettlement =
        stage === "settlement" && f.eventLog.at(-1) === settle;
      if (afterReserve || afterSettlement) revoke();
      respond(response, value);
    };
    provider.mockImplementation(async () => {
      if (stage === "provider") revoke();
      return f.model();
    });
    const callback = vi.fn();
    await expect(
      f.guard.job(f.lease(), f.signal, async (ownership) => {
        const run = await createWorkerSweepExplainer({
          guard: f.guard,
          ownership,
          binding: f.binding(),
          env: f.env,
        });
        callback(await run?.(f.request, f.signal));
      }),
    ).rejects.toThrow("AGENT_INVOCATION_UNAVAILABLE");
    expect(callback).toHaveBeenCalledWith(undefined);
    expect(f.durable.get(callId)?.state).toBe(
      stage === "settlement" ? "settled" : "reserved",
    );
    expect(provider).toHaveBeenCalledTimes(stage === "reservation" ? 0 : 1);
  },
);

it.each(["cancelled", "timed out"] as const)(
  "keeps a live T78 owner when reservation confirmation is %s",
  async (interruption) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const f = await fixture();
    const optional = new AbortController();
    const rechecking = deferred();
    const checked = deferred();
    let confirming = false;
    f.hooks.reply = (response, value) => {
      if (f.eventLog.length === 2 && f.eventLog.at(-1) === reserve) {
        confirming = true;
        if (interruption === "cancelled") optional.abort();
        else vi.advanceTimersByTime(10_000);
        return;
      }
      respond(response, value);
    };

    f.invocation.respond = (operation, _response, _receipt, send) => {
      if (operation === "verify" && confirming) {
        confirming = false;
        rechecking.resolve();
        void checked.promise.then(send);
      } else {
        send();
      }
    };

    await expect(
      f.guard.job(
        f.lease(),
        f.signal,
        async (ownership) => {
          const run = await createWorkerSweepExplainer({
            guard: f.guard,
            ownership,
            binding: f.binding(),
            env: f.env,
          });
          expect(run).toBeDefined();
          const pending = run!(f.request, optional.signal);
          try {
            await Promise.race([rechecking.promise, pending]);
            expect(confirming).toBe(false);
            expect(f.eventLog).toEqual([reserve, reserve]);
            expect(ownership.signal.aborted).toBe(false);
          } finally {
            checked.resolve();
          }
          const value = await pending;
          await ownership.verify(ownership.signal);
          return describeNote(
            chooseExplanation("corporate_consent_missing", f.request, value),
          );
        },
        () => "succeeded",
      ),
    ).resolves.toEqual({
      summary: f.request.summaries[0],
      proposedNextStep: f.request.proposedNextStep,
      source: "fallback",
    });
    expect(f.invocation.terminal).toBe("succeeded");
    expect(f.eventLog).toEqual([reserve, reserve, settle]);
    expect(f.durable.get(callId)?.state).toBe("retained");
    expect(provider).not.toHaveBeenCalled();
  },
);

it.each(["transport", "cancelled"] as const)(
  "retains the maximum after %s prevents usage confirmation",
  async (kind) => {
    const f = await fixture();
    const call = new AbortController();
    provider.mockImplementation(async () => {
      if (kind === "cancelled") call.abort();
      return kind === "cancelled"
        ? f.model()
        : { ok: false, code: "transport_failed" };
    });

    await expect(explain(f, { signal: call.signal })).resolves.toBeUndefined();
    expect(f.durable.get(callId)?.state).toBe("retained");
    expect(f.exchanges.at(-1)?.args).toMatchObject({
      p_outcome: "uncertain",
      p_reported_input_tokens: null,
      p_reported_output_tokens: null,
      p_reported_cost_usd_micros: null,
    });
  },
);

it.each(["invalid", "overrun"] as const)(
  "halts every model binding of the run after %s usage",
  async (kind) => {
    const f = await fixture();
    const overrun = kind === "overrun";
    provider.mockResolvedValue(
      f.model({
        prompt_tokens: overrun ? 101 : 7,
        completion_tokens: 3,
        total_tokens: overrun ? 104 : 11,
      }),
    );
    f.hooks.settlementFailure = !overrun;
    await expect(explain(f)).resolves.toBeUndefined();
    expect(f.exchanges.at(-1)?.args).toMatchObject({
      p_outcome: overrun ? "reported" : "invalid",
      p_reported_input_tokens: overrun ? 101 : null,
      p_reported_output_tokens: overrun ? 3 : null,
      p_reported_cost_usd_micros: overrun ? 268 : null,
    });
    expect(f.durable.get(callId)?.state).toBe(overrun ? "halted" : "reserved");
    if (!overrun) expect(f.exchanges.at(-1)).toEqual(f.exchanges.at(-2));

    const exchanges = f.exchanges.length;
    await f.guard.job(f.lease(2), f.signal, async (ownership) => {
      const env = {
        ...f.env,
        LLM_PROVIDER_DRAFTING: "anthropic",
        LLM_MODEL_DRAFTING: "fixture-alternate-route",
      };
      const run = await createWorkerSweepExplainer({
        guard: f.guard,
        ownership,
        binding: f.binding(2),
        env,
      });
      await expect(
        run?.({ ...f.request, callId: nextCallId }, f.signal),
      ).resolves.toBeUndefined();
    });
    expect(f.exchanges).toHaveLength(exchanges);
    expect(provider).toHaveBeenCalledOnce();
  },
);

it("repeats an exact settlement after a lost acknowledgement", async () => {
  const f = await fixture();
  provider.mockResolvedValue(f.model());
  let lost = false;
  f.hooks.reply = (response, value) => {
    if (!lost && f.eventLog.at(-1) === settle) {
      lost = true;
      response.destroy();
    } else {
      respond(response, value);
    }
  };
  await expect(explain(f)).resolves.toEqual(f.result);
  expect(f.eventLog).toEqual([reserve, reserve, settle, settle, reserve]);
  expect(f.exchanges[2]).toEqual(f.exchanges[3]);
  expect(provider).toHaveBeenCalledOnce();
});

type BindSweepOperations = Parameters<
  ReturnType<typeof createAgentJobAdapters>["runSweep"]
>[2];

function sweepOperations() {
  const durable = new Map<string, unknown>();
  const file = vi.fn();
  const bind = ({
    binding,
    facts,
  }: Parameters<BindSweepOperations>[0]): Awaited<
    ReturnType<BindSweepOperations>
  > => ({
    async readCurrent(signal) {
      await facts.recheck(signal);
      return {
        companyId: binding.companyId,
        now: "2026-11-30T12:00:00Z",
        timeZone: "UTC",
        leadDays: 2,
        occurrences: facts.snapshot.items,
      };
    },
    async preview() {
      return "new";
    },
    async file(fact, filingId) {
      file(filingId);
      const receipt = {
        company_id: binding.companyId,
        run_id: binding.runId,
        job_id: binding.jobId,
        attempt: binding.attempt,
        filing_id: filingId,
        finding_id: randomUUID(),
        version: 1,
        workspace: fact.workspace,
        fact_key: fact.fact_key,
        fact_version: fact.fact_version,
        severity: "medium",
      };
      durable.set(filingId, receipt);
      return receipt;
    },
    async readReceipt(_fact, filingId) {
      return durable.get(filingId) ?? null;
    },
  });
  return { bind, file };
}

it("reclaims encrypted history and confirms a lost recovery output reply", async () => {
  const f = await fixture("compliance_sweep");
  const operations = sweepOperations();
  provider.mockImplementation(async () => f.model());
  // Stop after durable explanation and before filing. The next attempt reads
  // the checkpoint under a new lease and confirms its own committed receipt.
  const fail = vi.fn(async () => {
    throw new Error("Synthetic filing outage");
  });
  await expect(
    f.newJobAdapters().runSweep(f.lease(), f.signal, (context) => ({
      ...operations.bind(context),
      file: fail,
    })),
  ).rejects.toThrow("SWEEP_GRAPH_UNAVAILABLE");
  expect(fail).toHaveBeenCalledTimes(1);
  expect(f.rows.some((row) => row.purpose === "checkpoint")).toBe(true);
  expect(f.invocation.terminal).toBeUndefined();

  f.hooks.journalAppend = (row) =>
    row.purpose === "output" ? "lost" : "commit";
  const claim = f.lease(2);
  const result = await f
    .newJobAdapters()
    .runSweep(claim, f.signal, operations.bind);
  expect(result.filings).toEqual([
    {
      factKey: expect.any(String),
      filingId: operations.file.mock.calls[0][0],
      explanation: { ...f.result, source: "model" },
    },
  ]);
  expect(f.invocation.terminal).toBe("succeeded");
  expect(operations.file).toHaveBeenCalledTimes(1);
  expect(provider).toHaveBeenCalledTimes(1);
  expect(f.auth).not.toHaveBeenCalled();
  const output = f.rows.filter((row) => row.purpose === "output");
  expect(output).toHaveLength(1);
  expect(f.journalAppends.filter((row) => row.purpose === "output")).toEqual(
    output,
  );
  expect(output[0].sequence).toBe(f.rows.length);
  const persisted = JSON.stringify(f.rows);
  for (const value of [
    f.result.summary,
    factText,
    providerKey,
    claim.lease_token,
  ]) {
    expect(persisted).not.toContain(value);
  }
}, 20_000);

it("never dispatches a second provider attempt after an ambiguous checkpoint write", async () => {
  const f = await fixture("compliance_sweep");
  const operations = sweepOperations();
  provider.mockImplementation(async () => {
    f.hooks.journalAppend = () => "drop";
    return f.model();
  });
  await expect(
    f.newJobAdapters().runSweep(f.lease(), f.signal, operations.bind),
  ).rejects.toThrow();
  expect(f.durable.size).toBe(1);
  expect(f.invocation.terminal).toBeUndefined();
  expect(provider).toHaveBeenCalledTimes(1);

  f.hooks.journalAppend = () => "commit";
  const recovered = await f
    .newJobAdapters()
    .runSweep(f.lease(2), f.signal, operations.bind);
  expect(recovered.filings[0].explanation?.source).toBe("fallback");
  expect(f.invocation.terminal).toBe("succeeded");
  expect(provider).toHaveBeenCalledTimes(1);
  const reservations = f.exchanges.filter(
    ({ operation }) => operation === reserve,
  );
  expect(reservations.length).toBeGreaterThan(3);
  expect(new Set(reservations.map(({ args }) => args.p_call_id)).size).toBe(1);
}, 20_000);

it.each(["attempt", "later expiry", "one microsecond"] as const)(
  "denies a sweep claim with a substituted %s before acquiring",
  async (substitution) => {
    const f = await fixture("compliance_sweep");
    const committed = f.lease();
    const claim = {
      ...committed,
      ...(substitution === "attempt"
        ? { attempt: 2 }
        : {
            lease_expires_at:
              substitution === "later expiry"
                ? new Date(
                    Date.parse(committed.lease_expires_at) + 1_000,
                  ).toISOString()
                : committed.lease_expires_at.replace("123+00:00", "124+00:00"),
          }),
    };
    const bind = vi.fn<BindSweepOperations>();
    await expect(
      f.newJobAdapters().runSweep(claim, f.signal, bind),
    ).rejects.toThrow("AGENT_INVOCATION_UNAVAILABLE");
    expect(f.invocation.claimChecks).toEqual([
      {
        p_company_id: claim.company_id,
        p_run_id: claim.run_id,
        p_job_id: claim.job_id,
        p_lease_token: claim.lease_token,
        p_kind: claim.kind,
        p_decision_id: null,
        p_attempt: claim.attempt,
        p_lease_expires_at: claim.lease_expires_at,
      },
    ]);
    expect(f.invocation.calls).toEqual([]);
    expect(bind).not.toHaveBeenCalled();
  },
);

it.each([
  ["false", false],
  ["a string", "true"],
  ["an array", [true]],
  ["null", null],
] as const)(
  "requires a JSON boolean true claim receipt, rejecting %s",
  async (_description, reply) => {
    const f = await fixture("record_integrity_sweep");
    f.invocation.claimReply = reply;
    const bind = vi.fn<BindSweepOperations>();
    await expect(
      f.newJobAdapters().runSweep(f.lease(), f.signal, bind),
    ).rejects.toThrow("AGENT_INVOCATION_UNAVAILABLE");
    expect(f.invocation.claimChecks).toHaveLength(1);
    expect(f.invocation.calls).toEqual([]);
    expect(bind).not.toHaveBeenCalled();
  },
);

it.each(["caller cancellation", "owner expiry"] as const)(
  "bounds a stalled sweep callback on %s without settling it",
  async (stop) => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "Date", "performance"],
    });
    const f = await fixture("compliance_sweep");
    f.invocation.durationMs = 1_000;
    const claim = f.lease();
    const caller = new AbortController();
    const entered = deferred();
    const stall = deferred();
    let owner: RunInvocationOwnership | undefined;
    const driver = f.newJobAdapters();
    const result = driver.runSweep(claim, caller.signal, async (context) => {
      owner = context.ownership;
      entered.resolve();
      await stall.promise;
      if (stop === "owner expiry") throw new Error("Late callback failure");
      return sweepOperations().bind(context);
    });
    const outcome = result.catch((error: unknown) => error);
    const operations = () =>
      f.invocation.calls.map(({ operation }) => operation);

    try {
      await Promise.race([entered.promise, result]);
      if (stop === "caller cancellation") {
        caller.abort();
      } else {
        vi.advanceTimersByTime(999);
        expect(owner?.signal.aborted).toBe(false);
        vi.advanceTimersByTime(1);
      }
      expect(owner?.signal.aborted).toBe(true);
      await expect(
        Promise.race([outcome, setImmediate()]),
      ).resolves.toMatchObject({ message: "AGENT_INVOCATION_UNAVAILABLE" });
      if (stop === "caller cancellation") {
        const contender = vi.fn<BindSweepOperations>();
        await expect(
          driver.runSweep(claim, f.signal, contender),
        ).rejects.toThrow("AGENT_INVOCATION_UNAVAILABLE");
        expect(contender).not.toHaveBeenCalled();
      }
      expect(operations()).not.toContain("release");
    } finally {
      stall.resolve();
      await setImmediate();
    }
    expect(f.invocation.terminal).toBeUndefined();
    expect(operations()).not.toContain("release");
    expect(provider).not.toHaveBeenCalled();
  },
);

it.each([
  "wrong tenant",
  "forged lease",
  "substituted facts",
  "rolled back facts",
  "caller cancellation",
  "revoked grant",
  "expired lease",
] as const)("withholds graph dispatch after %s", async (failure) => {
  const f = await fixture("compliance_sweep");
  const claim = f.lease();
  const driver = f.newJobAdapters();
  const controller = new AbortController();
  if (failure === "substituted facts") {
    f.hooks.factsReply = (response, value) =>
      respond(response, { ...(value as object), company_id: randomUUID() });
  }
  if (failure === "rolled back facts") {
    f.hooks.factsReply = (response, value) =>
      respond(response, value, "tx=rollback");
  }
  if (failure === "wrong tenant") claim.company_id = randomUUID();
  if (failure === "forged lease") claim.lease_token = randomUUID();
  const bind = vi.fn<BindSweepOperations>((context) => {
    if (failure === "caller cancellation") controller.abort();
    if (failure === "revoked grant") f.invocation.revoked = true;
    if (failure === "expired lease") {
      f.invocation.jobs.set(claim.job_id, {
        token: claim.lease_token,
        expiry: 0,
      });
    }
    return sweepOperations().bind(context);
  });
  const result = driver.runSweep(claim, controller.signal, bind);
  await expect(result).rejects.toThrow("AGENT_INVOCATION_UNAVAILABLE");
  expect(provider).not.toHaveBeenCalled();
  expect(f.exchanges).toEqual([]);
  expect(f.rows).toEqual([]);
  expect(f.invocation.terminal).toBeUndefined();
});
