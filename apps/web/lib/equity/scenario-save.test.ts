import { createHash } from "node:crypto";
import { SCENARIO_ENGINE_VERSION } from "@opencharter/equity/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EquityLedgerReadError } from "./ledger-read";
import {
  recoverPrivateScenarioSave,
  savePrivateScenario,
} from "./scenario-save";

const mocks = vi.hoisted(() => ({
  openSession: vi.fn(),
  currentSession: vi.fn(),
  post: vi.fn(),
  dataApi: vi.fn(),
  recheckSession: vi.fn(),
}));
const { openSession, currentSession, post, dataApi, recheckSession } = mocks;
vi.mock("server-only", () => ({}));
vi.mock("./ledger-read", async (original) => ({
  ...(await original<typeof import("./ledger-read")>()),
  openEquityLedgerSession: mocks.openSession,
}));
vi.mock("../auth/session", () => ({
  getEquityWorkerSession: mocks.currentSession,
}));
vi.mock("./transport", () => ({ postScenarioSaveWorker: mocks.post }));

const uuid = (last: number) => `20000000-0000-4000-8000-00000000000${last}`;
const actor = {
  companyId: uuid(1),
  userId: uuid(2),
  membershipId: uuid(3),
  membershipUpdatedAt: "2026-12-01T12:34:56.123456+00:00",
};
const grant = {
  company_id: actor.companyId,
  user_id: actor.userId,
  id: actor.membershipId,
  updated_at: actor.membershipUpdatedAt,
  role: "admin",
  workspace_scopes: [],
};
const intent = {
  actor,
  submissionId: uuid(4),
  confirmed: true,
  revision: "0",
  name: "Fictional planning case",
  envelope: {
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
  },
};
const id = uuid(5);
const copy = {
  id,
  name: intent.name,
  ledger_revision: intent.revision,
  created_at: actor.membershipUpdatedAt,
  envelope: intent.envelope,
};
const bearer = "Bearer fictional-original-session";
const url = "http://127.0.0.1:4300";

function rpc(data: unknown) {
  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json" },
  });
}

function reply(bytes: Uint8Array, override = {}) {
  return Buffer.from(
    JSON.stringify({
      status: "saved",
      id,
      request_sha256: createHash("sha256").update(bytes).digest("hex"),
      ...override,
    }),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VAULT_WORKER_ORIGIN", "http://127.0.0.1:3401");
  vi.stubGlobal("fetch", dataApi);
  const expiry = Date.now() + 120_000;
  openSession.mockResolvedValue({
    url,
    key: "fictional-public-key",
    bearer,
    expiry,
    recheckSession,
  });
  currentSession.mockResolvedValue({
    status: "authorized",
    bearer,
    expiry,
    companyId: actor.companyId,
    verified: { user: { id: actor.userId } },
  });
  dataApi.mockImplementation((endpoint: URL) =>
    rpc(endpoint.pathname.endsWith("open_private_scenario") ? copy : grant),
  );
  post.mockImplementation((_url, _bearer, bytes: Uint8Array) => reply(bytes));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("binds a save to the original session and exact copy", async () => {
  expect(await savePrivateScenario(intent)).toEqual({ status: "saved", id });
  expect(post).toHaveBeenCalledTimes(1);
  const [endpoint, sentBearer, body] = post.mock.calls[0] as [
    URL,
    string,
    Buffer,
  ];
  expect(endpoint.href).toBe("http://127.0.0.1:3401/equity/scenarios/save");
  expect(sentBearer === bearer).toBe(true);
  expect(JSON.parse(body.toString())).toEqual({
    company_id: actor.companyId,
    actor_id: actor.userId,
    membership_id: actor.membershipId,
    membership_updated_at: actor.membershipUpdatedAt,
    submission_id: intent.submissionId,
    confirmed: true,
    confirmed_revision: intent.revision,
    name: intent.name,
    envelope: intent.envelope,
  });
  expect(
    dataApi.mock.calls.map(([endpoint, request]) => [
      (endpoint as URL).pathname,
      request.method,
      request.cache,
      request.redirect,
      request.headers.Authorization === bearer,
    ]),
  ).toEqual(
    [
      "read_equity_workspace_grant",
      "open_private_scenario",
      "read_equity_workspace_grant",
    ].map((rpc) => ["/rest/v1/rpc/" + rpc, "POST", "no-store", "error", true]),
  );
  expect(recheckSession).toHaveBeenCalledTimes(2);
});

it("refuses speculative and unauthorized requests", async () => {
  expect(await savePrivateScenario({ ...intent, confirmed: false })).toEqual({
    status: "invalid",
  });
  expect(
    await savePrivateScenario({ ...intent, submissionId: "missing-uuid" }),
  ).toEqual({ status: "invalid" });
  dataApi.mockResolvedValueOnce(rpc({ ...grant, id: uuid(6) }));
  expect(await savePrivateScenario(intent)).toEqual({ status: "forbidden" });
  dataApi.mockResolvedValueOnce(
    rpc({ ...grant, role: "counsel", workspace_scopes: ["equity"] }),
  );
  expect(await savePrivateScenario(intent)).toEqual({ status: "forbidden" });
  expect(post).not.toHaveBeenCalled();
});

it("refuses missing configuration and pre-dispatch cancellation", async () => {
  vi.stubEnv("VAULT_WORKER_ORIGIN", "");
  expect(await savePrivateScenario(intent)).toEqual({ status: "unavailable" });
  expect(await savePrivateScenario(intent, AbortSignal.abort())).toEqual({
    status: "cancelled",
  });
  expect(post).not.toHaveBeenCalled();
});

it("withholds malformed, unbound or substituted success receipts", async () => {
  post.mockResolvedValueOnce(Buffer.from("{"));
  post.mockImplementationOnce((_endpoint, _bearer, bytes: Uint8Array) =>
    reply(bytes, { request_sha256: "0".repeat(64) }),
  );
  post.mockImplementationOnce((_endpoint, _bearer, bytes: Uint8Array) =>
    reply(bytes, { id: uuid(6) }),
  );
  for (let attempt = 0; attempt < 3; attempt++) {
    expect(await savePrivateScenario(intent)).toEqual({ status: "ambiguous" });
  }
  expect(post).toHaveBeenCalledTimes(3);
});

it.each(["original session", "workspace", "grant", "saved contents"])(
  "withholds the ID if the %s changes after dispatch",
  async (change) => {
    post.mockImplementationOnce((_endpoint, _bearer, bytes: Uint8Array) => {
      if (change === "original session") {
        recheckSession.mockRejectedValueOnce(
          new EquityLedgerReadError("unauthenticated"),
        );
      } else if (change === "workspace") {
        currentSession.mockResolvedValueOnce({
          status: "authorized",
          companyId: uuid(6),
          verified: { user: { id: actor.userId } },
        });
      } else {
        dataApi
          .mockResolvedValueOnce(
            rpc(
              change === "saved contents" ? { ...copy, name: "Different" } : copy,
            ),
          )
          .mockResolvedValueOnce(
            rpc(change === "grant" ? { ...grant, id: uuid(6) } : grant),
          );
      }
      return reply(bytes);
    });
    expect(await savePrivateScenario(intent)).toEqual({ status: "ambiguous" });
    expect(post).toHaveBeenCalledTimes(1);
  },
);

it("keeps cancellation and timeout after dispatch ambiguous", async () => {
  const controller = new AbortController();
  post.mockImplementationOnce(() => {
    controller.abort();
    return new Promise(() => {});
  });
  expect(await savePrivateScenario(intent, controller.signal)).toEqual({
    status: "ambiguous",
  });

  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  post.mockImplementationOnce(() => new Promise(() => {}));
  const result = savePrivateScenario(intent);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(await result).toEqual({ status: "ambiguous" });
  expect(post).toHaveBeenCalledTimes(2);
});

it("recovers a matching copy without a worker request", async () => {
  vi.stubEnv("VAULT_WORKER_ORIGIN", "");
  expect(await recoverPrivateScenarioSave(intent, id)).toEqual({
    status: "matched",
    id,
  });
  expect(await recoverPrivateScenarioSave(intent, uuid(6))).toEqual({
    status: "unconfirmed",
  });
  expect(post).not.toHaveBeenCalled();
});
