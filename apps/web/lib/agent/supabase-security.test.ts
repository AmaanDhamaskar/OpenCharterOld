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
import {
  AgentApprovals,
  type OpenApproval,
} from "../../app/(workspace)/[workspace]/approval-actions.tsx";
import {
  readEvidenceDocuments,
  readEvidenceVersions,
} from "../../app/(workspace)/compliance/_obligations/reads.ts";
import { proposeSimulatorQuestion } from "../../app/(workspace)/equity/simulator/question/actions.tsx";
import { openAdministrator } from "./approvals/transport.ts";
import type { ComplianceReadControls } from "../compliance/access.ts";
import { readEquityLedger } from "../equity/ledger-read.ts";
import {
  openSimulatorSession,
  recheckSimulatorSession,
} from "../equity/simulator-session.ts";
import {
  openClosureSelection,
  withClosureSelection,
} from "./closure-selection.ts";
import {
  readAgentObligation,
  verifyObligations,
} from "./evidence/compliance.ts";
import type { Run } from "./evidence/contracts.ts";
import { readSelectedLedger } from "./evidence/ledger.ts";
import { readAgentVaultReview, readSelectedVersion } from "./evidence/vault.ts";
import { requestFindingJson } from "./findings/transport.ts";
import { requestHistoryPage } from "./history/discovery/transport.ts";
import { openAgentRunSession } from "./run/index.ts";
import {
  createAgentSupabaseTransport,
  requestAgentRunJson,
} from "./run/transport.ts";

const { cookies, proposeFinancingInputs } = vi.hoisted(() => ({
  cookies: vi.fn(),
  proposeFinancingInputs: vi.fn(),
}));
vi.mock(
  "../../../../packages/core/src/verified-supabase-request.ts",
  () =>
    import("../../../../packages/core/src/verified-supabase-request.fixture.ts"),
);

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies }));
vi.mock("next/navigation", () => ({}));
vi.mock("../equity/simulator-question-interpretation.ts", () => ({
  proposeFinancingInputs,
}));
vi.mock("../../app/(workspace)/[workspace]/approval-inbox", () => ({
  ApprovalInbox: () => null,
}));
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
const financingQuestion = "Raise $1m at $10m pre-money";
const financingProposal = {
  status: "proposal",
  proposal: {
    cash: "1000000",
    valuation: "10000000",
    valuationBasis: "pre-money",
    poolKind: "fixed",
    poolValue: "0",
    poolTiming: "pre-money",
    leadCash: "0",
  },
};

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
const { versions: catalogVersions, ...catalogDocument } = document;
const displayed = { companyId, obligationId, revision: 1 };
const obligation = {
  company_id: companyId,
  id: obligationId,
  revision: displayed.revision,
  title: "Fictional annual obligation",
  kind: "deadline",
  cadence: null,
  due_on: "2026-02-01",
  owner_id: userId,
  rule_reference: "Example rule",
  source_citation: "Example handbook",
  last_reviewed_on: "2026-01-01",
  source_type: "manual",
  status: "open",
  evidence_document_id: null,
  evidence_document_version_id: null,
  completed_at: null,
  completed_by: null,
  created_at: timestamp,
  updated_at: timestamp,
  created_by: userId,
};

const actionId = id(7);
const reviewId = id(8);
const reviewedAt = "2026-01-01T00:01:00.000001Z";
const expiry = "2026-01-02T00:00:00.000001Z";
const approval = {
  company_id: companyId,
  action_id: actionId,
  run_id: id(9),
  actor_id: userId,
  membership_id: membershipId,
  membership_updated_at: timestamp,
  effect: "close_obligation",
  obligation_id: obligationId,
  obligation_revision: displayed.revision,
  evidence_document_id: documentId,
  evidence_document_version_id: versionId,
  proposed_at: timestamp,
  expires_at: expiry,
  review_id: reviewId,
  reviewed_at: reviewedAt,
  reviewer_id: userId,
  reviewer_membership_id: membershipId,
  reviewer_membership_updated_at: timestamp,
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
const ledgerPath = "/rest/v1/ocf_objects";
const ledgerRun: Run = {
  ...run,
  workspace: "equity",
  task: "equity_cap_table",
};
const ledgerCommand = {
  task: "equity_cap_table",
  output: "answer",
  question: { kind: "outstanding" },
  asOf: "2026-01-01",
  revision: "1",
} as const;
const ledgerRows = Array.from({ length: 251 }, (_, i) => ({
  company_id: companyId,
  id: "00000000-0000-4000-8000-" + String(100 + i).padStart(12, "0"),
  position: i + 1,
  ledger_revision: "1",
  source: "native",
  ocf_id: `fictional-${i}`,
  object_type: "STAKEHOLDER",
  payload: { id: `fictional-${i}`, object_type: "STAKEHOLDER" },
}));

function exactRows(rows: unknown[], total = rows.length, offset = 0) {
  return Response.json(rows, {
    status: rows.length < total ? 206 : 200,
    headers: {
      "Content-Range": `${offset}-${offset + rows.length - 1}/${total}`,
      "Preference-Applied": "count=exact, timezone=UTC",
    },
  });
}
const obligationsPath = "/rest/v1/obligations";
const reviewPath = "/rest/v1/rpc/review_agent_action";
const receiptPath = "/rest/v1/rpc/read_agent_action_receipt";
const runSession = [authPath, authPath, defaultCompanyPath];
const vaultSession = [...runSession, membershipPath];
const requests: string[] = [];
const vaultRequests: Array<string | undefined> = [];
let pickerQuery: URLSearchParams | undefined;
let blockAfter: number;
let blockSetting: (typeof unsafeSettings)[number];
let requestsAtDenial: number;
let verifiedFetch: boolean;
let currentObligation: typeof obligation | null;
let membershipUpdatedAt: string;
let selectedCompanyId: string;
let pending: boolean;
let afterPickerRead: () => void;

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
  pickerQuery = undefined;
  blockAfter = Infinity;
  blockSetting = unsafeSettings[0];
  requestsAtDenial = 0;
  verifiedFetch = true;
  currentObligation = null;
  membershipUpdatedAt = timestamp;
  selectedCompanyId = companyId;
  pending = true;
  afterPickerRead = () => {};
  proposeFinancingInputs.mockReset().mockResolvedValue(financingProposal);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", connection.url);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", key);
  vi.stubEnv("VAULT_WORKER_ORIGIN", workerOrigin);
  vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", undefined);
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", undefined);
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
    vi.fn(async (input: string | URL, init: RequestInit) => {
      const url = new URL(input);
      requests.push(url.pathname);
      const headers = new Headers(init.headers);
      expect(headers.get("authorization")).toBe(bearer);
      expect(headers.get("apikey")).toBe(key);
      expect(headers.get("accept-encoding")).toBe(
        verifiedFetch ? "identity" : null,
      );
      if (verifiedFetch) {
        expect(headers.get("cache-control")).toBe("no-store, no-cache");
      } else {
        expect(init).toMatchObject({ cache: "no-store", redirect: "error" });
      }
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(init.signal).not.toBe(signal);
      if (requests.length === blockAfter) {
        await Promise.resolve();
        vi.stubEnv(blockSetting[0], blockSetting[1]);
        requestsAtDenial = requests.length;
      }
      switch (url.pathname) {
        case authPath:
          return Response.json(user);
        case defaultCompanyPath:
          return Response.json(selectedCompanyId);
        case membershipPath: {
          const select = url.searchParams.get("select") ?? "";
          if (select.includes("companies!inner")) {
            return Response.json([
              { ...member, workspace_scopes: [], companies: { name: title } },
            ]);
          }
          if (headers.get("prefer")?.includes("count=exact")) {
            expect(url.searchParams.get("company_id")).toBe("eq." + companyId);
            expect(url.searchParams.get("user_id")).toBe("eq." + userId);
            return exactRows([
              {
                ...member,
                id: membershipId,
                updated_at: membershipUpdatedAt,
                workspace_scopes: [],
              },
            ]);
          }
          if (select.includes("updated_at")) {
            return Response.json([
              {
                ...member,
                id: membershipId,
                updated_at: membershipUpdatedAt,
                ...(select.includes("workspace_scopes") && {
                  workspace_scopes: [],
                }),
              },
            ]);
          }
          return Response.json([{ ...member, workspace_scopes: [] }]);
        }
        case ledgerPath: {
          const query = url.searchParams;
          expect(query.get("company_id")).toBe("eq." + companyId);
          if (query.get("limit") === "1") {
            const { id, position, ledger_revision } = ledgerRows.at(-1)!;
            return exactRows(
              [{ company_id: companyId, id, position, ledger_revision }],
              ledgerRows.length,
            );
          }
          expect(query.get("ledger_revision")).toBe("lte.1");
          expect(query.get("limit")).toBe("250");
          const offset = Number(query.get("offset"));
          return exactRows(
            ledgerRows.slice(offset, offset + 250),
            ledgerRows.length,
            offset,
          );
        }
        case documentsPath: {
          expect(url.searchParams.get("company_id")).toBe("eq." + companyId);
          expect(url.searchParams.get("workspace_scope")).toBe("eq.compliance");
          const select = url.searchParams.get("select") ?? "";
          if (!url.searchParams.has("versions.id")) {
            pickerQuery = url.searchParams;
            afterPickerRead();
          }
          return Response.json([
            select.includes("versions:")
              ? { ...catalogDocument, versions: catalogVersions }
              : catalogDocument,
          ]);
        }
        case obligationsPath:
          expect(url.searchParams.get("company_id")).toBe("eq." + companyId);
          return Response.json(currentObligation ? [currentObligation] : []);
        case reviewPath:
          return Response.json(approval);
        case receiptPath:
          return Response.json({
            proposal: approval,
            outcome: {
              company_id: companyId,
              action_id: actionId,
              review_id: reviewId,
              reviewer_id: userId,
              reviewed_at: reviewedAt,
              expires_at: expiry,
              decision_id: null,
              decided_by: null,
              decision: null,
              decided_at: null,
              replacement_action_id: null,
              execution_id: null,
              executed_at: null,
              status: pending ? "pending" : "expired",
            },
            replacement: null,
          });
        default:
          return Response.json([]);
      }
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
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

const ledgerPages = [membershipPath, ledgerPath, ledgerPath, ledgerPath];

it("uses the verified transport for Equity session checks and all assistant ledger pages", async () => {
  await expect(
    readSelectedLedger(ledgerRun, ledgerCommand, bearer, signal),
  ).resolves.toMatchObject({
    snapshot: { companyId, revision: "1", objects: ledgerRows },
  });
  expect(requests).toEqual([
    ...vaultSession,
    ...ledgerPages,
    ...vaultSession,
    ledgerPath,
    membershipPath,
    authPath,
    ledgerPath,
    membershipPath,
  ]);
});

it.each([1, vaultSession.length + 3])(
  "stops assistant ledger reads when diagnostics change after request %s",
  async (count) => {
    blockAfter = count;
    blockSetting = unsafeSettings[1];
    await expect(
      readSelectedLedger(ledgerRun, ledgerCommand, bearer, signal),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(requests).toEqual([...vaultSession, ...ledgerPages].slice(0, count));
  },
);

it("checks the financing continuation before sending a later ledger page", async () => {
  const transport = createAgentSupabaseTransport();
  const session = await openSimulatorSession(
    { companyId, userId },
    null,
    signal,
    undefined,
    transport,
  );
  if (!session.ok) throw new Error("Missing fixture simulator session");
  requests.length = 0;
  blockAfter = vaultSession.length + 3;
  blockSetting = unsafeSettings[1];
  await expect(
    recheckSimulatorSession(session.binding, signal, transport),
  ).resolves.toEqual({ ok: false, code: "unavailable" });
  expect(requests).toEqual([...vaultSession, ...ledgerPages.slice(0, 3)]);
});

it("checks the financing assistant session and preserves standalone Equity reads", async () => {
  vi.stubEnv("NODE_DEBUG", "http");
  await expect(
    proposeSimulatorQuestion("Raise $1m at $10m pre-money", true),
  ).resolves.toEqual({
    message: "Equity simulation is unavailable for your current session.",
  });
  expect(requests).toEqual([]);

  verifiedFetch = false;
  await expect(readEquityLedger({ companyId, userId })).resolves.toMatchObject({
    companyId,
    revision: "1",
    objects: ledgerRows,
  });
});

function financingConfirmationForm(proposal: Record<string, string | null>) {
  const form = new FormData();
  form.set("confirmed", "yes");
  for (const [name, value] of Object.entries(proposal)) {
    if (value !== null) form.set(name, value);
  }
  return form;
}

function expireDuringCookieRead() {
  const readCookieStore = cookies.getMockImplementation();
  if (!readCookieStore) throw new Error("Missing fixture cookie store");
  const expired = performance.now() + 20_000;
  cookies.mockImplementationOnce(async () => {
    const store = await readCookieStore();
    vi.spyOn(performance, "now").mockReturnValue(expired);
    return store;
  });
}

it.each([
  ["agent", true],
  ["agent", false],
  ["offline", false],
] as const)(
  "binds financing confirmation to %s deployment mode (Agent selected: %s)",
  async (mode, useAgent) => {
    if (mode === "offline")
      vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");

    const review = await proposeSimulatorQuestion(
      "Raise $1m at $10m pre-money",
      useAgent,
    );
    expect(proposeFinancingInputs).toHaveBeenLastCalledWith(
      "Raise $1m at $10m pre-money",
      useAgent,
      expect.any(Object),
      expect.any(AbortSignal),
    );
    if (!("confirmAction" in review))
      throw new Error("Missing fixture financing confirmation");

    const form = financingConfirmationForm(review.proposal);
    const readPages = [...vaultSession, ...ledgerPages];
    requests.length = 0;
    await expect(review.confirmAction(form)).resolves.toHaveProperty("result");
    expect(requests.slice(0, readPages.length)).toEqual(readPages);

    requests.length = 0;
    blockAfter = vaultSession.length + 3;
    blockSetting = mode === "agent" ? unsafeSettings[1] : unsafeSettings[0];
    await expect(review.confirmAction(form)).resolves.toEqual({
      message: "Equity simulation is unavailable for your current session.",
      reopen: true,
    });
    expect(requests).toEqual([...vaultSession, ...ledgerPages.slice(0, 3)]);
  },
);

it.each(["agent", "offline"] as const)(
  "stops a %s financing proposal when the deadline expires during cookie access",
  async (mode) => {
    if (mode === "offline")
      vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");
    expireDuringCookieRead();

    await expect(proposeSimulatorQuestion(financingQuestion)).resolves.toEqual({
      message: "Equity simulation is unavailable for your current session.",
    });
    expect(requests).toEqual([]);
    expect(proposeFinancingInputs).not.toHaveBeenCalled();
  },
);

it.each(["agent", "offline"] as const)(
  "stops a %s financing confirmation when the deadline expires during cookie access",
  async (mode) => {
    if (mode === "offline")
      vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");
    const review = await proposeSimulatorQuestion(financingQuestion);
    if (!("confirmAction" in review))
      throw new Error("Missing fixture financing confirmation");

    requests.length = 0;
    expireDuringCookieRead();

    await expect(
      review.confirmAction(financingConfirmationForm(review.proposal)),
    ).resolves.toEqual({
      message: "Equity simulation is unavailable for your current session.",
      reopen: true,
    });
    expect(requests).toEqual([]);
  },
);

it("requires a fresh financing proposal when Agent mode is enabled before confirmation", async () => {
  vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");
  const review = await proposeSimulatorQuestion(financingQuestion);
  if (!("confirmAction" in review))
    throw new Error("Missing fixture financing confirmation");

  vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", undefined);
  requests.length = 0;

  await expect(
    review.confirmAction(financingConfirmationForm(review.proposal)),
  ).resolves.toEqual({
    message: "The financing question mode changed. Review a fresh proposal.",
    reopen: true,
  });
  expect(requests).toEqual([]);
});

it("keeps authorized worker interpretation outside the financing session deadline", async () => {
  const expired = performance.now() + 20_000;
  proposeFinancingInputs.mockImplementationOnce(async () => {
    await Promise.resolve();
    vi.spyOn(performance, "now").mockReturnValue(expired);
    return financingProposal;
  });

  await expect(
    proposeSimulatorQuestion(financingQuestion, true),
  ).resolves.toMatchObject({ proposal: financingProposal.proposal });
});

it("refuses a submitted Agent option on an offline-only deployment", async () => {
  vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");
  proposeFinancingInputs.mockClear();
  await expect(
    proposeSimulatorQuestion("Raise $1m at $10m pre-money", true),
  ).resolves.toMatchObject({ message: expect.any(String) });
  expect(requests).toEqual([]);
  expect(proposeFinancingInputs).not.toHaveBeenCalled();
});

it("keeps an offline selection protected on an Agent-capable deployment", async () => {
  vi.stubEnv("NODE_DEBUG", "http");
  await expect(
    proposeSimulatorQuestion("Raise $1m at $10m pre-money", false),
  ).resolves.toEqual({
    message: "Equity simulation is unavailable for your current session.",
  });
  expect(requests).toEqual([]);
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

const after = `${timestamp}~${id(9)}`;
const pickerModes = [
  {
    name: "document",
    cursorFilter: "or",
    read: (scope?: ComplianceReadControls, next = false) =>
      readEvidenceDocuments(companyId, next ? after : undefined, scope),
    replacement: (opened: OpenApproval, next = false) =>
      opened.loadDocuments(next ? after : undefined),
    expectedId: documentId,
  },
  {
    name: "version",
    cursorFilter: "versions.version_number",
    read: (scope?: ComplianceReadControls, next = false) =>
      readEvidenceVersions(
        companyId,
        documentId,
        next ? "2" : undefined,
        scope,
      ),
    replacement: (opened: OpenApproval, next = false) =>
      opened.loadVersions(documentId, next ? "2" : undefined),
    expectedId: versionId,
  },
];

async function closureAuthorityAtRender() {
  currentObligation = obligation;
  const opened = await openClosureSelection(obligationId);
  expect(opened).toMatchObject({ companyId, id: obligationId, revision: 1 });
  if (!opened) throw new Error("Missing closure scope");
  return opened.authority;
}

async function openApproval() {
  currentObligation = obligation;
  const props: {
    reviewAction: (id: string) => Promise<OpenApproval | null>;
  } = AgentApprovals({ companyId }).props;
  return props.reviewAction(actionId);
}

const closureGrant = [...runSession, membershipPath];
const obligationRead = [...vaultSession, membershipPath, obligationsPath];
const vaultMetadata = [...vaultSession, documentsPath];
const approvalReceipt = [...closureGrant, receiptPath];

it.each(pickerModes)(
  "uses verified transport for each Agent $name page",
  async ({ read, replacement, expectedId, cursorFilter }) => {
    const authority = await closureAuthorityAtRender();
    const opened = await openApproval();
    expect(opened).toMatchObject({
      obligation: { title: obligation.title },
      evidence: { documentId, versionId },
    });
    if (!opened) throw new Error("Missing approval review");

    const expected = { items: [{ id: expectedId }] };
    for (const next of [false, true]) {
      requests.length = 0;
      await expect(
        withClosureSelection(displayed, authority, ({ controls }) =>
          read(controls, next),
        ),
      ).resolves.toMatchObject(expected);
      expect(pickerQuery?.has(cursorFilter)).toBe(next);
      expect(requests).toEqual([
        ...closureGrant,
        ...obligationRead,
        ...vaultMetadata,
        ...obligationRead,
        ...closureGrant,
      ]);

      requests.length = 0;
      await expect(replacement(opened, next)).resolves.toMatchObject(expected);
      expect(pickerQuery?.has(cursorFilter)).toBe(next);
      expect(requests).toEqual([
        ...approvalReceipt,
        ...vaultMetadata,
        ...runSession,
        receiptPath,
      ]);
    }
  },
);

it.each(pickerModes)(
  "stops the closure $name picker after its first Auth request",
  async ({ read }) => {
    const authority = await closureAuthorityAtRender();
    const beforePicker = [...closureGrant, ...obligationRead, authPath];
    requests.length = 0;
    blockAfter = beforePicker.length;
    await expect(
      withClosureSelection(displayed, authority, ({ controls }) =>
        read(controls, true),
      ),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(requests).toEqual(beforePicker);
  },
);

it.each(pickerModes)(
  "stops the approval $name picker after its session membership request",
  async ({ replacement }) => {
    const opened = await openApproval();
    if (!opened) throw new Error("Missing approval review");
    const beforePicker = [...approvalReceipt, ...vaultSession];
    requests.length = 0;
    blockAfter = beforePicker.length;
    await expect(replacement(opened, true)).resolves.toBeNull();
    expect(requests).toEqual(beforePicker);
  },
);

it("stops review evidence after TLS settings change", async () => {
  const beforeEvidence = [...closureGrant, reviewPath, receiptPath];
  blockAfter = beforeEvidence.length + 1;
  await expect(openApproval()).resolves.toBeNull();
  expect(requests.slice(0, beforeEvidence.length)).toEqual(beforeEvidence);
  expect(requests.slice(beforeEvidence.length)).toContain(authPath);
  expect(requests).toHaveLength(requestsAtDenial);
  expect(requests).not.toContain(obligationsPath);
  expect(requests).not.toContain(documentsPath);
});

it("withholds choices after an obligation or review changes", async () => {
  const authority = await closureAuthorityAtRender();
  afterPickerRead = () => {
    currentObligation = {
      ...obligation,
      revision: 2,
      updated_at: reviewedAt,
    };
  };
  await expect(
    withClosureSelection(displayed, authority, ({ controls }) =>
      readEvidenceDocuments(companyId, undefined, controls),
    ),
  ).rejects.toMatchObject({ code: "forbidden" });

  const opened = await openApproval();
  if (!opened) throw new Error("Missing approval review");
  afterPickerRead = () => {
    pending = false;
  };
  await expect(opened.loadVersions(documentId, "2")).resolves.toBeNull();
  expect(requests.at(-1)).toBe(receiptPath);
});

it("withholds approval choices after the active company changes", async () => {
  const opened = await openApproval();
  if (!opened) throw new Error("Missing approval review");
  requests.length = 0;
  afterPickerRead = () => {
    selectedCompanyId = id(9);
  };
  await expect(opened.loadDocuments(after)).resolves.toBeNull();
  expect(requests).toEqual([
    ...approvalReceipt,
    ...vaultMetadata,
    ...runSession,
  ]);
});

it("blocks choices after the administrator membership changes", async () => {
  const opened = await openApproval();
  if (!opened) throw new Error("Missing approval review");
  requests.length = 0;
  membershipUpdatedAt = reviewedAt;
  await expect(opened.loadDocuments(after)).resolves.toBeNull();
  expect(requests).toEqual(closureGrant);
});

it("requires the original company and closure authority", async () => {
  const authority = await closureAuthorityAtRender();
  requests.length = 0;
  const read = vi.fn(async () => null);
  await expect(
    withClosureSelection({ ...displayed, companyId: id(9) }, authority, read),
  ).rejects.toMatchObject({ code: "forbidden" });
  membershipUpdatedAt = reviewedAt;
  await expect(
    withClosureSelection(displayed, authority, read),
  ).rejects.toMatchObject({ code: "forbidden" });
  expect(read).not.toHaveBeenCalled();
  expect(requests).toEqual([...closureGrant, ...closureGrant]);
});

it.each(pickerModes)(
  "preserves the ordinary Compliance $name picker",
  async ({ read, expectedId }) => {
    verifiedFetch = false;
    const expected = { items: [{ id: expectedId }] };
    await expect(read()).resolves.toMatchObject(expected);
    expect(requests).toEqual([
      ...vaultSession,
      membershipPath,
      ...vaultMetadata,
    ]);
  },
);
