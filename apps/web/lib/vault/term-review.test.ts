import { reviewRequestSchema } from "@opencharter/core";
import { once } from "node:events";
import { createServer, type Server, type ServerResponse } from "node:http";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import { getVaultSession } from "../auth/session";
import {
  decideVaultTerm,
  readVaultTermReview,
  readVaultTermReviewForDisplay,
  recoverVaultTermDecision,
  type VaultTermReviewTarget,
} from "./term-review";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [], set: () => {} }),
}));
vi.mock("../auth/session", () => ({ getVaultSession: vi.fn() }));

const id = (suffix: string) =>
  `a0000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const companyId = id("1");
const userId = id("2");
const documentId = id("3");
const versionId = id("4");
const nextVersionId = id("5");
const otherId = id("6");
const decisionId = id("7");
const createdAt = "2026-12-13T10:29:31.123456Z";
const bearer = "Bearer synthetic.verified.reviewer";
const target = {
  companyId,
  userId,
  documentId,
  versionId,
  workspaceScope: "record",
} as const;
const form = {
  action: "correct",
  proposalIndex: 0,
  correction: "USD 9007199254740993.0500",
} as const;
const recorded = {
  action: form.action,
  proposalIndex: form.proposalIndex,
  decisionId,
  actorId: userId,
  createdAt,
  reviewedValue: form.correction,
};
const pageText = "Purchase Amount: USD 10.00";
const review = {
  companyId,
  userId,
  documentId,
  versionId,
  page: 2,
  status: "ready",
  pageCount: 2,
  proposalCount: 1,
  pageText,
  proposals: [
    {
      field: "amount",
      value: "USD 10.00",
      source: { page: 2, start: 17, end: 26, quote: "USD 10.00" },
    },
  ],
  decisions: [],
  hasPdf: true,
  isCurrent: true,
};
const v1 = {
  id: versionId,
  company_id: companyId,
  document_id: documentId,
  version_number: 1,
};
const v2 = { ...v1, id: nextVersionId, version_number: 2 };
const catalogRow = {
  id: documentId,
  company_id: companyId,
  workspace_scope: "record",
  privileged: false,
  title: "Fictional agreement",
  folder: "contracts",
  metadata_revision: 1,
  created_at: createdAt,
  updated_at: createdAt,
  tags: [],
  head: [v1],
  versions: [
    {
      ...v1,
      media_type: "application/pdf",
      size_bytes: 25,
      created_at: createdAt,
      created_by: userId,
    },
  ],
};
const membership = {
  company_id: companyId,
  user_id: userId,
  role: "member",
  workspace_scopes: ["record"],
};

type WorkerBody = {
  companyId: string;
  userId: string;
  operation: string;
  payload: Record<string, unknown>;
};

const auth = vi.mocked(getVaultSession);
const supabase = vi.fn<typeof fetch>();
const calls: {
  body: WorkerBody;
  authorized: boolean;
  cache: string | undefined;
}[] = [];
let workerOrigin: string;
let serve: (response: ServerResponse, body: WorkerBody) => void;
let catalogRows: unknown[];
let membershipRows: unknown[];

function responseJson(response: ServerResponse, data: unknown, status = 200) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json",
  });
  response.end(JSON.stringify(data));
}

function receipt({ payload }: WorkerBody) {
  return {
    companyId,
    documentId,
    versionId,
    decisionId,
    actorId: userId,
    proposalIndex: payload.proposalIndex,
    action: payload.action,
    submissionId: payload.submissionId,
  };
}

const worker = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as WorkerBody;
  calls.push({
    body,
    authorized: request.headers.authorization === bearer,
    cache: request.headers["cache-control"],
  });
  serve(response, body);
});

function session(
  identity: Partial<Pick<VaultTermReviewTarget, "companyId" | "userId">> = {},
) {
  return {
    status: "authorized",
    companyId,
    userId,
    bearer,
    expiry: Date.now() + 60_000,
    ...identity,
  } as const;
}

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Expected a loopback fixture");
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server) {
  server.close();
  server.closeAllConnections();
  await once(server, "close");
}

beforeAll(async () => {
  workerOrigin = await listen(worker);
});

beforeEach(() => {
  calls.length = 0;
  catalogRows = [catalogRow];
  membershipRows = [membership];
  vi.stubEnv("VAULT_WORKER_ORIGIN", workerOrigin);
  vi.stubEnv(
    "NEXT_PUBLIC_SUPABASE_URL",
    "https://fictional-review.example.test",
  );
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-public-key");
  vi.stubGlobal("fetch", supabase);
  auth.mockResolvedValue(session());
  supabase.mockImplementation(async (input) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === "/rest/v1/documents")
      return Response.json(catalogRows);
    if (url.pathname === "/rest/v1/memberships")
      return Response.json(membershipRows);
    throw new Error("Unexpected synthetic lookup");
  });
  serve = (response, body) =>
    responseJson(
      response,
      body.operation === "review" ? review : receipt(body),
    );
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(() => close(worker));

it("reads the exact historical version and page through the uncached scoped catalog and worker", async () => {
  catalogRows = [{ ...catalogRow, head: [v2] }];
  const historical = { ...review, isCurrent: false };
  serve = (response) => responseJson(response, historical);
  const displayed = {
    ...target,
    documentId: documentId.toUpperCase(),
    versionId: versionId.toUpperCase(),
  };
  await expect(readVaultTermReview(displayed, 2)).resolves.toEqual({
    ok: true,
    review: historical,
  });
  const [[url, options]] = supabase.mock.calls;
  expect(Object.fromEntries((url as URL).searchParams)).toMatchObject({
    company_id: `eq.${companyId}`,
    id: `eq.${documentId}`,
    workspace_scope: "eq.record",
    "versions.id": `eq.${versionId}`,
    "versions.document_id": `eq.${documentId}`,
    "versions.company_id": `eq.${companyId}`,
  });
  expect(options).toMatchObject({
    cache: "no-store",
    headers: { Authorization: bearer },
  });
  expect(calls).toEqual([
    {
      body: {
        companyId,
        userId,
        operation: "review",
        payload: { documentId, versionId, page: 2 },
      },
      authorized: true,
      cache: "no-store",
    },
  ]);
});

it("requests current-only review without falling back on an older worker", async () => {
  const checkBeforeFetch = vi.fn();
  const requestFetch = vi.fn<typeof fetch>();
  requestFetch.mockImplementation(async () => Response.json(catalogRows));
  const current = {
    expectedBearer: bearer,
    title: catalogRow.title,
    checkBeforeFetch,
    requestFetch,
  };
  await expect(
    readVaultTermReview(target, 2, undefined, current),
  ).resolves.toEqual({
    ok: true,
    review,
  });

  serve = (response, { payload }) => {
    const valid = reviewRequestSchema.safeParse(payload).success;
    responseJson(response, review, valid ? 200 : 400);
  };
  await expect(
    readVaultTermReview(target, 2, undefined, current),
  ).resolves.toEqual({
    ok: false,
    code: "invalid_request",
  });
  expect(calls.map(({ body }) => body.payload)).toEqual([
    { documentId, versionId, page: 2, currentOnly: true },
    { documentId, versionId, page: 2, currentOnly: true },
  ]);
  expect(calls.every(({ authorized }) => authorized)).toBe(true);
  expect(requestFetch).toHaveBeenCalledTimes(2);
  expect(supabase).not.toHaveBeenCalled();
  expect(auth).toHaveBeenCalledTimes(4);
  for (const [signal, check, transport] of auth.mock.calls) {
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(check).toBe(checkBeforeFetch);
    expect(transport).toBe(requestFetch);
  }
});

it.each([
  { phase: "catalog session", catalogRequests: 0, workerRequests: 0 },
  { phase: "worker session", catalogRequests: 1, workerRequests: 0 },
  { phase: "worker response", catalogRequests: 1, workerRequests: 1 },
])(
  "withholds the review if TLS becomes unsafe during the $phase",
  async ({ phase, catalogRequests, workerRequests }) => {
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "1");
    const checkBeforeFetch = () => {
      if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
        throw new Error("Synthetic dispatch denied");
    };
    const requestFetch = vi.fn<typeof fetch>();
    requestFetch.mockImplementation(async () => Response.json(catalogRows));

    if (phase === "worker response") {
      serve = (response) => {
        vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
        responseJson(response, review);
      };
    } else {
      if (phase === "worker session") auth.mockResolvedValueOnce(session());
      auth.mockImplementationOnce(async () => {
        vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
        return session();
      });
    }

    await expect(
      readVaultTermReview(target, 2, undefined, {
        expectedBearer: bearer,
        title: catalogRow.title,
        checkBeforeFetch,
        requestFetch,
      }),
    ).resolves.toEqual({ ok: false, code: "unavailable" });
    expect(requestFetch).toHaveBeenCalledTimes(catalogRequests);
    expect(supabase).not.toHaveBeenCalled();
    expect(calls).toHaveLength(workerRequests);
  },
);

it("rejects a historical page returned for a current-only review", async () => {
  serve = (response) => responseJson(response, { ...review, isCurrent: false });
  await expect(
    readVaultTermReview(target, 2, undefined, {
      expectedBearer: bearer,
      title: catalogRow.title,
    }),
  ).resolves.toEqual({ ok: false, code: "unavailable" });
});

it("returns authorized extraction states without inventing content", async () => {
  const queued = {
    ...review,
    status: "queued",
    pageCount: null,
    proposalCount: null,
    pageText: null,
    proposals: [],
    hasPdf: false,
  };
  serve = (response) => responseJson(response, queued);
  await expect(readVaultTermReview(target, 2)).resolves.toEqual({
    ok: true,
    review: queued,
  });
});

it("keeps readable provenance and recalculates decision capability from each live Equity membership", async () => {
  const equity = { ...target, workspaceScope: "equity" } as const;
  catalogRows = [{ ...catalogRow, workspace_scope: "equity" }];
  for (const [role, canWrite] of [
    ["member", true],
    ["finance", false],
    ["member", true],
  ] as const) {
    membershipRows = [{ ...membership, role, workspace_scopes: ["equity"] }];
    await expect(readVaultTermReviewForDisplay(equity, 2)).resolves.toEqual({
      ok: true,
      review,
      canWrite,
    });
  }
  expect(calls.map(({ body }) => body.operation)).toEqual([
    "review",
    "review",
    "review",
  ]);
});

it.each(["companyId", "userId", "documentId", "versionId", "page"] as const)(
  "rejects a structurally valid review with a mismatched %s",
  async (field) => {
    serve = (response) =>
      responseJson(response, {
        ...review,
        [field]: field === "page" ? 1 : otherId,
      });
    await expect(readVaultTermReview(target, 2)).resolves.toEqual({
      ok: false,
      code: "unavailable",
    });
    expect(calls).toHaveLength(1);
  },
);

it.each([
  { internal: "synthetic diagnostic" },
  { pageText: "The proposal no longer matches this text" },
  { status: "queued" },
])("rejects malformed review content (%j)", async (changed) => {
  serve = (response) => responseJson(response, { ...review, ...changed });
  await expect(readVaultTermReview(target, 2)).resolves.toEqual({
    ok: false,
    code: "unavailable",
  });
});

it("rejects browser-supplied identity, target, correlation IDs and invalid decisions before I/O", async () => {
  for (const submitted of [
    { ...form, submissionId: otherId },
    { ...form, userId: otherId },
    { ...form, documentId: otherId },
    { ...form, proposalIndex: 128 },
    { ...form, correction: " \u200b" },
    { ...form, action: "confirm" },
    { action: "correct", proposalIndex: 0 },
  ]) {
    await expect(decideVaultTerm(target, submitted)).resolves.toEqual({
      ok: false,
      code: "invalid_request",
    });
  }
  await expect(readVaultTermReview(target, "2")).resolves.toEqual({
    ok: false,
    code: "invalid_request",
  });
  await expect(
    readVaultTermReview({ ...target, versionId: "missing" }, 2),
  ).resolves.toEqual({ ok: false, code: "invalid_request" });
  expect(auth).not.toHaveBeenCalled();
  expect(supabase).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
});

it("denies a missing session and a resource hidden by RLS", async () => {
  auth.mockResolvedValueOnce({ status: "unauthenticated" });
  await expect(readVaultTermReview(target, 2)).resolves.toEqual({
    ok: false,
    code: "unauthenticated",
  });
  catalogRows = [];
  await expect(readVaultTermReview(target, 2)).resolves.toEqual({
    ok: false,
    code: "not_found",
  });
  await expect(decideVaultTerm(target, form)).resolves.toEqual({
    ok: false,
    code: "not_found",
  });
  expect(calls).toEqual([]);
});

it("rejects privilege and mismatched catalog scope or exact version", async () => {
  catalogRows = [{ ...catalogRow, workspace_scope: "legal", privileged: true }];
  const legal = { ...target, workspaceScope: "legal" } as const;
  await expect(readVaultTermReview(legal, 2)).resolves.toEqual({
    ok: false,
    code: "not_found",
  });
  await expect(decideVaultTerm(legal, form)).resolves.toEqual({
    ok: false,
    code: "not_found",
  });
  await expect(readVaultTermReview(target, 2)).resolves.toEqual({
    ok: false,
    code: "unavailable",
  });
  catalogRows = [
    {
      ...catalogRow,
      head: [v2],
      versions: [{ ...catalogRow.versions[0], ...v2 }],
    },
  ];
  await expect(decideVaultTerm(target, form)).resolves.toEqual({
    ok: false,
    code: "unavailable",
  });
  expect(calls).toEqual([]);
});

it.each(["companyId", "userId"] as const)(
  "rejects a changed %s both before selection and before dispatch",
  async (field) => {
    const changed = session({ [field]: otherId });
    auth.mockResolvedValueOnce(changed);
    await expect(decideVaultTerm(target, form)).resolves.toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(supabase).not.toHaveBeenCalled();

    auth.mockResolvedValueOnce(session()).mockResolvedValueOnce(changed);
    await expect(readVaultTermReview(target, 2)).resolves.toEqual({
      ok: false,
      code: "forbidden",
    });

    auth.mockResolvedValueOnce(session()).mockResolvedValueOnce(changed);
    await expect(decideVaultTerm(target, form)).resolves.toEqual({
      ok: false,
      code: "forbidden",
    });

    auth
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(changed);
    await expect(decideVaultTerm(target, form)).resolves.toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(calls).toEqual([]);
  },
);

it.each([
  { workspaceScope: "record", rows: [], code: "forbidden" },
  {
    workspaceScope: "record",
    rows: [{ ...membership, user_id: otherId }],
    code: "unavailable",
  },
  {
    workspaceScope: "record",
    rows: [{ ...membership, company_id: otherId }],
    code: "unavailable",
  },
  {
    workspaceScope: "record",
    rows: [{ ...membership, workspace_scopes: [] }],
    code: "forbidden",
  },
  {
    workspaceScope: "equity",
    rows: [{ ...membership, role: "counsel", workspace_scopes: ["equity"] }],
    code: "forbidden",
  },
  {
    workspaceScope: "equity",
    rows: [{ ...membership, role: "finance", workspace_scopes: ["equity"] }],
    code: "forbidden",
  },
] as const)(
  "enforces the fresh membership write rule on $workspaceScope ($code)",
  async ({ workspaceScope, rows, code }) => {
    membershipRows = [...rows];
    catalogRows = [{ ...catalogRow, workspace_scope: workspaceScope }];
    await expect(
      decideVaultTerm({ ...target, workspaceScope }, form),
    ).resolves.toEqual({ ok: false, code });
    expect(calls).toEqual([]);
  },
);

it("rejects a membership redirect before contacting its destination or the worker", async () => {
  vi.unstubAllGlobals();
  let destinationRequests = 0;
  const destination = createServer((_request, response) => {
    destinationRequests++;
    responseJson(response, [membership]);
  });
  const destinationOrigin = await listen(destination);
  const lookups: string[] = [];
  const configured = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    lookups.push(path);
    if (path === "/rest/v1/documents") {
      responseJson(response, [catalogRow]);
    } else if (path === "/rest/v1/memberships") {
      response.writeHead(302, { Location: `${destinationOrigin}/memberships` });
      response.end();
    } else {
      response.writeHead(404).end();
    }
  });

  try {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", await listen(configured));
    const result = await decideVaultTerm(target, form);
    expect(lookups).toEqual(["/rest/v1/documents", "/rest/v1/memberships"]);
    expect(destinationRequests).toBe(0);
    expect(calls).toEqual([]);
    expect(result).toEqual({ ok: false, code: "unavailable" });
  } finally {
    await Promise.all([close(configured), close(destination)]);
  }
});

it("rejects a stale head locally and preserves a worker conflict from a concurrent write", async () => {
  catalogRows = [{ ...catalogRow, head: [v2] }];
  await expect(decideVaultTerm(target, form)).resolves.toEqual({
    ok: false,
    code: "conflict",
  });
  expect(calls).toEqual([]);
  catalogRows = [catalogRow];
  serve = (response) =>
    responseJson(response, { diagnostic: "Synthetic private failure" }, 409);
  await expect(decideVaultTerm(target, form)).resolves.toEqual({
    ok: false,
    code: "conflict",
  });
  expect(calls).toHaveLength(1);
});

it.each(["confirm", "dismiss", "correct"] as const)(
  "binds a successful %s to the scoped actor and forwards exact replacement text",
  async (action) => {
    membershipRows = [{ ...membership, role: "admin", workspace_scopes: [] }];
    const submitted =
      action === "correct" ? form : { action, proposalIndex: 0 };
    await expect(decideVaultTerm(target, submitted)).resolves.toEqual({
      ok: true,
      decisionId,
    });
    const [, [url, options]] = supabase.mock.calls;
    const membershipUrl = new URL(url instanceof Request ? url.url : url);
    expect(membershipUrl.pathname).toBe("/rest/v1/memberships");
    expect(Object.fromEntries(membershipUrl.searchParams)).toMatchObject({
      company_id: `eq.${companyId}`,
      user_id: `eq.${userId}`,
      select: "company_id,user_id,role,workspace_scopes",
      limit: "2",
    });
    expect(options?.cache).toBe("no-store");
    const headers = new Headers(options?.headers);
    expect(headers.get("apikey")).toBe("synthetic-public-key");
    expect(headers.get("Authorization")).toBe(bearer);
    expect(headers.get("Cache-Control")).toBe("no-store");
    expect(calls).toEqual([
      {
        body: {
          companyId,
          userId,
          operation: "decide",
          payload: {
            ...submitted,
            documentId,
            versionId,
            submissionId: expect.stringMatching(
              /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u,
            ),
          },
        },
        authorized: true,
        cache: "no-store",
      },
    ]);
  },
);

it.each([
  { companyId: otherId },
  { actorId: otherId },
  { documentId: otherId },
  { versionId: otherId },
  { proposalIndex: 1 },
  { action: "dismiss" },
  { submissionId: otherId },
  { decisionId: "malformed UUID" },
  { diagnostic: "Synthetic private receipt content" },
])("treats a wrong or malformed receipt as ambiguous (%j)", async (changed) => {
  serve = (response, body) =>
    responseJson(response, { ...receipt(body), ...changed });
  await expect(decideVaultTerm(target, form)).resolves.toEqual({
    ok: false,
    code: "ambiguous",
  });
  expect(calls).toHaveLength(1);
});

it.each([
  { status: 400, code: "invalid_request" },
  { status: 401, code: "unauthenticated" },
  { status: 403, code: "forbidden" },
  { status: 404, code: "not_found" },
  { status: 503, code: "ambiguous" },
])(
  "maps worker HTTP $status to $code without exposing its body or retrying",
  async ({ status, code }) => {
    serve = (response) =>
      responseJson(
        response,
        { diagnostic: "Synthetic private failure" },
        status,
      );
    await expect(decideVaultTerm(target, form)).resolves.toEqual({
      ok: false,
      code,
    });
    expect(calls).toHaveLength(1);
  },
);

it("uses a fresh submission UUID for each explicit correction and rejects an earlier acknowledgement", async () => {
  await expect(decideVaultTerm(target, form)).resolves.toEqual({
    ok: true,
    decisionId,
  });
  const initialReceipt = receipt(calls[0].body);
  serve = (response) => responseJson(response, initialReceipt);
  const second = { ...form, correction: "USD 9007199254740993.0501" };
  await expect(decideVaultTerm(target, second)).resolves.toEqual({
    ok: false,
    code: "ambiguous",
  });
  expect(calls).toHaveLength(2);
  expect(calls[1].body.payload.correction).toBe(second.correction);
  expect(calls[1].body.payload.submissionId).not.toBe(
    initialReceipt.submissionId,
  );
});

it("recovers a dropped response through a read of the original historical version only", async () => {
  serve = (response) => response.destroy();
  await expect(decideVaultTerm(target, form)).resolves.toEqual({
    ok: false,
    code: "ambiguous",
  });
  expect(calls).toHaveLength(1);

  catalogRows = [{ ...catalogRow, head: [v2] }];
  serve = (response) =>
    responseJson(response, {
      ...review,
      page: 1,
      pageText: "Fictional cover page",
      decisions: [recorded],
      isCurrent: false,
    });
  await expect(recoverVaultTermDecision(target, form)).resolves.toEqual({
    ok: true,
    decision: recorded,
  });
  expect(calls.map(({ body }) => body.operation)).toEqual(["decide", "review"]);
  expect(calls[1].body.payload).toEqual({ documentId, versionId, page: 1 });
});

it.each([
  { actorId: otherId },
  { action: "dismiss", reviewedValue: null },
  { reviewedValue: "USD 9007199254740993.05" },
  { proposalIndex: 1 },
])(
  "leaves recovery unconfirmed when the stored outcome differs (%j)",
  async (changed) => {
    serve = (response) =>
      responseJson(response, {
        ...review,
        page: 1,
        pageText: "Fictional cover page",
        proposalCount: 2,
        proposals: [
          ...review.proposals,
          { ...review.proposals[0], field: "valuationCap" },
        ],
        decisions: [{ ...recorded, ...changed }],
      });
    await expect(recoverVaultTermDecision(target, form)).resolves.toEqual({
      ok: true,
      decision: null,
    });
    expect(calls.map(({ body }) => body.operation)).toEqual(["review"]);
  },
);

it("requires current authorization during recovery", async () => {
  auth.mockResolvedValueOnce({ status: "forbidden" });
  await expect(recoverVaultTermDecision(target, form)).resolves.toEqual({
    ok: false,
    code: "forbidden",
  });
  expect(calls).toEqual([]);
});
