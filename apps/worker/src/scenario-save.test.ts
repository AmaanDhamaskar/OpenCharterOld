import { readFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import {
  SCENARIO_ENGINE_VERSION,
  type SimulationEnvelope,
} from "@opencharter/equity/server";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createScenarioSaveHandler } from "./scenario-save.ts";

function uuid(suffix: number) {
  return "20000000-0000-4000-8000-" + String(suffix).padStart(12, "0");
}

const [company, actor, membership, submission, saved, other] = [
  1, 2, 3, 4, 5, 6,
].map(uuid);
const version = "2026-12-01T12:34:56.123456+00:00";
const grant = {
  company_id: company,
  user_id: actor,
  id: membership,
  updated_at: version,
  role: "member",
  workspace_scopes: ["equity"],
};
const identity = {
  p_company_id: company,
  p_membership_id: membership,
  p_membership_updated_at: version,
};

function token(claims: object) {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return [
    encode({ alg: "HS256" }),
    encode(claims),
    Buffer.alloc(32).toString("base64url"),
  ].join(".");
}

const publicKey = token({ role: "anon" });
const service = token({ role: "service_role" });

function userToken(claims = {}) {
  return token({
    role: "authenticated",
    sub: actor,
    is_anonymous: false,
    exp: Math.floor(Date.now() / 1000) + 60,
    ...claims,
  });
}

function hypothetical(): SimulationEnvelope {
  return {
    version: 1,
    engine_version: SCENARIO_ENGINE_VERSION,
    inputs: {
      currency: "USD",
      baseline: {
        kind: "hypothetical",
        basisClassId: "common",
        fullyDilutedShares: "100",
        holders: [{ id: "founder", shares: "100" }],
        classes: [{ id: "common", shares: "100" }],
        availablePool: { holderId: "reserve", classId: "common", shares: "0" },
        grantedShares: "0",
        outstanding: [
          { classId: "common", shares: "100", reportingShares: "100" },
        ],
      },
      financing: {
        kind: "priced",
        pool: { kind: "fixed", timing: "pre-money", increaseShares: "0" },
        round: {
          classId: "preferred",
          baseCash: "10",
          valuation: { basis: "pre-money", amount: "100" },
          checks: [],
          remainderHolderId: "investor",
        },
      },
    },
  };
}

const fixturePath = "../../../packages/equity/test/fixtures/lumen-labs-ocf/";
function fixture<T>(file: string): T {
  const source = new URL(fixturePath + file, import.meta.url);
  return JSON.parse(readFileSync(source, "utf8"));
}
type OcfIdentity = { id: string; object_type: string };
type Manifest = { issuer: OcfIdentity; as_of: string };
const manifest = fixture<Manifest>("manifest.json");
const ledgerObjects = [
  manifest.issuer,
  ...[
    "financings",
    "stakeholders",
    "stock-classes",
    "stock-legend-templates",
    "stock-plans",
    "transactions",
    "valuations",
    "vesting-terms",
  ].flatMap((name) => fixture<{ items: OcfIdentity[] }>(name + ".json").items),
].map((payload, index) => ({
  company_id: company,
  id: uuid(index + 100),
  ledger_revision: "1",
  position: index + 1,
  source: "external",
  ocf_id: payload.id,
  object_type: payload.object_type,
  payload,
}));

function approved(): SimulationEnvelope {
  const envelope = hypothetical();
  const round = envelope.inputs.financing.round;
  envelope.inputs.baseline = {
    kind: "ledger",
    revision: "1",
    asOf: manifest.as_of,
    pool: {
      kind: "plan",
      planId: "lumen-plan",
      holderId: "simulation-reserve",
      classId: "lumen-common",
    },
  };
  envelope.inputs.financing = {
    kind: "safes",
    pool: { kind: "fixed", timing: "pre-money", increaseShares: "10000" },
    round: {
      ...round,
      classId: "new-financing-class",
      baseCash: "5000000",
      valuation: { basis: "pre-money", amount: "15000000" },
    },
    includeSafeConversions: true,
    rounding: "floor",
    tieBreak: "cap",
    instruments: [
      ["a", "200000", "4000000"],
      ["b", "800000", "8000000"],
    ].map(([key, purchaseAmount, valuation]) => ({
      currency: "USD",
      holderId: "lumen-holder-safe-" + key,
      capClassId: "new-safe-class-" + key,
      safe: {
        id: "lumen-security-safe-" + key,
        purchaseAmount,
        terms: {
          cap: {
            valuation,
            basis: "post-money",
            poolIncreaseIncludedShares: "0",
          },
          discountRate: null,
        },
        mfn: null,
      },
    })),
  };
  return envelope;
}

function command(envelope = hypothetical(), revision = "0") {
  return {
    company_id: company,
    actor_id: actor,
    membership_id: membership,
    membership_updated_at: version,
    submission_id: submission,
    confirmed: true,
    confirmed_revision: revision,
    name: "Fictional financing",
    envelope,
  };
}

type Exchange = {
  request: IncomingMessage;
  response: ServerResponse;
  body: unknown;
};
type Reply = (exchange: Exchange) => boolean | void;
let intercept: Reply;
let rows: typeof ledgerObjects;
let caller: string;
let rpcCalls: Array<{ name: string; body: unknown }>;
let config: NodeJS.ProcessEnv;
let stored: Record<string, unknown> | undefined;

function json(response: ServerResponse, data: unknown, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(data));
}

function databaseError(code: string) {
  return { code, message: "Rejected", details: null, hint: null };
}

function records(
  response: ServerResponse,
  data: object[],
  total = data.length,
) {
  const preferences = "handling=strict, count=exact, timezone=UTC";
  const range = data.length ? "0-" + (data.length - 1) + "/" + total : "*/0";
  response.setHeader("Preference-Applied", preferences);
  response.setHeader("Content-Range", range);
  json(response, data, data.length < total ? 206 : 200);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const name = url.pathname.split("/").at(-1) ?? "";
  const write = name === "save_private_scenario";
  if (
    request.headers.authorization !== "Bearer " + (write ? service : caller) ||
    request.headers.apikey !== (write ? service : publicKey) ||
    request.headers.prefer?.includes("tx=")
  ) {
    json(response, null, 500);
    return;
  }
  let body: unknown;
  if (request.method === "POST") {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    rpcCalls.push({ name, body });
  }
  if (intercept({ request, response, body })) return;

  switch (name) {
    case "user":
      json(response, { id: actor, is_anonymous: false });
      return;
    case "read_equity_workspace_grant":
      json(response, grant);
      return;
    case "memberships":
      records(response, [grant]);
      return;
    case "ocf_objects": {
      if (url.searchParams.get("company_id") !== "eq." + company) break;
      const head = rows.at(-1);
      if (url.searchParams.get("limit") !== "1") {
        records(response, rows);
      } else if (head) {
        const { company_id, id, ledger_revision, position } = head;
        const selected = { company_id, id, ledger_revision, position };
        records(response, [selected], rows.length);
      } else {
        records(response, []);
      }
      return;
    }
    case "save_private_scenario": {
      const input = body as Record<string, unknown>;
      if (stored && JSON.stringify(stored) !== JSON.stringify(input)) {
        json(response, databaseError("23505"), 409);
      } else {
        stored = input;
        json(response, saved);
      }
      return;
    }
    case "open_private_scenario":
      if (!stored) break;
      json(response, {
        id: saved,
        name: stored.p_name,
        ledger_revision: stored.p_ledger_revision,
        created_at: version,
        envelope: stored.p_envelope,
      });
      return;
  }
  json(response, null, 500);
});

beforeEach(async () => {
  caller = userToken();
  intercept = () => undefined;
  rows = [];
  stored = undefined;
  rpcCalls = [];
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  config = {
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:" + address.port,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
    SUPABASE_SERVICE_ROLE_KEY: service,
  };
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function save(input: unknown, signal?: AbortSignal, deadline?: number) {
  const handler = createScenarioSaveHandler(config, deadline);
  if (!handler) throw new Error();
  return handler(Buffer.from(JSON.stringify(input)), caller, signal);
}

function writes() {
  return rpcCalls.filter(({ name }) => name === "save_private_scenario");
}

it.each(["hypothetical", "ledger"])("saves the %s opening", async (kind) => {
  const envelope = kind === "ledger" ? approved() : hypothetical();
  const revision = kind === "ledger" ? "1" : "0";
  if (kind === "ledger") rows = ledgerObjects;
  const request = command(envelope, revision);
  await expect(save(request)).resolves.toEqual({ status: "saved", id: saved });
  const grantCall = {
    name: "read_equity_workspace_grant",
    body: { ...identity, p_actor_id: actor },
  };
  expect(rpcCalls).toEqual([
    grantCall,
    grantCall,
    {
      name: "save_private_scenario",
      body: {
        ...identity,
        p_actor_id: actor,
        p_verified_claims: { sub: actor, is_anonymous: false },
        p_submission_id: submission,
        p_name: request.name,
        p_ledger_revision: revision,
        p_envelope: envelope,
      },
    },
    {
      name: "open_private_scenario",
      body: { ...identity, p_scenario_id: saved },
    },
    grantCall,
  ]);
});

it("accepts an Auth user with fractional metadata", async () => {
  intercept = ({ request, response }) => {
    if (request.url !== "/auth/v1/user") return;
    json(response, {
      id: actor,
      is_anonymous: false,
      user_metadata: { fraction: 0.5 },
    });
    return true;
  };
  const request = command();
  await expect(save(request)).resolves.toEqual({ status: "saved", id: saved });
});

it.each([
  [{ id: other }, "forbidden"],
  [{ id: "invalid" }, "unavailable"],
  [{ is_anonymous: "false" }, "unauthenticated"],
] as const)(
  "rejects invalid Auth identity fields (%#)",
  async (change, status) => {
    intercept = ({ request, response }) => {
      if (request.url !== "/auth/v1/user") return;
      json(response, { id: actor, is_anonymous: false, ...change });
      return true;
    };
    await expect(save(command())).resolves.toEqual({ status });
    expect(rpcCalls).toEqual([]);
  },
);

it("preserves retry identity and detects conflicts", async () => {
  const request = command();
  await expect(save(request)).resolves.toEqual({ status: "saved", id: saved });
  await expect(save(request)).resolves.toEqual({ status: "saved", id: saved });
  expect(await save({ ...request, name: "Changed" })).toEqual({
    status: "conflict",
  });
  expect(writes()).toHaveLength(3);
});

it.each([
  { confirmed: false },
  { confirmed: "true" },
  { submission_id: "missing" },
  { confirmed_revision: "00" },
  { name: " leading" },
  { name: "private\nscenario" },
  { name: "💡".repeat(121) },
  { output: {} },
])("rejects malformed or unconfirmed requests (%#)", async (override) => {
  expect(await save({ ...command(), ...override })).toEqual({
    status: "invalid",
  });
  expect(rpcCalls).toEqual([]);
});

it("rejects unsupported terms and oversize JSONB", async () => {
  const envelope = hypothetical();
  const unknown = {
    ...envelope,
    inputs: { ...envelope.inputs, guessedTerms: true },
  };
  await expect(save(command(unknown))).resolves.toEqual({ status: "invalid" });
  if (envelope.inputs.baseline.kind !== "hypothetical") throw new Error();
  for (let i = 0; i < 219; i++) {
    envelope.inputs.baseline.holders.push({
      id: String(i),
      shares: "0",
      label: "x".repeat(256),
    });
  }
  const request = command(envelope);
  expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(64 * 1024);
  await expect(save(request)).resolves.toEqual({ status: "invalid" });
  expect(rpcCalls).toEqual([]);
});

it("denies wrong identity, tenant or grant", async () => {
  const request = command();
  caller = userToken({ is_anonymous: null });
  await expect(save(request)).resolves.toEqual({ status: "unauthenticated" });
  caller = userToken({ sub: other });
  await expect(save(request)).resolves.toEqual({ status: "forbidden" });
  caller = userToken();
  expect(await save({ ...request, company_id: other })).toEqual({
    status: "forbidden",
  });
  intercept = ({ request, response }) => {
    if (!request.url?.endsWith("read_equity_workspace_grant")) return;
    json(response, { ...grant, role: "counsel" });
    return true;
  };
  await expect(save(request)).resolves.toEqual({ status: "forbidden" });
  expect(writes()).toHaveLength(0);
});

it("checks for a changed grant before save and release", async () => {
  const cases = [
    [2, "forbidden"],
    [3, "ambiguous"],
  ] as const;
  for (const [position, status] of cases) {
    rpcCalls = [];
    intercept = ({ request, response }) => {
      if (!request.url?.endsWith("read_equity_workspace_grant")) return;
      const checks = rpcCalls.filter(
        ({ name }) => name === "read_equity_workspace_grant",
      );
      if (checks.length !== position) return;
      const updated_at = "2026-12-01T12:34:56.123457+00:00";
      json(response, { ...grant, updated_at });
      return true;
    };
    await expect(save(command())).resolves.toEqual({ status });
    expect(writes()).toHaveLength(position - 2);
  }
});

it("requires the complete current ledger for a hypothetical", async () => {
  rows = ledgerObjects;
  await expect(save(command())).resolves.toEqual({ status: "stale_revision" });
  intercept = ({ request, response }) => {
    if (!request.url?.includes("limit=250")) return;
    records(response, rows.slice(0, -1), rows.length);
    return true;
  };
  expect(await save(command(hypothetical(), "1"))).toEqual({
    status: "unavailable",
  });
  expect(writes()).toHaveLength(0);
});

it("rejects ledger inputs that fail production recomputation", async () => {
  rows = ledgerObjects;
  const envelope = approved();
  if (envelope.inputs.financing.kind !== "safes") throw new Error();
  envelope.inputs.financing.instruments[0].safe.purchaseAmount = "200001";
  expect(await save(command(envelope, "1"))).toEqual({ status: "invalid" });
  expect(writes()).toHaveLength(0);
});

it.each([
  { id: other },
  { name: "Substituted" },
  { ledger_revision: "1" },
  { envelope: { ...hypothetical(), version: 2 } },
  { untrusted_extra: true },
])("keeps substituted open receipts ambiguous (%#)", async (change) => {
  intercept = ({ request, response }) => {
    if (!request.url?.endsWith("open_private_scenario")) return;
    json(response, {
      id: saved,
      name: command().name,
      ledger_revision: "0",
      created_at: version,
      envelope: hypothetical(),
      ...change,
    });
    return true;
  };
  await expect(save(command())).resolves.toEqual({ status: "ambiguous" });
  expect(writes()).toHaveLength(1);
});

it.each([
  "reported rollback",
  "invisible save",
  "invalid UUID",
  "redirect",
  "oversized",
])("withholds unverified writes after %s", async (mode) => {
  intercept = ({ request, response }) => {
    if (!request.url?.endsWith("save_private_scenario")) return;
    if (mode === "reported rollback")
      response.setHeader("Preference-Applied", "tx=rollback");
    if (mode === "redirect")
      response.setHeader("Location", "/rest/v1/rpc/open_private_scenario");
    const variants: Record<string, unknown> = {
      "invalid UUID": [saved],
      oversized: "x".repeat(129),
    };
    const value = variants[mode] ?? saved;
    json(response, value, mode === "redirect" ? 307 : 200);
    return true;
  };
  await expect(save(command())).resolves.toEqual({ status: "ambiguous" });
  expect(writes()).toHaveLength(1);
  const opens = rpcCalls.filter(({ name }) => name === "open_private_scenario");
  expect(opens).toHaveLength(mode === "invisible save" ? 1 : 0);
});

it("withholds the ID when a persisted save cannot be reopened", async () => {
  intercept = ({ request, response }) => {
    if (!request.url?.endsWith("open_private_scenario")) return;
    json(response, databaseError("42501"), 403);
    return true;
  };
  await expect(save(command())).resolves.toEqual({ status: "ambiguous" });
  expect(stored).toMatchObject({ p_submission_id: submission });
  expect(writes()).toHaveLength(1);
  expect(rpcCalls).toContainEqual({
    name: "open_private_scenario",
    body: { ...identity, p_scenario_id: saved },
  });
});

it("distinguishes a database write denial", async () => {
  intercept = ({ request, response }) => {
    if (!request.url?.endsWith("save_private_scenario")) return;
    json(response, databaseError("42501"), 403);
    return true;
  };
  await expect(save(command())).resolves.toEqual({ status: "forbidden" });
  expect(writes()).toHaveLength(1);
});

it("distinguishes timeouts and post-dispatch cancellation", async () => {
  intercept = ({ request }) => request.url === "/auth/v1/user";
  expect(await save(command(), undefined, 25)).toEqual({
    status: "unavailable",
  });
  expect(writes()).toHaveLength(0);

  const controller = new AbortController();
  intercept = ({ request }) => {
    if (!request.url?.endsWith("save_private_scenario")) return;
    controller.abort();
    return true;
  };
  expect(await save(command(), controller.signal)).toEqual({
    status: "ambiguous",
  });
  expect(writes()).toHaveLength(1);
});

it("rejects invalid adapter settings", () => {
  expect(createScenarioSaveHandler({})).toBeNull();
  const reused = { ...config, SUPABASE_SERVICE_ROLE_KEY: publicKey };
  expect(createScenarioSaveHandler(reused)).toBeNull();
  const badOrigin = config.NEXT_PUBLIC_SUPABASE_URL + "/path";
  const invalid = { ...config, NEXT_PUBLIC_SUPABASE_URL: badOrigin };
  expect(createScenarioSaveHandler(invalid)).toBeNull();
});
