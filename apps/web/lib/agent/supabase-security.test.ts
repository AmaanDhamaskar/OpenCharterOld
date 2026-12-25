import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openAdministrator } from "./approvals/transport.ts";
import { requestFindingJson } from "./findings/transport.ts";
import { requestHistoryPage } from "./history/discovery/transport.ts";
import { openAgentRunSession } from "./run/index.ts";
import { requestAgentRunJson } from "./run/transport.ts";

const { fetchFromSupabase, getEquityWorkerSession } = vi.hoisted(() => ({
  fetchFromSupabase: vi.fn(),
  getEquityWorkerSession: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@opencharter/core/server/agent-network-diagnostics", () => {
  return import("../../../../packages/core/src/agent-startup.fixture.ts");
});
vi.mock("../auth/config.ts", () => ({
  supabaseConfig: () => ({ url: "https://supabase.example", key: "test-key" }),
}));
vi.mock("../auth/session.ts", () => ({ getEquityWorkerSession }));
vi.mock("../auth/supabase.ts", () => ({ fetchFromSupabase }));

const companyId = "11111111-0000-4000-8000-000000000000";
const userId = "22222222-0000-4000-8000-000000000000";
const connection = {
  url: "https://supabase.example",
  key: "test-key",
  bearer: "Bearer fixture.claims.signature",
};
const signal = new AbortController().signal;
const activity = { signal, check() {} };
const unsafeSettings = [
  ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  ["NODE_DEBUG", "http"],
] as const;

beforeEach(() => {
  fetchFromSupabase.mockReset();
  getEquityWorkerSession.mockReset();
});

afterEach(() => vi.unstubAllEnvs());

it.each(unsafeSettings)("denies dispatch with %s", async (name, value) => {
  vi.stubEnv(name, value);
  const fixedError = { code: "unavailable", message: "unavailable" };
  await expect(openAgentRunSession(activity)).rejects.toMatchObject(fixedError);
  await expect(openAdministrator(companyId, signal)).rejects.toMatchObject(
    fixedError,
  );
  await expect(
    requestAgentRunJson(connection, "/rest/v1/memberships", activity),
  ).rejects.toMatchObject(fixedError);
  await expect(
    requestFindingJson(connection, activity, "list_workspace_findings", {}),
  ).rejects.toMatchObject(fixedError);
  const history = requestHistoryPage(connection, activity, {});
  await expect(history).rejects.toMatchObject(fixedError);
  expect(getEquityWorkerSession.mock.calls.length).toBe(0);
  expect(fetchFromSupabase.mock.calls.length).toBe(0);
});

it("checks again before a later Supabase Auth request", async () => {
  let dispatched = 0;
  getEquityWorkerSession.mockImplementationOnce(
    async (_signal: AbortSignal, beforeFetch: () => void) => {
      beforeFetch();
      dispatched++;
      await Promise.resolve();
      vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
      beforeFetch();
      dispatched++;
    },
  );
  await expect(openAgentRunSession(activity)).rejects.toMatchObject({
    code: "unavailable",
    message: "unavailable",
  });
  expect(dispatched).toBe(1);
});

it("rechecks transport before an approval RPC", async () => {
  getEquityWorkerSession.mockResolvedValueOnce({
    status: "authorized",
    companyId,
    bearer: connection.bearer,
    expiry: Date.now() + 60_000,
    verified: { user: { id: userId } },
  });
  fetchFromSupabase.mockResolvedValueOnce(
    Response.json([
      {
        company_id: companyId,
        user_id: userId,
        id: "33333333-0000-4000-8000-000000000000",
        updated_at: "2026-01-01T00:00:00.000001Z",
        role: "admin",
      },
    ]),
  );
  const administrator = await openAdministrator(companyId, signal);
  expect(fetchFromSupabase.mock.calls.length).toBe(1);
  vi.stubEnv("NODE_DEBUG", "http");
  await expect(
    administrator.rpc("list_pending_agent_actions", {}),
  ).rejects.toMatchObject({ code: "unavailable", message: "unavailable" });
  expect(fetchFromSupabase.mock.calls.length).toBe(1);
});
