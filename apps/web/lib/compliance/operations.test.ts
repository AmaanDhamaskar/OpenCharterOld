import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getVaultSession } from "../auth/session";
import { getComplianceAccess } from "./access";
import {
  closeObligation,
  getObligation,
  getObligationOwnerChoices,
  listObligations,
  resolveObligationEvidence,
  saveObligation,
} from "./operations";

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getVaultSession: vi.fn() }));

const upstream = vi.fn<typeof fetch>();
const verified = vi.mocked(getVaultSession);
const id = (last: string) =>
  `10000000-0000-4000-8000-${last.padStart(12, "0")}`;
const companyId = id("1");
const userId = id("a");
const ownerId = id("b");
const otherCompany = id("c");
const otherUser = id("d");
const obligationId = id("2a");
const documentId = id("3");
const versionId = id("4");
const headId = id("5");
const bearer = "Bearer synthetic.verified.session";
const created = "2026-12-13T15:20:00.12345+00:00";
const updated = "2026-12-13T15:20:00.123451+00:00";
const fields = {
  title: "Review fictional records",
  kind: "deadline",
  cadence: null,
  due_on: "2027-02-28",
  owner_id: userId,
  rule_reference: "Example rule A",
  source_citation: "Example handbook, page 1",
  last_reviewed_on: "2026-12-13",
};
const row = {
  ...fields,
  id: obligationId,
  company_id: companyId,
  status: "open",
  source_type: "manual",
  evidence_document_id: null,
  evidence_document_version_id: null,
  completed_at: null,
  completed_by: null,
  revision: 1,
  created_at: created,
  updated_at: created,
  created_by: userId,
};
const closed = {
  ...row,
  owner_id: ownerId,
  status: "completed",
  evidence_document_id: documentId,
  evidence_document_version_id: versionId,
  completed_at: updated,
  completed_by: userId,
  revision: 2,
  updated_at: updated,
};
const target = { companyId, obligationId, revision: 1 };
const evidence = { documentId, versionId };
const selection = { obligationId };
const actorMembership = {
  company_id: companyId,
  user_id: userId,
  role: "member",
  workspace_scopes: ["compliance"],
};

const version = {
  id: versionId,
  document_id: documentId,
  company_id: companyId,
  version_number: 1,
};
const document = {
  id: documentId,
  company_id: companyId,
  title: "Fictional receipt",
  folder: "compliance",
  workspace_scope: "compliance",
  privileged: false,
  metadata_revision: 2,
  created_at: created,
  updated_at: updated,
  tags: [],
  head: [{ ...version, id: headId, version_number: 2 }],
  versions: [
    {
      ...version,
      media_type: "application/pdf",
      size_bytes: 18,
      created_at: created,
      created_by: userId,
    },
  ],
};

function respond(data: unknown, status = 200) {
  upstream.mockResolvedValueOnce(Response.json(data, { status }));
}

function membership(
  role = "member",
  workspace_scopes = ["compliance"],
  actorId = userId,
) {
  respond([
    { company_id: companyId, user_id: actorId, role, workspace_scopes },
  ]);
}

function call(index: number, resource: string, method = "GET") {
  const [url, init] = upstream.mock.calls[index];
  expect(url).toMatchObject({
    origin: "https://fixture.invalid",
    pathname: `/rest/v1/${resource}`,
  });
  expect(init).toMatchObject({
    cache: "no-store",
    redirect: "error",
    headers: {
      Authorization: bearer,
      Prefer: "timezone=UTC",
      "Cache-Control": "no-store",
      apikey: "synthetic-public-key",
    },
  });
  expect(init?.method ?? "GET").toBe(method);
  return {
    params: (url as URL).searchParams,
    body: init?.body ? (JSON.parse(init.body as string) as unknown) : undefined,
  };
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-public-key");
  vi.stubGlobal("fetch", upstream);
  verified.mockResolvedValue({
    status: "authorized",
    companyId,
    userId,
    bearer,
    expiry: Date.now() + 30_000,
  });
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("requires a live verified default company and checks Compliance on every call", async () => {
  verified
    .mockResolvedValueOnce({ status: "unauthenticated" })
    .mockResolvedValueOnce({ status: "forbidden" });
  await expect(getComplianceAccess()).rejects.toMatchObject({
    code: "unauthenticated",
  });
  await expect(getComplianceAccess()).rejects.toMatchObject({
    code: "forbidden",
  });
  expect(upstream).not.toHaveBeenCalled();
  membership("admin", []);
  await expect(getComplianceAccess()).resolves.toEqual({
    companyId,
    userId,
    role: "admin",
  });
  expect(Object.fromEntries(call(0, "memberships").params)).toMatchObject({
    company_id: `eq.${companyId}`,
    user_id: `eq.${userId}`,
  });
  membership("finance", ["compliance"]);
  await expect(getComplianceAccess()).resolves.toMatchObject({
    role: "finance",
  });
  membership("finance", ["equity"]);
  await expect(getObligation(selection)).rejects.toMatchObject({
    code: "forbidden",
  });
  membership("counsel", ["legal"]);
  await expect(listObligations()).rejects.toMatchObject({ code: "forbidden" });
  respond([]);
  await expect(saveObligation({ companyId }, fields)).rejects.toMatchObject({
    code: "forbidden",
  });
  expect(verified).toHaveBeenCalledTimes(7);
  expect(upstream).toHaveBeenCalledTimes(5);
});

it("uses the same checked transport for membership and controlled obligation reads", async () => {
  const requestFetch = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json([actorMembership]))
    .mockResolvedValueOnce(Response.json([row]))
    .mockResolvedValueOnce(Response.json([actorMembership]))
    .mockResolvedValueOnce(Response.json([row]));
  const checkBeforeFetch = vi.fn();
  const controls = {
    companyId,
    userId,
    bearer,
    signal: new AbortController().signal,
    checkBeforeFetch,
    requestFetch,
  };

  await expect(getObligation(selection, controls)).resolves.toMatchObject({
    id: obligationId,
  });
  await expect(listObligations({}, controls)).resolves.toMatchObject({
    items: [{ id: obligationId }],
  });
  expect(verified).toHaveBeenCalledTimes(2);
  for (const [signal, check, transport] of verified.mock.calls) {
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(check).toBe(checkBeforeFetch);
    expect(transport).toBe(requestFetch);
  }
  const paths = requestFetch.mock.calls.map(([url]) => (url as URL).pathname);
  expect(paths).toEqual([
    "/rest/v1/memberships",
    "/rest/v1/obligations",
    "/rest/v1/memberships",
    "/rest/v1/obligations",
  ]);
  for (const [index, [url, options]] of requestFetch.mock.calls.entries()) {
    expect((url as URL).searchParams.get("company_id")).toBe(`eq.${companyId}`);
    expect(options).toMatchObject({
      cache: "no-store",
      redirect: "error",
      signal: verified.mock.calls[Math.floor(index / 2)][0],
      headers: { Authorization: bearer },
    });
    expect(checkBeforeFetch.mock.invocationCallOrder).toContain(
      requestFetch.mock.invocationCallOrder[index] - 1,
    );
  }
  expect(upstream).not.toHaveBeenCalled();
});

it.each([
  { phase: "membership", requests: 1 },
  { phase: "obligation", requests: 2 },
])(
  "withholds obligations if TLS becomes unsafe during the $phase read",
  async ({ phase, requests }) => {
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "1");
    const checkBeforeFetch = () => {
      if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
        throw new Error("Synthetic dispatch denied");
    };
    const requestFetch = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => {
        if (phase === "membership")
          vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
        return Response.json([actorMembership]);
      })
      .mockImplementationOnce(async () => {
        vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
        return Response.json([row]);
      });

    const controls = {
      companyId,
      userId,
      bearer,
      signal: new AbortController().signal,
      checkBeforeFetch,
      requestFetch,
    };
    await expect(listObligations({}, controls)).rejects.toMatchObject({
      code: "unavailable",
      message: "The obligation operation is unavailable.",
    });
    expect(requestFetch).toHaveBeenCalledTimes(requests);
    expect(upstream).not.toHaveBeenCalled();
  },
);

it("rejects a different membership identity or expired verified session before reading obligations", async () => {
  respond([
    {
      company_id: companyId,
      user_id: otherUser,
      role: "admin",
      workspace_scopes: [],
    },
  ]);
  await expect(getObligation(selection)).rejects.toMatchObject({
    code: "unavailable",
  });
  verified.mockResolvedValueOnce({
    status: "authorized",
    companyId,
    userId,
    bearer,
    expiry: Date.now() - 1,
  });
  await expect(getObligation(selection)).rejects.toMatchObject({
    code: "unauthenticated",
  });
  expect(upstream).toHaveBeenCalledTimes(1);
});

it("reads one current-company obligation with UTC microseconds and returns null for an invisible row", async () => {
  membership();
  respond([row]);
  await expect(
    getObligation({ obligationId: obligationId.toUpperCase() }),
  ).resolves.toEqual({
    ...row,
    created_at: "2026-12-13T15:20:00.123450Z",
    updated_at: "2026-12-13T15:20:00.123450Z",
  });
  expect(Object.fromEntries(call(1, "obligations").params)).toMatchObject({
    company_id: `eq.${companyId}`,
    id: `eq.${obligationId}`,
    limit: "2",
  });
  membership();
  respond([]);
  await expect(getObligation({ obligationId: id("6") })).resolves.toBeNull();
});

it.each([
  { id: id("6") },
  { company_id: otherCompany },
  { due_on: "2027-02-29" },
  { created_at: "2026-12-13T10:20:00.123450-05:00" },
  { updated_at: "2026-12-13T15:20:00.1234501Z" },
  { cadence: "monthly" },
  { source_type: "verified" },
  { source_citation: "first\nsecond" },
  { status: "completed" },
  { evidence_document_id: documentId },
  { revision: 0 },
  { unexpected: "extra" },
])("rejects a malformed exact row %#", async (patch) => {
  membership();
  respond([{ ...row, ...patch }]);
  await expect(getObligation(selection)).rejects.toMatchObject({
    code: "unavailable",
  });
});

it("uses bounded status-filtered paging ordered by civil date and ID", async () => {
  const tied = { ...row, id: id("2b") };
  membership();
  respond([row, tied]);
  const first = await listObligations({ limit: 1, status: "open" });
  expect(first).toMatchObject({
    items: [{ id: obligationId }],
    nextCursor: { id: obligationId, dueOn: row.due_on },
  });
  expect(Object.fromEntries(call(1, "obligations").params)).toMatchObject({
    company_id: `eq.${companyId}`,
    status: "eq.open",
    limit: "2",
    order: "due_on.asc,id.asc",
  });
  membership();
  respond([tied]);
  await expect(
    listObligations({
      limit: 1,
      status: "open",
      cursor: first.nextCursor ?? undefined,
    }),
  ).resolves.toMatchObject({ items: [{ id: tied.id }], nextCursor: null });
  expect(call(3, "obligations").params.get("or")).toBe(
    `(due_on.gt.${row.due_on},and(due_on.eq.${row.due_on},id.gt.${obligationId}))`,
  );
  membership();
  respond([]);
  await expect(listObligations()).resolves.toEqual({
    items: [],
    nextCursor: null,
  });
  expect(call(5, "obligations").params.get("limit")).toBe("21");
});

it.each([
  [row, row],
  [row, { ...row, id: id("0") }],
  [closed],
  [row, { ...row, id: id("2b"), company_id: otherCompany }],
])("rejects unsafe page rows %#", (...rows) => {
  membership();
  respond(rows);
  return expect(listObligations({ status: "open" })).rejects.toMatchObject({
    code: "unavailable",
  });
});

it("validates form and list inputs without permitting submitted action targets", async () => {
  for (const patch of [
    { due_on: "0000-01-01" },
    { due_on: "1900-02-29" },
    { last_reviewed_on: "2026-12-1" },
    { kind: "recurring" },
    { cadence: "daily" },
    { rule_reference: "\u00a0\u3000" },
    { title: "🙂".repeat(201) },
    { title: "invalid\u0085line" },
    { source_citation: "Broken \ud800" },
    { revision: 2 },
    { companyId: otherCompany },
    { obligationId },
  ]) {
    await expect(
      saveObligation(target, { ...fields, ...patch }),
    ).rejects.toMatchObject({ code: "invalid_request" });
  }
  for (const input of [
    { limit: 51 },
    { cursor: { dueOn: "0000-01-01", id: obligationId } },
    { status: "overdue" },
  ] as const) {
    await expect(
      listObligations(input as Parameters<typeof listObligations>[0]),
    ).rejects.toMatchObject({ code: "invalid_request" });
  }
  await expect(
    closeObligation(target, { ...evidence, workspaceScope: "legal" }),
  ).rejects.toMatchObject({ code: "invalid_request" });
  await expect(
    closeObligation({ ...target, revision: 0 }, evidence),
  ).rejects.toMatchObject({ code: "invalid_request" });
  expect(upstream).not.toHaveBeenCalled();
});

it("keeps owner labels admin-scoped and lets other members only choose themselves or retain the current owner", async () => {
  membership("admin", []);
  respond([
    {
      user_id: userId,
      email: "admin@example.invalid",
      role: "admin",
      workspace_scopes: [],
    },
    {
      user_id: ownerId,
      email: "finance@example.invalid",
      role: "finance",
      workspace_scopes: ["compliance"],
    },
    {
      user_id: otherUser,
      email: "legal@example.invalid",
      role: "counsel",
      workspace_scopes: ["legal"],
    },
  ]);
  respond([]);
  membership("admin", []);
  await expect(getObligationOwnerChoices()).resolves.toEqual([
    { userId, label: "You" },
    { userId: ownerId, label: "finance@example.invalid" },
  ]);
  expect(call(1, "rpc/list_company_membership_access", "POST").body).toEqual({
    p_company_id: companyId,
  });
  membership();
  await expect(getObligationOwnerChoices()).resolves.toEqual([
    { userId, label: "You" },
  ]);
  membership("finance");
  respond([{ ...row, owner_id: ownerId }]);
  await expect(getObligationOwnerChoices(target)).resolves.toEqual([
    { userId, label: "You" },
    { userId: ownerId, label: "Current owner" },
  ]);
  expect(upstream).toHaveBeenCalledTimes(7);
});

it("pages past the Data API cap with the actor and an eligible owner beyond the first 1,000 rows", async () => {
  const actorId = id("2001");
  const finalOwnerId = id("2000");
  const roster = [
    ...Array.from({ length: 1000 }, (_, index) => ({
      user_id: id((index + 0x100).toString(16)),
      email: `counsel-${index.toString().padStart(4, "0")}@example.invalid`,
      role: "counsel",
      workspace_scopes: ["legal"],
    })),
    {
      user_id: finalOwnerId,
      email: "finance@example.invalid",
      role: "finance",
      workspace_scopes: ["compliance"],
    },
    {
      user_id: actorId,
      email: "late-admin@example.invalid",
      role: "admin",
      workspace_scopes: [],
    },
  ];
  verified.mockResolvedValueOnce({
    status: "authorized",
    companyId,
    userId: actorId,
    bearer,
    expiry: Date.now() + 30_000,
  });
  membership("admin", [], actorId);
  const pageSize = 100;
  for (let offset = 0; offset < roster.length; offset += pageSize) {
    respond(roster.slice(offset, offset + pageSize));
  }
  respond([]);
  membership("admin", [], actorId);

  await expect(getObligationOwnerChoices()).resolves.toEqual([
    { userId: actorId, label: "You" },
    { userId: finalOwnerId, label: "finance@example.invalid" },
  ]);
  const pageCount = Math.ceil(roster.length / pageSize) + 1;
  for (let index = 0; index < pageCount; index++) {
    const { params, body } = call(
      index + 1,
      "rpc/list_company_membership_access",
      "POST",
    );
    const previous = roster[Math.min(index * pageSize, roster.length) - 1];
    expect(Object.fromEntries(params)).toEqual({
      select: "user_id,email,role,workspace_scopes",
      order: "user_id.asc",
      limit: String(pageSize),
      ...(previous && { user_id: `gt.${previous.user_id}` }),
    });
    expect(body).toEqual({ p_company_id: companyId });
  }
  for (const index of [0, pageCount + 1]) {
    expect(Object.fromEntries(call(index, "memberships").params)).toMatchObject(
      {
        company_id: `eq.${companyId}`,
        user_id: `eq.${actorId}`,
      },
    );
  }
  expect(upstream).toHaveBeenCalledTimes(pageCount + 2);
});

it("withholds owner choices when the displayed company is no longer current", async () => {
  membership("admin", []);
  await expect(
    getObligationOwnerChoices({ companyId: otherCompany }),
  ).rejects.toMatchObject({
    code: "not_found",
  });
  expect(upstream).toHaveBeenCalledTimes(1);
});

it("withholds the roster if the actor loses admin authority while paging", async () => {
  membership("admin", []);
  respond([
    {
      user_id: ownerId,
      email: "finance@example.invalid",
      role: "finance",
      workspace_scopes: ["compliance"],
    },
  ]);
  respond([]);
  membership();
  await expect(getObligationOwnerChoices()).rejects.toMatchObject({
    code: "forbidden",
  });
  expect(upstream).toHaveBeenCalledTimes(4);
});

it("rejects a roster page that repeats the previous cursor", async () => {
  const owner = {
    user_id: ownerId,
    email: null,
    role: "admin",
    workspace_scopes: [],
  };
  membership("admin", []);
  respond([owner]);
  respond([owner]);
  await expect(getObligationOwnerChoices()).rejects.toMatchObject({
    code: "unavailable",
  });
  expect(upstream).toHaveBeenCalledTimes(3);
});

it("creates a recurring obligation through the authorized RPC and preserves source text and precision", async () => {
  const submitted = {
    ...fields,
    title: "🙂".repeat(200),
    kind: "recurring",
    cadence: "quarterly",
    due_on: "0001-01-01",
    last_reviewed_on: "2000-02-29",
    source_citation: " Fictional handbook ",
  };
  membership("admin", []);
  respond({ ...row, ...submitted, owner_id: ownerId });
  await expect(
    saveObligation({ companyId }, { ...submitted, owner_id: ownerId }),
  ).resolves.toMatchObject({
    ...submitted,
    owner_id: ownerId,
    revision: 1,
    updated_at: "2026-12-13T15:20:00.123450Z",
  });
  expect(call(1, "rpc/save_obligation", "POST").body).toEqual({
    p_company_id: companyId,
    p_title: submitted.title,
    p_kind: "recurring",
    p_cadence: "quarterly",
    p_due_on: "0001-01-01",
    p_owner_id: ownerId,
    p_rule_reference: submitted.rule_reference,
    p_source_citation: submitted.source_citation,
    p_last_reviewed_on: "2000-02-29",
  });
});

it("edits only the bound revision, preserving the current owner and accepting a genuine no-op", async () => {
  const original = { ...row, owner_id: ownerId };
  const changes = {
    ...fields,
    owner_id: ownerId,
    title: "Edited fictional obligation",
  };
  const saved = { ...original, ...changes, revision: 2, updated_at: updated };
  membership();
  respond([original]);
  respond(saved);
  await expect(saveObligation(target, changes)).resolves.toMatchObject({
    ...changes,
    revision: 2,
    updated_at: "2026-12-13T15:20:00.123451Z",
  });
  expect(call(2, "rpc/save_obligation", "POST").body).toMatchObject({
    p_company_id: companyId,
    p_id: obligationId,
    p_expected_revision: 1,
    p_owner_id: ownerId,
  });
  membership();
  respond([saved]);
  respond(saved);
  await expect(
    saveObligation({ ...target, revision: 2 }, changes),
  ).resolves.toMatchObject({ revision: 2 });
});

it("denies forged companies, arbitrary owners, stale revisions and completed targets before any write", async () => {
  membership();
  await expect(
    saveObligation({ companyId: otherCompany }, fields),
  ).rejects.toMatchObject({ code: "not_found" });
  membership();
  await expect(
    closeObligation({ ...target, companyId: otherCompany }, evidence),
  ).rejects.toMatchObject({ code: "not_found" });
  membership();
  respond([row]);
  await expect(
    saveObligation(target, { ...fields, owner_id: otherUser }),
  ).rejects.toMatchObject({ code: "owner_unavailable" });
  membership();
  respond([row]);
  await expect(
    saveObligation({ ...target, revision: 2 }, fields),
  ).rejects.toMatchObject({ code: "conflict" });
  membership();
  respond([closed]);
  await expect(
    closeObligation({ ...target, revision: 2 }, evidence),
  ).rejects.toMatchObject({ code: "conflict" });
  membership();
  respond([]);
  await expect(
    saveObligation({ ...target, obligationId: id("9") }, fields),
  ).rejects.toMatchObject({ code: "conflict" });
  expect(
    upstream.mock.calls.every(
      ([url]) => !(url as URL).pathname.includes("/rpc/"),
    ),
  ).toBe(true);
});

it("closes with an exact historical version even when the owner has left, and resolves that same evidence later", async () => {
  membership();
  respond([{ ...row, owner_id: ownerId }]);
  respond([document]);
  respond(closed);
  await expect(closeObligation(target, evidence)).resolves.toMatchObject({
    owner_id: ownerId,
    status: "completed",
    revision: 2,
    completed_at: "2026-12-13T15:20:00.123451Z",
  });
  const { params } = call(2, "documents");
  expect(Object.fromEntries(params)).toMatchObject({
    company_id: `eq.${companyId}`,
    id: `eq.${documentId}`,
    workspace_scope: "eq.compliance",
    "versions.id": `eq.${versionId}`,
    "versions.company_id": `eq.${companyId}`,
    "versions.document_id": `eq.${documentId}`,
  });
  expect(params.get("select")).not.toMatch(/ciphertext|content/u);
  expect(call(3, "rpc/close_obligation", "POST").body).toEqual({
    p_company_id: companyId,
    p_id: obligationId,
    p_expected_revision: 1,
    p_evidence_document_id: documentId,
    p_evidence_document_version_id: versionId,
  });
  membership();
  respond([closed]);
  respond([document]);
  await expect(resolveObligationEvidence(selection)).resolves.toEqual({
    ...evidence,
    title: document.title,
    versionNumber: 1,
  });
  membership();
  respond([closed]);
  respond([]);
  await expect(resolveObligationEvidence(selection)).resolves.toBeNull();
});

it.each([
  [[], "evidence_unavailable"],
  [[{ ...document, workspace_scope: "record" }], "unavailable"],
  [[{ ...document, privileged: true }], "unavailable"],
  [[{ ...document, company_id: otherCompany }], "unavailable"],
  [
    [{ ...document, versions: [{ ...document.versions[0], id: headId }] }],
    "unavailable",
  ],
  [
    [
      {
        ...document,
        versions: [{ ...document.versions[0], document_id: otherUser }],
      },
    ],
    "unavailable",
  ],
] as const)(
  "rejects missing, cross-scope, privileged and mismatched evidence %#",
  async (lookup, code) => {
    membership();
    respond([row]);
    respond(lookup);
    await expect(closeObligation(target, evidence)).rejects.toMatchObject({
      code,
    });
    expect(upstream).toHaveBeenCalledTimes(3);
  },
);

it.each([
  { company_id: otherCompany },
  { evidence_document_version_id: headId },
  { owner_id: otherUser },
  { completed_by: otherUser },
  { id: otherUser },
  { revision: 3 },
])("rejects a mismatched close receipt %#", async (patch) => {
  membership();
  respond([{ ...row, owner_id: ownerId }]);
  respond([document]);
  respond({ ...closed, ...patch });
  await expect(closeObligation(target, evidence)).rejects.toMatchObject({
    code: "unavailable",
  });
});

it.each([
  { created_by: otherUser },
  { company_id: otherCompany },
  { title: "Changed receipt" },
])("rejects a mismatched save receipt %#", async (patch) => {
  membership();
  respond({ ...row, ...patch });
  await expect(saveObligation({ companyId }, fields)).rejects.toMatchObject({
    code: "unavailable",
  });
});

it.each([
  ["42501", "Compliance workspace access required", 403, "forbidden"],
  ["42501", "Obligation owner unavailable", 403, "owner_unavailable"],
  ["P0002", "Open obligation unavailable or changed", 500, "conflict"],
  ["P0002", "Unexpected internal diagnostic", 500, "unavailable"],
  ["22023", "Invalid obligation date", 400, "invalid_request"],
] as const)(
  "maps save RPC failures to safe errors after a successful read (%#)",
  async (code, message, status, safeCode) => {
    membership();
    respond([{ ...row, owner_id: ownerId }]);
    respond({ code, message, detail: "synthetic private diagnostic" }, status);
    const result = saveObligation(target, { ...fields, owner_id: ownerId });
    await expect(result).rejects.toMatchObject({
      name: "ObligationError",
      code: safeCode,
    });
    await expect(result).rejects.not.toThrow(
      /synthetic private diagnostic|Unexpected internal diagnostic/u,
    );
  },
);

it("maps evidence revoked between the preflight and close to safe feedback", async () => {
  membership();
  respond([row]);
  respond([document]);
  respond(
    { code: "P0002", message: "Compliance evidence version unavailable" },
    500,
  );
  await expect(closeObligation(target, evidence)).rejects.toMatchObject({
    code: "evidence_unavailable",
  });
});

it("suppresses session exceptions, malformed responses and network diagnostics", async () => {
  verified.mockRejectedValueOnce(
    new Error("synthetic private session diagnostic"),
  );
  await expect(getObligation(selection)).rejects.toThrow(
    "The obligation operation is unavailable.",
  );
  membership();
  upstream.mockResolvedValueOnce(
    new Response("synthetic private body", {
      headers: { "Content-Type": "application/json" },
    }),
  );
  await expect(getObligation(selection)).rejects.toThrow(
    "The obligation operation is unavailable.",
  );
  membership();
  upstream.mockRejectedValueOnce(
    new Error("synthetic private network diagnostic"),
  );
  await expect(getObligation(selection)).rejects.toThrow(
    "The obligation operation is unavailable.",
  );
});
