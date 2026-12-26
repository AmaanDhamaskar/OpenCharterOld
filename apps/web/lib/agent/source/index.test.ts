import {
  agentRunRequestSchema,
  type AgentWireRequest,
  type WorkspaceScope,
} from "@opencharter/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Command, Result } from "../evidence/contracts.ts";
import { readAssistantSource } from "./index.ts";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  ledger: vi.fn(),
  version: vi.fn(),
  review: vi.fn(),
  obligation: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../../auth/config.ts", () => ({
  supabaseConfig: () => ({ url: "https://supabase.example", key: "test-key" }),
}));
vi.mock("../../auth/session.ts", () => ({
  getEquityWorkerSession: mocks.session,
}));
vi.mock("@opencharter/core/server/agent-verified-fetch", () => ({
  createAgentSupabaseFetch: () => (input: URL, init: RequestInit) =>
    fetch(input, { ...init, redirect: "error" }),
}));
vi.mock("../evidence/ledger.ts", () => ({ readSelectedLedger: mocks.ledger }));
vi.mock("../../vault/listing.ts", () => ({ getVaultVersion: mocks.version }));
vi.mock(import("../../vault/index.ts"), async (original) => ({
  ...(await original()),
  vaultJson: mocks.review,
}));
vi.mock("../../compliance/operations.ts", () => ({
  getObligation: mocks.obligation,
}));

const id = (n: number) =>
  "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const [
  companyId,
  userId,
  membershipId,
  runId,
  requestId,
  obligationId,
  documentId,
  versionId,
  rowId,
] = Array.from({ length: 9 }, (_, i) => id(i + 1));
const timestamp = "2026-12-01T00:00:00.000001Z";
const bearer = "Bearer synthetic-source-test-session";
const title = '<img src=x onerror="alert(1)"> javascript:alert(1)';
const session = {
  status: "authorized",
  bearer,
  companyId,
  verified: { user: { id: userId } },
};
const grant = {
  company_id: companyId,
  user_id: userId,
  id: membershipId,
  updated_at: timestamp,
  role: "member",
  workspace_scopes: ["equity", "compliance"],
};
let memberships: unknown;
let databaseSessionNotAfter: number;
const requestGrant = vi.fn(async (url: URL, init: RequestInit) => {
  expect(url.pathname).toBe("/rest/v1/memberships");
  expect(url.searchParams.get("company_id")).toBe("eq." + companyId);
  expect(url.searchParams.get("user_id")).toBe("eq." + userId);
  expect(init.headers).toMatchObject({ Authorization: bearer });
  return Response.json(memberships);
});
const obligationRun = {
  run_id: runId,
  workspace_scope: "compliance",
  task: "compliance_obligations",
  status: "succeeded",
  created_at: timestamp,
};
const requestRun = vi.fn(async (url: URL, init: RequestInit) => {
  expect(url.pathname).toBe("/rest/v1/rpc/read_agent_run");
  expect(init.method).toBe("POST");
  expect(init.headers).toMatchObject({ Authorization: bearer });
  expect(init.cache).toBe("no-store");
  const scope = JSON.parse(String(init.body));
  expect(scope).toMatchObject({
    p_company_id: companyId,
    p_actor_id: userId,
    p_membership_id: membershipId,
    p_membership_updated_at: timestamp,
    p_run_id: runId,
  });
  if (Date.now() >= databaseSessionNotAfter)
    return new Response(null, { status: 403 });
  return Response.json([
    {
      ...obligationRun,
      workspace_scope: scope.p_workspace_scope,
      task: scope.p_task,
      status: scope.p_task === "compliance_close" ? "running" : "succeeded",
    },
  ]);
});

function released(workspace: WorkspaceScope, command: Command, result: Result) {
  const request: AgentWireRequest = {
    version: 1,
    binding: {
      requestId,
      runId,
      run: agentRunRequestSchema.parse({
        kind: "interactive",
        companyId,
        userId,
        membershipId,
        membershipUpdatedAt: timestamp,
        workspace,
        task: command.task,
      }),
    },
    command,
  };
  return { request, result, bearer };
}

const obligation = { kind: "obligation", obligationId, revision: 3 } as const;
const obligationRow = {
  company_id: companyId,
  id: obligationId,
  revision: 3,
  title,
  due_on: "2026-12-31",
  status: "open",
  rule_reference: "Fictional reference",
} as const;
const obligationResult = released(
  "compliance",
  { task: "compliance_obligations", question: "Which obligations are due?" },
  {
    kind: "obligations_answer",
    obligations: [
      {
        obligationId,
        revision: 3,
        title,
        dueOn: obligationRow.due_on,
        status: "open",
      },
    ],
  },
);

const exactVersion = {
  kind: "document_version",
  documentId,
  versionId,
} as const;
const closure = {
  obligationId,
  obligationRevision: 3,
  evidence: { document_id: documentId, document_version_id: versionId },
} as const;
const proposalResult = released(
  "compliance",
  { task: "compliance_close", ...closure },
  {
    kind: "pending_action",
    actionId: id(10),
    effect: "close_obligation",
    proposedAt: timestamp,
    expiresAt: "2026-12-02T00:00:00.000001Z",
    ...closure,
  },
);
const currentVersion = {
  document: {
    id: documentId,
    company_id: companyId,
    workspace_scope: "compliance",
    title,
    privileged: false,
    head: { id: versionId },
  },
  version: {
    id: versionId,
    company_id: companyId,
    document_id: documentId,
    version_number: 2,
    media_type: "application/pdf",
  },
};

const span = {
  kind: "document_span",
  documentId,
  versionId,
  page: 17,
  start: 2,
  end: 4,
} as const;
const vaultResult = released(
  "compliance",
  {
    task: "vault_read",
    question: "Find the fictional evidence",
    output: "answer",
  },
  {
    kind: "vault_answer",
    vault: {
      original: [
        {
          documentId,
          versionId,
          page: 17,
          start: 2,
          end: 4,
          title,
          quote: "🦉",
        },
      ],
      reviewed: [],
    },
  },
);
const page = {
  status: "ready",
  companyId,
  userId,
  documentId,
  versionId,
  page: 17,
  pageCount: 17,
  isCurrent: true,
  hasPdf: true,
  pageText: "ab🦉cd",
  proposalCount: 0,
  proposals: [],
  decisions: [],
};

const line = {
  kind: "ledger_line",
  revision: "3",
  asOf: "2026-12-31",
  rowId,
  ocfId: "\u00a0",
  postedRevision: "2",
  position: 4,
} as const;
const ledgerResult = released(
  "equity",
  {
    task: "equity_cap_table",
    revision: line.revision,
    asOf: line.asOf,
    question: { kind: "outstanding" },
    output: "answer",
  },
  {
    kind: "ledger_answer",
    ledger: {
      question: { kind: "outstanding" },
      value: { unit: "shares", shares: "9175000" },
      evidence: {
        companyId,
        revision: line.revision,
        asOf: line.asOf,
        lines: [
          {
            rowId,
            ocfId: line.ocfId,
            postedRevision: line.postedRevision,
            position: line.position,
            objectType: "TX_STOCK_ISSUANCE",
            kind: "answer",
          },
        ],
      },
    },
  },
);
const posting = {
  company_id: companyId,
  id: rowId,
  ocf_id: line.ocfId,
  ledger_revision: line.postedRevision,
  position: line.position,
  object_type: "TX_STOCK_ISSUANCE",
  payload: {
    id: line.ocfId,
    object_type: "TX_STOCK_ISSUANCE",
    quantity: "9007199254740993",
  },
};
const snapshot = { companyId, revision: line.revision, objects: [posting] };
function open(context: ReturnType<typeof released>, locator: unknown) {
  return readAssistantSource(context, locator, new AbortController().signal);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", (url: URL, init: RequestInit) =>
    url.pathname === "/rest/v1/memberships"
      ? requestGrant(url, init)
      : requestRun(url, init),
  );
  memberships = [grant];
  databaseSessionNotAfter = Date.now() + 60_000;
  mocks.session.mockResolvedValue({ ...session, expiry: Date.now() + 60_000 });
  mocks.obligation.mockResolvedValue(obligationRow);
  mocks.version.mockResolvedValue(currentVersion);
  mocks.review.mockResolvedValue(page);
  mocks.ledger.mockResolvedValue({ snapshot });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("reads the exact ledger posting through T115", async () => {
  await expect(open(ledgerResult, line)).resolves.toEqual({
    ...line,
    objectType: posting.object_type,
    payload: JSON.stringify(posting.payload, null, 2),
  });
  expect(mocks.ledger).toHaveBeenCalledWith(
    ledgerResult.request.binding.run,
    ledgerResult.request.command,
    bearer,
    expect.any(AbortSignal),
  );
  expect(requestGrant).toHaveBeenCalledTimes(2);
  expect(requestRun).toHaveBeenCalledTimes(2);
  const { run } = ledgerResult.request.binding;
  for (const [, { body }] of requestRun.mock.calls) {
    expect(JSON.parse(String(body))).toEqual({
      p_company_id: run.companyId,
      p_actor_id: run.userId,
      p_membership_id: run.membershipId,
      p_membership_updated_at: run.membershipUpdatedAt,
      p_workspace_scope: run.workspace,
      p_task: run.task,
      p_run_id: runId,
    });
  }

  for (const forged of [
    { revision: "4" },
    { asOf: "2026-12-30" },
    { rowId: id(91) },
    { ocfId: " " },
    { postedRevision: "1" },
    { position: 5 },
    { workspace: "legal" },
    { href: "javascript:alert(1)" },
  ]) {
    await expect(
      open(ledgerResult, { ...line, ...forged }),
    ).resolves.toBeNull();
  }
  expect(mocks.ledger).toHaveBeenCalledTimes(1);

  mocks.ledger.mockResolvedValueOnce({
    snapshot: { ...snapshot, revision: "4" },
  });
  await expect(open(ledgerResult, line)).resolves.toBeNull();
  mocks.ledger.mockResolvedValueOnce({
    snapshot: { ...snapshot, objects: [{ ...posting, position: 5 }] },
  });
  await expect(open(ledgerResult, line)).resolves.toBeNull();
});

it("shows the exact obligation revision from the current company", async () => {
  await expect(open(obligationResult, obligation)).resolves.toEqual({
    ...obligation,
    title,
    dueOn: obligationRow.due_on,
    status: "open",
    ruleReference: obligationRow.rule_reference,
  });
  expect(mocks.obligation).toHaveBeenCalledWith(
    { obligationId },
    expect.objectContaining({ companyId, userId, bearer }),
  );
  for (const mismatch of [
    { revision: 4 },
    { company_id: id(91) },
    { id: id(91) },
  ]) {
    mocks.obligation.mockResolvedValueOnce({ ...obligationRow, ...mismatch });
    await expect(open(obligationResult, obligation)).resolves.toBeNull();
  }
});

it("opens the pinned proposal version in Vault", async () => {
  await expect(open(proposalResult, exactVersion)).resolves.toEqual({
    ...exactVersion,
    title,
    versionNumber: 2,
    href: `/compliance/vault/${documentId}/versions/${versionId}`,
  });
  expect(mocks.version).toHaveBeenCalledWith(
    {
      documentId,
      versionId,
      workspaceScope: "compliance",
      expectedCompanyId: companyId,
    },
    expect.objectContaining({ expectedUserId: userId, expectedBearer: bearer }),
  );
  for (const forged of [{ documentId: id(91) }, { versionId: id(91) }]) {
    await expect(
      open(proposalResult, { ...exactVersion, ...forged }),
    ).resolves.toBeNull();
  }
  expect(mocks.version).toHaveBeenCalledTimes(1);
  mocks.version.mockResolvedValueOnce({
    ...currentVersion,
    version: { ...currentVersion.version, document_id: id(91) },
  });
  await expect(open(proposalResult, exactVersion)).resolves.toBeNull();
  mocks.version.mockResolvedValueOnce({
    ...currentVersion,
    document: { ...currentVersion.document, privileged: true },
  });
  await expect(open(proposalResult, exactVersion)).resolves.toBeNull();
  expect(mocks.review).not.toHaveBeenCalled();
});

it("opens the exact UTF-16 passage through audited review", async () => {
  await expect(open(vaultResult, span)).resolves.toEqual({
    ...span,
    title,
    versionNumber: 2,
    quote: "🦉",
  });
  expect(mocks.review.mock.calls[0][1]).toEqual({
    documentId,
    versionId,
    page: 17,
    currentOnly: true,
  });
  for (const forged of [{ page: 16 }, { start: 3 }, { end: 3 }, { end: 1 }]) {
    await expect(open(vaultResult, { ...span, ...forged })).resolves.toBeNull();
  }
  expect(mocks.review).toHaveBeenCalledTimes(1);

  for (const mismatch of [
    { pageText: "abxxcd" },
    { pageText: "ab" },
    { page: 16 },
    { isCurrent: false },
  ]) {
    mocks.review.mockResolvedValueOnce({ ...page, ...mismatch });
    await expect(open(vaultResult, span)).resolves.toBeNull();
  }
  mocks.version.mockResolvedValueOnce(currentVersion).mockResolvedValueOnce({
    ...currentVersion,
    document: { ...currentVersion.document, head: { id: id(91) } },
  });
  await expect(open(vaultResult, span)).resolves.toBeNull();
});

it.each([
  [ledgerResult, line],
  [proposalResult, exactVersion],
  [vaultResult, span],
  [obligationResult, obligation],
] as const)(
  "denies citations after session, company or grant changes",
  async (context, locator) => {
    memberships = [];
    await expect(open(context, locator)).resolves.toBeNull();
    memberships = [{ ...grant, updated_at: "2026-12-01T00:00:00.000002Z" }];
    await expect(open(context, locator)).resolves.toBeNull();

    memberships = [grant];
    for (const change of [
      { companyId: id(91) },
      { verified: { user: { id: id(91) } } },
      { bearer: "Bearer other-synthetic-session" },
      { status: "unauthenticated" },
    ]) {
      mocks.session.mockResolvedValueOnce({
        ...session,
        expiry: Date.now() + 60_000,
        ...change,
      });
      await expect(open(context, locator)).resolves.toBeNull();
    }
    expect(mocks.ledger).not.toHaveBeenCalled();
    expect(mocks.obligation).not.toHaveBeenCalled();
    expect(mocks.version).not.toHaveBeenCalled();
    expect(mocks.review).not.toHaveBeenCalled();
  },
);

it.each(["before", "during"] as const)(
  "denies the source when the database session expires %s the read",
  async (timing) => {
    if (timing === "before") {
      databaseSessionNotAfter = Date.now();
    } else {
      mocks.obligation.mockImplementationOnce(async () => {
        expect(requestRun).toHaveBeenCalledTimes(1);
        databaseSessionNotAfter = Date.now();
        return obligationRow;
      });
    }

    await expect(open(obligationResult, obligation)).resolves.toBeNull();
    const reads = timing === "before" ? 0 : 1;
    expect(mocks.obligation).toHaveBeenCalledTimes(reads);
    expect(requestGrant).toHaveBeenCalledTimes(reads + 1);
    expect(requestRun).toHaveBeenCalledTimes(reads + 1);
  },
);

it.each([
  { run_id: id(91) },
  { workspace_scope: "legal" },
  { task: "vault_read" },
  { status: "queued" },
  { status: "running" },
  { status: "failed" },
  { status: "cancelled" },
])("denies a mismatched or unreleased run %o", async (change) => {
  requestRun.mockResolvedValueOnce(
    Response.json([{ ...obligationRun, ...change }]),
  );
  await expect(open(obligationResult, obligation)).resolves.toBeNull();
  expect(requestRun).toHaveBeenCalledTimes(1);
  expect(mocks.obligation).not.toHaveBeenCalled();
});

it.each([
  { created_at: "2026-12-01T00:00:00.000002Z" },
  { status: "cancelled" },
])("discards the source after the run receipt changes %o", async (change) => {
  mocks.obligation.mockImplementationOnce(async () => {
    requestRun.mockResolvedValueOnce(
      Response.json([{ ...obligationRun, ...change }]),
    );
    return obligationRow;
  });
  await expect(open(obligationResult, obligation)).resolves.toBeNull();
  expect(mocks.obligation).toHaveBeenCalledTimes(1);
  expect(requestRun).toHaveBeenCalledTimes(2);
});

it("discards evidence after revocation or cancellation", async () => {
  mocks.obligation.mockImplementationOnce(async () => {
    memberships = [];
    return obligationRow;
  });
  await expect(open(obligationResult, obligation)).resolves.toBeNull();

  memberships = [grant];
  const cancel = new AbortController();
  mocks.obligation.mockImplementationOnce(async () => {
    cancel.abort();
    return obligationRow;
  });
  await expect(
    readAssistantSource(obligationResult, obligation, cancel.signal),
  ).resolves.toBeNull();
});
