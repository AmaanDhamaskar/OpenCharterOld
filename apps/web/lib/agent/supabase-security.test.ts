import { once } from "node:events";
import { createServer } from "node:http";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import { openAdministrator } from "./approvals/transport.ts";
import {
  readAgentObligation,
  verifyObligations,
} from "./evidence/compliance.ts";
import type { Run } from "./evidence/contracts.ts";
import { readAgentVaultReview, readSelectedVersion } from "./evidence/vault.ts";
import { requestFindingJson } from "./findings/transport.ts";
import { requestHistoryPage } from "./history/discovery/transport.ts";
import { openAgentRunSession } from "./run/index.ts";
import { requestAgentRunJson } from "./run/transport.ts";

const { cookies } = vi.hoisted(() => ({ cookies: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies }));
vi.mock("@opencharter/core/server/agent-network-diagnostics", () => {
  return import("../../../../packages/core/src/agent-startup.fixture.ts");
});
vi.mock("../../../../packages/core/src/agent-network-diagnostics.ts", () => {
  return import("../../../../packages/core/src/agent-startup.fixture.ts");
});

const id = (digit: number) => "00000000-0000-4000-8000-00000000000" + digit;
const [companyId, userId, membershipId, documentId, versionId, obligationId] =
  Array.from({ length: 6 }, (_, index) => id(index + 1));
const timestamp = "2026-01-01T00:00:00.000001Z";
const title = "Fictional agreement";
const target = {
  companyId,
  userId,
  documentId,
  versionId,
  workspaceScope: "compliance",
} as const;
const run: Run = {
  kind: "interactive",
  companyId,
  userId,
  membershipId,
  membershipUpdatedAt: timestamp,
  workspace: "compliance",
  task: "compliance_obligations",
};
const user = { id: userId, is_anonymous: false };
const expiresAt = Math.floor(Date.now() / 1_000) + 3_600;
const header = Buffer.from(JSON.stringify({ alg: "HS256" })).toString(
  "base64url",
);
const claims = Buffer.from(
  JSON.stringify({ exp: expiresAt, sub: userId, role: "authenticated" }),
).toString("base64url");
const accessToken = `${header}.${claims}.fixture`;
const bearer = `Bearer ${accessToken}`;
const key = "test-key";
const connection = { url: "http://127.0.0.1:54321", key, bearer };
const signal = new AbortController().signal;
const activity = { signal, check() {} };
const controls = { companyId, userId, bearer, signal };
const current = { expectedBearer: bearer, title };
const fixedError = { code: "unavailable", message: "unavailable" };
const unsafeSettings = [
  ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  ["NODE_DEBUG", "http"],
] as const;

const member = {
  company_id: companyId,
  user_id: userId,
  role: "admin",
};
const head = {
  id: versionId,
  company_id: companyId,
  document_id: documentId,
  version_number: 1,
};
const document = {
  id: documentId,
  company_id: companyId,
  workspace_scope: "compliance",
  privileged: false,
  title,
  folder: "contracts",
  metadata_revision: 1,
  created_at: timestamp,
  updated_at: timestamp,
  tags: [],
  head: [head],
  versions: [
    {
      ...head,
      media_type: "application/pdf",
      size_bytes: 25,
      created_at: timestamp,
      created_by: userId,
    },
  ],
};
const review = {
  companyId,
  userId,
  documentId,
  versionId,
  page: 1,
  status: "ready",
  pageCount: 1,
  proposalCount: 0,
  pageText: "Fictional agreement text",
  proposals: [],
  decisions: [],
  hasPdf: true,
  isCurrent: true,
};
const authPath = "/auth/v1/user";
const defaultCompanyPath = "/rest/v1/rpc/get_default_company_id";
const membershipPath = "/rest/v1/memberships";
const documentsPath = "/rest/v1/documents";
const obligationsPath = "/rest/v1/obligations";
const runSession = [authPath, authPath, defaultCompanyPath];
const vaultSession = [...runSession, membershipPath];
const requests: string[] = [];
const vaultRequests: Array<string | undefined> = [];
let blockAfter: number;

const worker = createServer((request, response) => {
  vaultRequests.push(request.headers.authorization);
  request.resume();
  response.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json",
  });
  response.end(JSON.stringify(review));
});

let workerOrigin: string;
beforeAll(async () => {
  worker.listen(0, "127.0.0.1");
  await once(worker, "listening");
  const address = worker.address();
  if (!address || typeof address === "string")
    throw new Error("Missing fixture worker address");
  workerOrigin = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  const closed = once(worker.close(), "close");
  worker.closeAllConnections();
  await closed;
});

beforeEach(() => {
  requests.length = 0;
  vaultRequests.length = 0;
  blockAfter = Infinity;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", connection.url);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", key);
  vi.stubEnv("VAULT_WORKER_ORIGIN", workerOrigin);
  const session = {
    access_token: accessToken,
    refresh_token: "fixture-refresh",
    expires_at: expiresAt,
    user,
  };
  const encoded = Buffer.from(JSON.stringify(session)).toString("base64url");
  cookies.mockResolvedValue({
    getAll: () => [{ name: "sb-127-auth-token", value: `base64-${encoded}` }],
    set() {},
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: URL, init: RequestInit) => {
      requests.push(url.pathname);
      const headers = new Headers(init.headers);
      expect(headers.get("authorization")).toBe(bearer);
      expect(headers.get("apikey")).toBe(key);
      expect(headers.get("accept-encoding")).toBe("identity");
      expect(init).toMatchObject({ cache: "no-store", redirect: "error" });
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(init.signal).not.toBe(signal);
      if (requests.length === blockAfter) {
        await Promise.resolve();
        vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
      }
      switch (url.pathname) {
        case authPath:
          return Response.json(user);
        case defaultCompanyPath:
          return Response.json(companyId);
        case membershipPath: {
          const select = url.searchParams.get("select") ?? "";
          if (select.includes("companies!inner")) {
            return Response.json([
              { ...member, workspace_scopes: [], companies: { name: title } },
            ]);
          }
          if (select.includes("updated_at")) {
            return Response.json([
              { ...member, id: membershipId, updated_at: timestamp },
            ]);
          }
          return Response.json([{ ...member, workspace_scopes: [] }]);
        }
        case documentsPath:
          return Response.json([document]);
        default:
          return Response.json([]);
      }
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const directReads = [
  [
    "run",
    () =>
      requestAgentRunJson(connection, "/rest/v1/rpc/read_agent_run", activity),
  ],
  [
    "findings",
    () =>
      requestFindingJson(connection, activity, "list_workspace_findings", {}),
  ],
  ["history", () => requestHistoryPage(connection, activity, {})],
] as const;

it.each(unsafeSettings)("denies dispatch with %s", async (name, value) => {
  vi.stubEnv(name, value);
  await expect(openAgentRunSession(activity)).rejects.toMatchObject(fixedError);
  await expect(openAdministrator(companyId, signal)).rejects.toMatchObject(
    fixedError,
  );
  for (const [, read] of directReads) {
    await expect(read()).rejects.toMatchObject(fixedError);
  }
  expect(requests).toEqual([]);
});

it.each(directReads)(
  "checks settings between %s Data API reads",
  async (_name, read) => {
    blockAfter = 1;
    await expect(read()).resolves.toEqual([]);
    await expect(read()).rejects.toMatchObject(fixedError);
    expect(requests).toHaveLength(1);
  },
);

it("checks again after the first Supabase Auth request", async () => {
  blockAfter = 1;
  await expect(openAgentRunSession(activity)).rejects.toMatchObject(fixedError);
  expect(requests).toEqual([authPath]);
});

it("rechecks transport after the approval membership read", async () => {
  const administrator = await openAdministrator(companyId, signal);
  expect(requests).toEqual([...runSession, membershipPath]);
  vi.stubEnv("NODE_DEBUG", "http");
  await expect(
    administrator.rpc("list_pending_agent_actions", {}),
  ).rejects.toMatchObject(fixedError);
  expect(requests).toEqual([...runSession, membershipPath]);
});

it("uses the verified transport for Vault metadata and the audited review", async () => {
  await expect(
    readSelectedVersion(run, target, bearer, signal),
  ).resolves.toMatchObject({ version: { id: versionId } });
  const result = await readAgentVaultReview(target, 1, signal, current);
  expect(result).toEqual({ ok: true, review });
  const metadata = [...vaultSession, documentsPath];
  expect(requests).toEqual([...metadata, ...metadata, ...vaultSession]);
  expect(vaultRequests).toEqual([bearer]);
});

it("refuses the Vault metadata request after the session membership read", async () => {
  blockAfter = vaultSession.length;
  await expect(
    readSelectedVersion(run, target, bearer, signal),
  ).rejects.toMatchObject({ code: "unavailable" });
  expect(requests).toEqual(vaultSession);
});

it("refuses the private Vault request after its fresh session read", async () => {
  const beforeVault = [...vaultSession, documentsPath, ...vaultSession];
  blockAfter = beforeVault.length;
  const result = await readAgentVaultReview(target, 1, signal, current);
  expect(result).toEqual({ ok: false, code: "unavailable" });
  expect(requests).toEqual(beforeVault);
  expect(vaultRequests).toEqual([]);
});

const complianceReads = [
  ["exact", () => readAgentObligation({ obligationId }, controls), null],
  [
    "list",
    () => verifyObligations({ kind: "list", status: "open" }, [], controls),
    true,
  ],
] as const;

it.each(complianceReads)(
  "uses the verified transport for the Compliance %s read",
  async (name, read, result) => {
    await expect(read()).resolves.toEqual(result);
    const page = [...vaultSession, membershipPath, obligationsPath];
    expect(requests).toEqual(name === "exact" ? page : [...page, ...page]);
  },
);

it.each(complianceReads)(
  "refuses the Compliance %s read after the membership request",
  async (_name, read) => {
    const beforeObligations = [...vaultSession, membershipPath];
    blockAfter = beforeObligations.length;
    await expect(read()).rejects.toMatchObject({ code: "unavailable" });
    expect(requests).toEqual(beforeObligations);
  },
);
