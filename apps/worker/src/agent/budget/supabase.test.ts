import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import {
  readModelBillingEvidence,
  readModelSettings,
} from "@opencharter/agent";
import { afterEach, expect, it, vi } from "vitest";
import { createSupabaseGuardedModelCall } from "./supabase.ts";

vi.mock(
  "@opencharter/core/server/agent-network-diagnostics",
  () => import("../../../../../packages/core/src/agent-startup.fixture.ts"),
);

const companyId = "00000000-0000-4000-8000-000000000001";
const actorId = "00000000-0000-4000-8000-000000000002";
const membershipId = "00000000-0000-4000-8000-000000000003";
const sessionId = "00000000-0000-4000-8000-000000000004";
const runId = "00000000-0000-4000-8000-000000000005";
const callId = "00000000-0000-4000-8000-000000000006";
const version = "2026-12-01T00:00:00.123456Z";

const claims = {
  sub: actorId,
  role: "authenticated",
  is_anonymous: false,
  session_id: sessionId,
};

function token(payload: object) {
  return [
    Buffer.from('{"alg":"HS256"}').toString("base64url"),
    Buffer.from(JSON.stringify(payload)).toString("base64url"),
    Buffer.alloc(32, 3).toString("base64url"),
  ].join(".");
}

const expires = 4_000_000_000;
const accessToken = token({ ...claims, exp: expires, fixture: "private" });
const publicKey = token({ role: "anon" });
const serviceKey = token({ role: "service_role" });
const session = {
  run: {
    companyId,
    userId: actorId,
    membershipId,
    membershipUpdatedAt: version,
    kind: "interactive",
    workspace: "equity",
    task: "equity_cap_table",
  },
  runId,
  accessToken,
};
const providerCredential = "synthetic-provider-credential";
const prompt = "synthetic private prompt";
const settings = readModelSettings({
  LLM_ENABLED: "1",
  LLM_PROVIDER: "openai",
  LLM_MODEL: "fixture",
  LLM_API_KEY: providerCredential,
  LLM_INPUT_USD_PER_MILLION_TOKENS: "2.500001",
  LLM_OUTPUT_USD_PER_MILLION_TOKENS: "5.000001",
  LLM_MAX_BILLABLE_INPUT_TOKENS: "100",
  LLM_MAX_BILLABLE_OUTPUT_TOKENS: "20",
  LLM_MAX_INPUT_TOKENS: "100",
  LLM_MAX_OUTPUT_TOKENS: "20",
  LLM_RUN_BUDGET_USD: "0.000351",
  LLM_MONTHLY_BUDGET_USD: "0.000351",
});
const evidence = readModelBillingEvidence(settings, "default")!;
const output = { ok: true, value: "synthetic response" } as const;
const denied = { ok: false };
const usage = {
  inputTokens: 80,
  outputTokens: 12,
  totalTokens: 92,
  cachedInputTokens: 25,
  reasoningOutputTokens: 4,
};
const identity = {
  p_company_id: companyId,
  p_actor_id: actorId,
  p_membership_id: membershipId,
  p_membership_updated_at: version,
  p_workspace_scope: "equity",
  p_task: "equity_cap_table",
  p_run_id: runId,
  p_verified_claims: claims,
  p_call_id: callId,
};
const reserve = {
  ...identity,
  p_input_tokens: 100,
  p_output_tokens: 20,
  p_cost_usd_micros: 351,
  p_input_token_limit: 100,
  p_output_token_limit: 20,
  p_run_cost_limit_usd_micros: 351,
  p_monthly_ceiling_usd_micros: 351,
};
const settle = {
  ...identity,
  p_outcome: "reported",
  p_reported_input_tokens: 80,
  p_reported_output_tokens: 12,
  p_reported_cost_usd_micros: 261,
};
const receiptIdentity = {
  company_id: companyId,
  run_id: runId,
  call_id: callId,
  month_start: "2026-12-01",
};

function attempt() {
  return {
    kind: "prepared",
    evidence,
    invoke: vi.fn(async () => ({ kind: "complete", usage, output }) as const),
  } as const;
}

type Exchange = {
  procedure: string;
  args: unknown;
};
type Reply = (
  response: ServerResponse,
  json: string,
  exchange: Exchange,
) => void;

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanups.splice(0)) await close();
});

function send(
  response: ServerResponse,
  json: string,
  headers: Record<string, string> = {},
) {
  response.writeHead(200, {
    "Content-Type": "application/json",
    ...headers,
  });
  response.end(json);
}

async function fixture(timeoutMs?: number) {
  const requests: Exchange[] = [];
  const auth = { reads: 0, reject: false, actor: actorId };
  let callState: "reserved" | "settled" | "retained" | undefined;
  const hooks: {
    reply: Reply;
    grant: () => boolean;
    commit: boolean;
  } = { reply: sendReply, grant: () => true, commit: true };

  function sendReply(response: ServerResponse, json: string) {
    send(response, json, { "Preference-Applied": "tx=commit" });
  }

  const server = createServer(async (request, response) => {
    if (request.url === "/auth/v1/user") {
      auth.reads++;
      if (
        auth.reject ||
        request.method !== "GET" ||
        request.headers.authorization !== `Bearer ${accessToken}` ||
        request.headers.apikey !== publicKey
      ) {
        response.writeHead(401).end();
        return;
      }
      send(response, JSON.stringify({ id: auth.actor, is_anonymous: false }));
      return;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const procedure = request.url?.replace("/rest/v1/rpc/", "") ?? "";
    const args = JSON.parse(raw) as typeof reserve & typeof settle;
    const exchange = { procedure, args };
    requests.push(exchange);
    if (
      request.method !== "POST" ||
      request.headers.authorization !== `Bearer ${serviceKey}` ||
      request.headers.apikey !== serviceKey ||
      request.headers.prefer !== "tx=commit" ||
      !hooks.grant() ||
      [accessToken, publicKey, serviceKey, providerCredential, prompt].some(
        (privateValue) => raw.includes(privateValue),
      ) ||
      args.p_membership_updated_at !== version
    ) {
      response.writeHead(403).end(prompt);
      return;
    }

    if (procedure === "reserve_agent_model_call") {
      const created = callState === undefined;
      if (created && hooks.commit) callState = "reserved";
      hooks.reply(
        response,
        JSON.stringify([
          {
            ...receiptIdentity,
            reserved_at: version,
            reserved_input_tokens: 100,
            reserved_output_tokens: 20,
            reserved_cost_usd_micros: 351,
            state: callState ?? "reserved",
            created,
          },
        ]),
        exchange,
      );
    } else if (procedure === "settle_agent_model_call" && callState) {
      const reported = args.p_outcome === "reported";
      const state = reported ? "settled" : "retained";
      if (hooks.commit) callState = state;
      hooks.reply(
        response,
        JSON.stringify([
          {
            ...receiptIdentity,
            settled_at: "2027-01-01T00:00:00.000001+00:00",
            charged_input_tokens: reported ? 80 : 100,
            charged_output_tokens: reported ? 12 : 20,
            charged_cost_usd_micros: reported ? 261 : 351,
            state,
          },
        ]),
        exchange,
      );
    } else {
      response.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${address.port}`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  };

  function guard(input: unknown = session) {
    return createSupabaseGuardedModelCall({
      env,
      session: input,
      settings,
      task: "default",
      timeoutMs,
    });
  }

  return { guard, requests, hooks, auth, state: () => callState };
}

const reserveExchange = {
  procedure: "reserve_agent_model_call",
  args: reserve,
};
const settleExchange = { procedure: "settle_agent_model_call", args: settle };

it("proves reservation and settlement under the T10 binding", async () => {
  const { guard, auth, requests, state } = await fixture();
  const invoke = vi.fn(async () => {
    expect(state()).toBe("reserved");
    expect(requests).toEqual([reserveExchange, reserveExchange]);
    return { kind: "complete", usage, output } as const;
  });
  expect(await guard()!(callId, { ...attempt(), invoke })).toEqual(output);
  expect(invoke).toHaveBeenCalledOnce();
  expect(requests).toEqual([
    reserveExchange,
    reserveExchange,
    settleExchange,
    reserveExchange,
  ]);
  expect(state()).toBe("settled");
  expect(auth.reads).toBe(4);
});

it("allows one provider dispatch for concurrent retries", async () => {
  const { guard } = await fixture();
  const first = guard()!;
  const second = guard()!;
  const prepared = attempt();
  const results = await Promise.all([
    first(callId, prepared),
    second(callId, prepared),
  ]);
  expect(results).toContainEqual(output);
  expect(results).toContainEqual(denied);
  expect(prepared.invoke).toHaveBeenCalledOnce();
});

it.each([
  ["duplicate", '{"created":false,'],
  ["escaped duplicate", '{"cre\\u0061ted":false,'],
  ["malformed", '[{"unexpected":'],
  ["fraction", "351.00000000000000001"],
  ["unsafe integer", "9007199254740993"],
  ["exponent", "3.51e2"],
  ["text integer", '"351"'],
  ["extra row", ""],
] as const)("denies a %s reservation reply", async (kind, value) => {
  const { guard, hooks } = await fixture();
  hooks.reply = (response, json) => {
    const invalid =
      kind === "malformed"
        ? value
        : kind === "extra row"
          ? `[${json.slice(1, -1)},${json.slice(1, -1)}]`
          : kind.endsWith("duplicate")
            ? json.replace("{", value)
            : json.replace("351", value);
    send(response, invalid);
  };
  const prepared = attempt();
  expect(await guard()!(callId, prepared)).toEqual(denied);
  expect(prepared.invoke).not.toHaveBeenCalled();
});

it.each([
  ["Content-Range", "0-0/2"],
  ["Preference-Applied", "tx=rollback"],
  ["Preference-Applied", "tx=commit, tx=rollback"],
  ["Content-Encoding", "gzip"],
] as const)("denies an unverified %s response", async (name, value) => {
  const { guard, hooks } = await fixture();
  hooks.reply = (response, json) => send(response, json, { [name]: value });
  const prepared = attempt();
  expect(await guard()!(callId, prepared)).toEqual(denied);
  expect(prepared.invoke).not.toHaveBeenCalled();
});

it("denies a plausible reply without a committed reservation", async () => {
  const { guard, hooks } = await fixture();
  hooks.commit = false;
  const prepared = attempt();
  expect(await guard()!(callId, prepared)).toEqual(denied);
  expect(prepared.invoke).not.toHaveBeenCalled();
});

it("rejects substituted session scope and a stale Auth actor", async () => {
  const { guard, requests, auth } = await fixture();
  expect(
    guard({ ...session, run: { ...session.run, membershipUpdatedAt: "now" } }),
  ).toBeUndefined();
  expect(
    guard({ ...session, accessToken: token({ ...claims, exp: 1 }) }),
  ).toBeUndefined();
  expect(guard({ ...session, accessToken: serviceKey })).toBeUndefined();
  expect(
    guard({ ...session, run: { ...session.run, userId: companyId } }),
  ).toBeUndefined();
  expect(guard({ ...session, claims })).toBeUndefined();
  expect(auth.reads).toBe(0);

  auth.actor = companyId;
  const prepared = attempt();
  expect(await guard()!(callId, prepared)).toEqual(denied);
  expect(auth.reads).toBe(1);
  expect(requests).toEqual([]);
  expect(prepared.invoke).not.toHaveBeenCalled();
});

it.each([1, 2, 4])("denies revoked authority at RPC %i", async (step) => {
  const { guard, hooks, requests } = await fixture();
  hooks.grant = () => requests.length < step;
  const prepared = attempt();
  expect(await guard()!(callId, prepared)).toEqual(denied);
  expect(prepared.invoke).toHaveBeenCalledTimes(step === 4 ? 1 : 0);
});

it("denies dispatch if the bearer expires before confirmation", async () => {
  const { guard, hooks, requests } = await fixture();
  const clock = vi.spyOn(Date, "now").mockReturnValue((expires - 1) * 1000);
  hooks.reply = (response, json) => {
    if (requests.length === 2) clock.mockReturnValue(expires * 1000);
    send(response, json);
  };
  const prepared = attempt();
  expect(await guard()!(callId, prepared)).toEqual(denied);
  expect(requests).toEqual([reserveExchange, reserveExchange]);
  expect(prepared.invoke).not.toHaveBeenCalled();
});

it("never dispatches on cancellation or after an RPC deadline", async () => {
  for (const cancel of [true, false]) {
    const { guard, hooks } = await fixture(cancel ? undefined : 300);
    const controller = new AbortController();
    hooks.reply = () => {
      if (cancel) controller.abort();
    };
    const prepared = attempt();
    expect(await guard()!(callId, prepared, controller.signal)).toEqual(denied);
    expect(prepared.invoke).not.toHaveBeenCalled();
  }
});

it("settles conservatively after provider cancellation", async () => {
  const { guard, requests, state } = await fixture();
  const controller = new AbortController();
  const invoke = vi.fn(async () => {
    controller.abort();
    throw new Error(prompt);
  });
  expect(
    await guard()!(callId, { ...attempt(), invoke }, controller.signal),
  ).toEqual(denied);
  expect(invoke).toHaveBeenCalledOnce();
  expect(requests.at(-1)).toEqual({
    procedure: "settle_agent_model_call",
    args: {
      ...identity,
      p_outcome: "uncertain",
      p_reported_input_tokens: null,
      p_reported_output_tokens: null,
      p_reported_cost_usd_micros: null,
    },
  });
  expect(state()).toBe("retained");
});

it("never dispatches after a lost initial reservation reply", async () => {
  const { guard, hooks, requests, state } = await fixture();
  hooks.reply = (response, json) => {
    if (requests.length === 1) response.destroy();
    else send(response, json);
  };
  const prepared = attempt();
  expect(await guard()!(callId, prepared)).toEqual(denied);
  expect(await guard()!(callId, prepared)).toEqual(denied);
  expect(state()).toBe("reserved");
  expect(prepared.invoke).not.toHaveBeenCalled();
});

it.each([true, false])(
  "retries lost settlement and checks durable state (commit: %s)",
  async (commit) => {
    const { guard, hooks, requests } = await fixture();
    hooks.reply = (response, json) => {
      if (requests.length === 2) hooks.commit = commit;
      if (requests.length === 3) response.destroy();
      else send(response, json);
    };
    const prepared = attempt();
    expect(await guard()!(callId, prepared)).toEqual(commit ? output : denied);
    expect(requests).toEqual([
      reserveExchange,
      reserveExchange,
      settleExchange,
      settleExchange,
      reserveExchange,
    ]);
    expect(prepared.invoke).toHaveBeenCalledOnce();
  },
);
