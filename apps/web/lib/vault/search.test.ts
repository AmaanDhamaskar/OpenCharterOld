import { EventEmitter, once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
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
import { searchVault } from "./search";

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getVaultSession: vi.fn() }));

const id = (suffix: string) =>
  `a0000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const identity = { companyId: id("1"), userId: id("2") };
const cursor = id("a");
const documentId = id("b");
const versionId = id("c");
const legalDocumentId = id("d");
const legalVersionId = id("e");
const otherId = id("f");
const input = { query: "fictional approval", afterDocumentId: cursor };
const bearer = "Bearer synthetic.verified.searcher";

const hit = {
  title: "Fictional search title",
  snippet: "<b>Approval</b>",
  snippetStart: 35,
  score: 1.75,
  source: { documentId, versionId, page: 2, start: 30, end: 80 },
};
const legalHit = {
  ...hit,
  title: "Fictional legal title",
  score: 1.5,
  source: {
    ...hit.source,
    documentId: legalDocumentId,
    versionId: legalVersionId,
  },
};
const laterHit = { ...hit, score: 1, source: { ...hit.source, page: 5 } };
const window = {
  ...identity,
  afterDocumentId: cursor,
  nextAfterDocumentId: legalDocumentId,
  results: [hit, legalHit, laterHit],
};
const row = {
  id: documentId,
  company_id: identity.companyId,
  workspace_scope: "record",
  privileged: false,
  head: [
    {
      id: versionId,
      company_id: identity.companyId,
      document_id: documentId,
      version_number: 1,
    },
  ],
};
const legalRow = {
  ...row,
  id: legalDocumentId,
  workspace_scope: "legal",
  head: [{ ...row.head[0], id: legalVersionId, document_id: legalDocumentId }],
};

const session = () => ({
  ...identity,
  status: "authorized" as const,
  expiry: Date.now() + 60_000,
  bearer,
});
const auth = vi.mocked(getVaultSession);
const metadata = vi.fn<typeof fetch>();
const calls: { body: unknown; authorized: boolean; cache?: string }[] = [];
let origin: string;
let respond: (response: ServerResponse) => void;

function send(response: ServerResponse, data: unknown) {
  response.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json",
  });
  response.end(JSON.stringify(data));
}

const worker = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  calls.push({
    body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown,
    authorized: request.headers.authorization === bearer,
    cache: request.headers["cache-control"],
  });
  respond(response);
});

beforeAll(async () => {
  worker.listen(0, "127.0.0.1");
  await once(worker, "listening");
  const address = worker.address();
  if (!address || typeof address === "string")
    throw new Error("Missing fixture");
  origin = `http://127.0.0.1:${address.port}`;
});

beforeEach(() => {
  calls.length = 0;
  respond = (response) => send(response, window);
  auth.mockImplementation(async () => session());
  metadata.mockImplementation(async () => Response.json([legalRow, row]));
  vi.stubGlobal("fetch", metadata);
  vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
  vi.stubEnv(
    "NEXT_PUBLIC_SUPABASE_URL",
    "https://fictional-search.example.test",
  );
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-public-key");
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

afterAll(async () => {
  worker.close();
  worker.closeAllConnections();
  await once(worker, "close");
});

it("links ranked passages to their exact version and page using one uncached RLS query", async () => {
  const recordHref = `/vault/${documentId}/versions/${versionId}`;
  const legalHref = `/legal/vault/${legalDocumentId}/versions/${legalVersionId}`;
  await expect(
    searchVault(identity, { ...input, afterDocumentId: cursor.toUpperCase() }),
  ).resolves.toEqual({
    nextAfterDocumentId: legalDocumentId,
    results: [
      { ...hit, href: recordHref },
      { ...legalHit, href: legalHref },
      { ...laterHit, href: recordHref },
    ],
  });
  expect(calls).toEqual([
    {
      body: { ...identity, operation: "search", payload: input },
      authorized: true,
      cache: "no-store",
    },
  ]);
  expect(auth).toHaveBeenCalledTimes(2);
  expect(metadata).toHaveBeenCalledTimes(1);
  const [[resource, options]] = metadata.mock.calls;
  const url = new URL(String(resource));
  expect(url.origin + url.pathname).toBe(
    "https://fictional-search.example.test/rest/v1/documents",
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({
    select:
      "id,company_id,workspace_scope,privileged,head:document_versions!document_versions_company_id_document_id_fkey(id,company_id,document_id,version_number)",
    company_id: `eq.${identity.companyId}`,
    id: `in.(${documentId},${legalDocumentId})`,
    privileged: "eq.false",
    "head.company_id": `eq.${identity.companyId}`,
    "head.order": "version_number.desc",
    "head.limit": "1",
    limit: "3",
  });
  expect(options).toMatchObject({
    cache: "no-store",
    redirect: "error",
    headers: { Authorization: bearer, "Cache-Control": "no-store" },
  });
});

it.each([
  ["role scope lost", []],
  ["privileged row", [{ ...legalRow, privileged: true }]],
  [
    "head replaced",
    [
      {
        ...legalRow,
        head: [{ ...legalRow.head[0], id: otherId, version_number: 2 }],
      },
    ],
  ],
])(
  "suppresses every unresolved passage when %s and preserves continuation",
  async (_case, rows) => {
    metadata.mockResolvedValueOnce(Response.json(rows));
    await expect(searchVault(identity, input)).resolves.toEqual({
      nextAfterDocumentId: legalDocumentId,
      results: [],
    });
  },
);

it("keeps visible passages when RLS hides another document", async () => {
  metadata.mockResolvedValueOnce(Response.json([row]));
  const href = `/vault/${documentId}/versions/${versionId}`;
  await expect(searchVault(identity, input)).resolves.toEqual({
    nextAfterDocumentId: legalDocumentId,
    results: [
      { ...hit, href },
      { ...laterHit, href },
    ],
  });
});

it("counts a continuation without matches and only reads metadata for matched documents", async () => {
  respond = (response) => send(response, { ...window, results: [hit] });
  metadata.mockResolvedValueOnce(Response.json([row]));
  await expect(searchVault(identity, input)).resolves.toEqual({
    nextAfterDocumentId: legalDocumentId,
    results: [{ ...hit, href: `/vault/${documentId}/versions/${versionId}` }],
  });
  const [[resource]] = metadata.mock.calls;
  expect(new URL(String(resource)).searchParams.get("id")).toBe(
    `in.(${documentId})`,
  );
});

it.each([null, legalDocumentId])(
  "preserves an empty worker window with continuation %s",
  async (nextAfterDocumentId) => {
    respond = (response) =>
      send(response, {
        ...identity,
        afterDocumentId: null,
        nextAfterDocumentId,
        results: [],
      });
    await expect(
      searchVault(identity, { query: input.query }),
    ).resolves.toEqual({
      nextAfterDocumentId,
      results: [],
    });
    expect(metadata).not.toHaveBeenCalled();
  },
);

it.each([
  { query: "" },
  { query: "x".repeat(513) },
  { ...input, afterDocumentId: "not-a-cursor" },
  { ...input, origin: "https://wrong.example.test" },
  { ...input, bearer: "synthetic-extra-field" },
])("rejects invalid search input before dispatch", async (submitted) => {
  await expect(searchVault(identity, submitted)).rejects.toMatchObject({
    code: "invalid_request",
  });
  expect(auth).not.toHaveBeenCalled();
  expect(calls).toHaveLength(0);
});

it.each([{ companyId: otherId }, { userId: otherId }])(
  "rejects a stale expected identity before worker dispatch",
  async (changed) => {
    await expect(
      searchVault({ ...identity, ...changed }, input),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(calls).toHaveLength(0);
    expect(metadata).not.toHaveBeenCalled();
  },
);

it.each([
  { ...session(), companyId: otherId },
  { ...session(), userId: otherId },
  { status: "forbidden" as const },
])(
  "rejects identity replacement or membership loss before metadata dispatch",
  async (refreshed) => {
    auth.mockResolvedValueOnce(session()).mockResolvedValueOnce(refreshed);
    await expect(searchVault(identity, input)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(calls).toHaveLength(1);
    expect(metadata).not.toHaveBeenCalled();
  },
);

it("rejects an expired session before resolving a valid worker receipt", async () => {
  auth
    .mockResolvedValueOnce(session())
    .mockResolvedValueOnce({ ...session(), expiry: 0 });
  await expect(searchVault(identity, input)).rejects.toMatchObject({
    code: "unauthenticated",
  });
  expect(calls).toHaveLength(1);
  expect(metadata).not.toHaveBeenCalled();
});

it.each([
  { companyId: otherId },
  { userId: otherId },
  { afterDocumentId: null },
  {
    nextAfterDocumentId: null,
    results: [
      ...window.results,
      { ...hit, score: 0.5, source: { ...hit.source, documentId: otherId } },
    ],
  },
  { results: [{ ...hit, source: { ...hit.source, page: 257 } }] },
])(
  "rejects an unbound, overfull or malformed worker receipt before RLS lookup",
  async (fields) => {
    respond = (response) => send(response, { ...window, ...fields });
    await expect(searchVault(identity, input)).rejects.toMatchObject({
      code: "invalid_response",
    });
    expect(metadata).not.toHaveBeenCalled();
  },
);

it.each([
  ["a continuation for a third document", { nextAfterDocumentId: otherId }],
  [
    "the same version for two documents",
    {
      results: [
        hit,
        { ...legalHit, source: { ...legalHit.source, versionId } },
        laterHit,
      ],
    },
  ],
])(
  "rejects a worker receipt with %s before RLS lookup",
  async (_case, fields) => {
    respond = (response) => send(response, { ...window, ...fields });
    await expect(searchVault(identity, input)).rejects.toMatchObject({
      code: "invalid_response",
    });
    expect(metadata).not.toHaveBeenCalled();
  },
);

it.each([
  ["wrong tenant", { ...row, company_id: otherId }],
  ["unrequested document", { ...row, id: otherId }],
  ["invalid workspace", { ...row, workspace_scope: "../other" }],
  ["missing head", { ...row, head: [] }],
  ["ambiguous head", { ...row, head: [...row.head, ...row.head] }],
  [
    "wrong head tenant",
    { ...row, head: [{ ...row.head[0], company_id: otherId }] },
  ],
  [
    "wrong head parent",
    { ...row, head: [{ ...row.head[0], document_id: otherId }] },
  ],
  ["duplicate document", legalRow],
])("rejects the whole window for metadata with %s", async (_case, badRow) => {
  metadata.mockResolvedValueOnce(Response.json([legalRow, badRow]));
  await expect(searchVault(identity, input)).rejects.toMatchObject({
    code: "invalid_response",
  });
});

it("rejects metadata heads sharing the same uncited version across documents", async () => {
  metadata.mockResolvedValueOnce(
    Response.json(
      [legalRow, row].map((document) => ({
        ...document,
        head: [{ ...document.head[0], id: otherId, version_number: 2 }],
      })),
    ),
  );
  await expect(searchVault(identity, input)).rejects.toMatchObject({
    code: "invalid_response",
  });
});

it("rejects a metadata head owned by another document in the worker receipt", async () => {
  metadata.mockResolvedValueOnce(
    Response.json([{ ...row, head: [{ ...row.head[0], id: legalVersionId }] }]),
  );
  await expect(searchVault(identity, input)).rejects.toMatchObject({
    code: "invalid_response",
  });
});

it.each([
  [400, "invalid_request"],
  [403, "forbidden"],
  [503, "unavailable"],
  [307, "invalid_response"],
] as const)("preserves worker failures for HTTP %s", async (status, code) => {
  respond = (response) => response.writeHead(status).end();
  await expect(searchVault(identity, input)).rejects.toMatchObject({ code });
  expect(calls).toHaveLength(1);
  expect(metadata).not.toHaveBeenCalled();
});

it.each([
  [401, "unauthenticated"],
  [403, "forbidden"],
  [503, "unavailable"],
  [307, "unavailable"],
] as const)("preserves metadata failures for HTTP %s", async (status, code) => {
  metadata.mockResolvedValueOnce(new Response(null, { status }));
  await expect(searchVault(identity, input)).rejects.toMatchObject({ code });
});

it("cancels a pending worker request without performing an RLS lookup", async () => {
  const controller = new AbortController();
  const activity = new EventEmitter();
  const started = once(activity, "started");
  const closed = once(activity, "closed");
  respond = (response) => {
    response.once("close", () => activity.emit("closed"));
    activity.emit("started");
  };
  const result = searchVault(identity, input, controller.signal);
  await started;
  controller.abort();
  await expect(result).rejects.toMatchObject({ code: "unavailable" });
  await closed;
  expect(metadata).not.toHaveBeenCalled();
});

it("cancels a pending RLS read and releases no search results", async () => {
  const controller = new AbortController();
  const activity = new EventEmitter();
  const started = once(activity, "started");
  metadata.mockImplementationOnce(async (_resource, init) => {
    activity.emit("started");
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener(
        "abort",
        () => reject(new Error("Aborted")),
        { once: true },
      );
    });
  });
  const result = searchVault(identity, input, controller.signal);
  await started;
  controller.abort();
  await expect(result).rejects.toMatchObject({ code: "unavailable" });
  expect(metadata.mock.calls[0][1]?.signal?.aborted).toBe(true);
});
