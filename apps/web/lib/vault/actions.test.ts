import { once } from "node:events";
import { createServer } from "node:http";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { POST } from "../../app/api/vault/download/route";
import { getVaultSession } from "../auth/session";
import {
  editVaultMetadata,
  type EditVaultMetadataTarget,
} from "./catalog-edit";

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getVaultSession: vi.fn() }));

const companyId = "aaaaaaaa-0000-4000-8000-000000000001";
const userId = "bbbbbbbb-0000-4000-8000-000000000002";
const documentId = "cccccccc-0000-4000-8000-000000000003";
const versionId = "dddddddd-0000-4000-8000-000000000004";
const headId = "eeeeeeee-0000-4000-8000-000000000005";
const otherId = "ffffffff-0000-4000-8000-000000000006";
const timestamp = "2026-12-13T10:29:31.123456+00:00";
const bearer = "Bearer fictional-user-token";
const bytes = Uint8Array.of(0, 255, 10);
const origin = "https://vault.example.test:8443";
const host = "vault.example.test:8443";
const privateTitle = 'Fictional legal notes "\r\n../';
const privateFailure = "Fictional upstream diagnostic for the legal notes";

const head = {
  id: headId,
  document_id: documentId,
  company_id: companyId,
  version_number: 2,
};
const documentRow = {
  id: documentId,
  company_id: companyId,
  workspace_scope: "legal",
  privileged: true,
  title: privateTitle,
  folder: "contracts",
  metadata_revision: 4,
  created_at: timestamp,
  updated_at: timestamp,
  head: [head],
  tags: [{ company_id: companyId, document_id: documentId, tag: "draft" }],
};
const versionRow = {
  ...head,
  id: versionId,
  version_number: 1,
  media_type: "text/html",
  size_bytes: bytes.byteLength,
  created_at: timestamp,
  created_by: userId,
};
const displayed: EditVaultMetadataTarget = {
  companyId,
  documentId,
  workspaceScope: "legal",
  expectedVersionId: headId,
  expectedMetadataRevision: 4,
};
const edit = {
  title: "  Fictional agreed title 📑 ",
  folder: "governance",
  tags: ["SIGNED", " 2026   Board "],
};
const receipt = {
  company_id: companyId,
  document_id: documentId,
  document_version_id: headId,
  workspace_scope: "legal",
  privileged: true,
  metadata_revision: 5,
  title: edit.title,
  folder: edit.folder,
  tags: ["2026 board", "signed"],
  updated_at: timestamp,
};

const auth = vi.mocked(getVaultSession);
const dataApi = vi.fn<typeof fetch>();
const calls: unknown[] = [];
let serve: () => {
  status?: number;
  mime: string;
  body: string | Uint8Array;
  cache?: string;
};
const worker = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  calls.push({
    method: request.method,
    path: request.url,
    authorized: request.headers.authorization === bearer,
    json: JSON.parse(Buffer.concat(chunks).toString("utf8")),
  });
  const { status = 200, mime, body, cache = "no-store" } = serve();
  response.writeHead(status, { "Content-Type": mime, "Cache-Control": cache });
  response.end(body);
});
let workerOrigin: string;

beforeAll(async () => {
  worker.listen(0, "127.0.0.1");
  await once(worker, "listening");
  const address = worker.address();
  if (!address || typeof address === "string")
    throw new Error("Expected a loopback worker fixture");
  workerOrigin = `http://127.0.0.1:${address.port}`;
});

beforeEach(() => {
  vi.resetAllMocks();
  calls.length = 0;
  serve = () => {
    throw new Error("Expected the test to configure a synthetic worker reply");
  };
  vi.stubEnv("VAULT_WORKER_ORIGIN", workerOrigin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://data.example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fictional-public-key");
  vi.stubEnv("APP_URL", origin);
  vi.stubGlobal("fetch", dataApi);
  auth.mockResolvedValue({
    status: "authorized",
    companyId,
    userId,
    bearer,
    expiry: Date.now() + 60_000,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(
  () =>
    new Promise<void>((resolve) => {
      worker.close(() => resolve());
      worker.closeAllConnections();
    }),
);

function expectWorkerPayload(operation: string, payload: object) {
  expect(calls).toEqual([
    {
      method: "POST",
      path: "/vault",
      authorized: true,
      json: { companyId, userId, operation, payload },
    },
  ]);
}

function catalog(rows: unknown[] = [documentRow]) {
  dataApi.mockImplementationOnce(async () => Response.json(rows));
}

function catalogReceipt(value: unknown = receipt) {
  serve = () => ({ mime: "application/json", body: JSON.stringify(value) });
}

function workerFailure(status: number) {
  serve = () => ({ status, mime: "text/plain", body: privateFailure });
}

function versionMetadata() {
  catalog([{ ...documentRow, versions: [versionRow] }]);
}

describe("vault metadata edit server boundary", () => {
  it("uses the displayed identity and dispatches the exact T35 edit payload", async () => {
    catalog();
    catalogReceipt();

    await expect(
      editVaultMetadata(
        { ...displayed, companyId: companyId.toUpperCase() },
        edit,
      ),
    ).resolves.toEqual({ ok: true, metadataRevision: 5 });

    const [url, options] = dataApi.mock.calls[0];
    const params = new URL(String(url)).searchParams;
    expect(params.get("id")).toBe(`eq.${documentId}`);
    expect(params.get("workspace_scope")).toBe("eq.legal");
    expect(params.get("company_id")).toBe(`eq.${companyId}`);
    expect(options?.cache).toBe("no-store");
    expect(auth).toHaveBeenCalledTimes(2);
    expectWorkerPayload("editMetadata", {
      documentId,
      expectedVersionId: headId,
      expectedMetadataRevision: 4,
      title: edit.title,
      folder: edit.folder,
      tags: ["2026 board", "signed"],
    });
  });

  it("accepts a canonical no-op at the exact displayed revision", async () => {
    const revision = 2_147_483_647;
    const unchanged = { title: documentRow.title, folder: documentRow.folder };
    catalog([{ ...documentRow, metadata_revision: revision }]);
    catalogReceipt({
      ...receipt,
      ...unchanged,
      tags: ["draft"],
      metadata_revision: revision,
    });

    await expect(
      editVaultMetadata(
        { ...displayed, expectedMetadataRevision: revision },
        { ...unchanged, tags: ["  DRAFT "] },
      ),
    ).resolves.toEqual({ ok: true, metadataRevision: revision });
  });

  it("sends an empty canonical list when clearing all tags", async () => {
    catalog();
    catalogReceipt({ ...receipt, tags: [] });

    await expect(
      editVaultMetadata(displayed, { ...edit, tags: [] }),
    ).resolves.toEqual({ ok: true, metadataRevision: 5 });
    expectWorkerPayload("editMetadata", {
      documentId,
      expectedVersionId: headId,
      expectedMetadataRevision: 4,
      title: edit.title,
      folder: edit.folder,
      tags: [],
    });
  });

  it.each([
    ["forged document", { documentId: otherId }],
    ["forged company", { companyId: otherId }],
    ["forged scope", { workspaceScope: "record" }],
    ["forged version", { expectedVersionId: otherId }],
    ["forged revision", { expectedMetadataRevision: 5 }],
    ["privilege change", { privileged: false }],
    ["invalid title length", { title: "📑".repeat(256) }],
    ["invalid title encoding", { title: "invalid \uD800" }],
    ["NUL in title", { title: "invalid\0" }],
    ["blank title", { title: " \t\n " }],
    ["invalid folder", { folder: "../contracts" }],
    ["duplicate tags", { tags: ["  BOARD ", "board"] }],
    ["overlong submitted tag", { tags: [`${" ".repeat(128)}x`] }],
    ["overlong canonical tag", { tags: ["x".repeat(49)] }],
    ["oversized tag list", { tags: Array(21).fill("draft") }],
    ["invalid tag characters", { tags: ["💬"] }],
  ])("rejects %s before any lookup", async (_label, override) => {
    await expect(
      editVaultMetadata(displayed, { ...edit, ...override }),
    ).resolves.toEqual({ ok: false, code: "invalid_request" });
    expect(auth).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it.each([
    { documentId: "invalid" },
    { workspaceScope: "privileged" },
    { expectedVersionId: "invalid" },
    { expectedMetadataRevision: 2_147_483_648 },
  ])("validates the captured target", async (override) => {
    await expect(
      editVaultMetadata(
        { ...displayed, ...override } as EditVaultMetadataTarget,
        edit,
      ),
    ).resolves.toEqual({ ok: false, code: "invalid_request" });
    expect(auth).not.toHaveBeenCalled();
  });

  it("requires the displayed company even when the verified user can read the item", async () => {
    catalog();
    await expect(
      editVaultMetadata({ ...displayed, companyId: otherId }, edit),
    ).resolves.toEqual({ ok: false, code: "not_found" });
    expect(calls).toEqual([]);
  });

  it.each([{ head: [{ ...head, id: otherId }] }, { metadata_revision: 5 }])(
    "rejects stale displayed state without rebasing the edit",
    async (change) => {
      catalog([{ ...documentRow, ...change }]);
      await expect(editVaultMetadata(displayed, edit)).resolves.toEqual({
        ok: false,
        code: "conflict",
      });
      expect(calls).toEqual([]);
    },
  );

  it("fails safely when RLS hides the document", async () => {
    catalog([]);
    await expect(editVaultMetadata(displayed, edit)).resolves.toEqual({
      ok: false,
      code: "not_found",
    });
    expect(calls).toEqual([]);
  });

  it("rejects a session that loses authority before worker dispatch", async () => {
    dataApi.mockImplementationOnce(async () => {
      auth.mockResolvedValueOnce({ status: "forbidden" });
      return Response.json([documentRow]);
    });
    await expect(editVaultMetadata(displayed, edit)).resolves.toEqual({
      ok: false,
      code: "not_found",
    });
    expect(calls).toEqual([]);
  });

  it.each([
    [400, "invalid_request"],
    [401, "unauthenticated"],
    [403, "not_found"],
    [404, "not_found"],
    [409, "conflict"],
    [503, "unavailable"],
  ] as const)(
    "maps worker status %s to a safe result",
    async (status, code) => {
      catalog();
      workerFailure(status);
      await expect(editVaultMetadata(displayed, edit)).resolves.toEqual({
        ok: false,
        code,
      });
      expect(calls).toHaveLength(1);
    },
  );

  it.each([
    { company_id: otherId },
    { document_id: otherId },
    { document_version_id: otherId },
    { workspace_scope: "record" },
    { privileged: false },
    { metadata_revision: 4 },
    { metadata_revision: 6 },
    { title: privateTitle },
    { folder: "tax" },
    { tags: ["unrelated"] },
    { tags: ["signed", "2026 board"] },
    { updated_at: "2026-12-13T11:29:31.123456+01:00" },
    { diagnostic: privateFailure },
  ])("fails closed on mismatched or invalid receipt %#", async (override) => {
    catalog();
    catalogReceipt({ ...receipt, ...override });
    await expect(editVaultMetadata(displayed, edit)).resolves.toEqual({
      ok: false,
      code: "unavailable",
    });
  });
});

const defaultForm = new URLSearchParams({
  workspaceScope: "legal",
  documentId: documentId.toUpperCase(),
  versionId: versionId.toUpperCase(),
});

function downloadRequest({
  body = defaultForm,
  headers: overrides,
  query = "",
  signal,
}: {
  body?: BodyInit;
  headers?: Record<string, string | null | undefined>;
  query?: string;
  signal?: AbortSignal;
} = {}) {
  const headers = new Headers({
    Origin: origin,
    Host: host,
    "Content-Type": "application/x-www-form-urlencoded",
  });
  for (const [name, value] of Object.entries(overrides ?? {})) {
    if (value == null) headers.delete(name);
    else headers.set(name, value);
  }
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    body,
    headers,
    signal,
    duplex: "half",
  };
  return new Request(`http://127.0.0.1:3000/api/vault/download${query}`, init);
}

async function expectDownloadFailure(
  response: Response,
  status: number,
  message?: string,
) {
  expect(response.status).toBe(status);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(response.headers.get("Content-Type")).toBe(
    "text/plain; charset=utf-8",
  );
  expect(response.headers.has("Content-Disposition")).toBe(false);
  const body = await response.text();
  expect(body).not.toContain(privateTitle);
  expect(body).not.toContain(privateFailure);
  expect(body).not.toContain(documentId);
  expect(body).not.toContain(bearer);
  if (message !== undefined) expect(body).toBe(message);
}

describe("vault download form route", () => {
  it("returns only exact, audited original bytes with an opaque attachment name", async () => {
    versionMetadata();
    serve = () => ({ mime: "application/octet-stream", body: bytes });

    const result = await POST(downloadRequest());

    expect(result.status).toBe(200);
    expect(Object.fromEntries(result.headers)).toEqual({
      "cache-control": "no-store",
      "content-disposition": `attachment; filename="document-${versionId}.bin"`,
      "content-length": String(bytes.byteLength),
      "content-type": "application/octet-stream",
      "x-content-type-options": "nosniff",
    });
    await expect(result.bytes()).resolves.toEqual(bytes);
    const [url, options] = dataApi.mock.calls[0];
    const params = new URL(String(url)).searchParams;
    expect(params.get("company_id")).toBe(`eq.${companyId}`);
    expect(params.get("id")).toBe(`eq.${documentId}`);
    expect(params.get("workspace_scope")).toBe("eq.legal");
    expect(params.get("versions.id")).toBe(`eq.${versionId}`);
    expect(params.get("versions.document_id")).toBe(`eq.${documentId}`);
    expect(new Headers(options?.headers).get("Authorization")).toBe(bearer);
    expect(auth).toHaveBeenCalledTimes(2);
    expectWorkerPayload("download", { documentId, versionId });
  });

  it("accepts streaming form data without a declared length", async () => {
    versionMetadata();
    serve = () => ({ mime: "application/octet-stream", body: bytes });
    const encoded = new TextEncoder().encode(defaultForm.toString());
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(encoded.subarray(0, 10));
        controller.enqueue(encoded.subarray(10));
        controller.close();
      },
    });
    const response = await POST(downloadRequest({ body }));
    expect(response.status).toBe(200);
    await expect(response.bytes()).resolves.toEqual(bytes);
    expectWorkerPayload("download", { documentId, versionId });
  });

  it("allows an original file of zero bytes", async () => {
    catalog([{ ...documentRow, versions: [{ ...versionRow, size_bytes: 0 }] }]);
    serve = () => ({
      mime: "application/octet-stream",
      body: new Uint8Array(),
    });
    const response = await POST(downloadRequest());
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Length")).toBe("0");
    await expect(response.bytes()).resolves.toEqual(new Uint8Array());
  });

  it.each([
    { Origin: null },
    { Origin: "null" },
    { Origin: "https://vault.example.test" },
    { Origin: "http://vault.example.test:8443" },
    { Origin: `${origin}, https://other.example.test` },
    { Origin: "https://other.example.test", "X-Forwarded-Host": host },
    { Host: "other.example.test", "X-Forwarded-Host": host },
    { "Sec-Fetch-Site": "same-site" },
  ])("rejects requests outside the deployment origin %#", async (headers) => {
    await expectDownloadFailure(await POST(downloadRequest({ headers })), 403);
    expect(auth).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("fails closed without a configured deployment origin", async () => {
    vi.stubEnv("APP_URL", "");
    await expectDownloadFailure(await POST(downloadRequest()), 503);
    expect(auth).not.toHaveBeenCalled();
  });

  it("rejects download information in the query string", async () => {
    await expectDownloadFailure(
      await POST(downloadRequest({ query: `?versionId=${versionId}` })),
      400,
    );
    expect(auth).not.toHaveBeenCalled();
  });

  it.each([
    "",
    "workspaceScope=legal&documentId=invalid&versionId=invalid",
    `${defaultForm}&workspaceScope=legal`,
    `${defaultForm}&title=extra`,
    defaultForm.toString().replace("versionId=", "documentId="),
    defaultForm.toString().replace("legal", "privileged"),
    defaultForm.toString().replace("legal", "leg%ZZal"),
    defaultForm.toString().replace("legal", "leg%FFal"),
  ])("rejects invalid form data %#", async (body) => {
    await expectDownloadFailure(await POST(downloadRequest({ body })), 400);
    expect(auth).not.toHaveBeenCalled();
  });

  it.each([
    [{ "Content-Type": "multipart/form-data; boundary=example" }, 415],
    [{ "Content-Type": "application/json" }, 415],
    [{ "Content-Encoding": "gzip" }, 415],
    [{ "Content-Length": "1, 2" }, 400],
    [{ "Content-Length": "10" }, 400],
    [{ "Content-Length": "1025" }, 413],
  ] as const)("rejects invalid content headers %#", async (headers, status) => {
    await expectDownloadFailure(
      await POST(downloadRequest({ headers })),
      status,
    );
    expect(auth).not.toHaveBeenCalled();
  });

  it("cancels a form stream when its actual length exceeds the cap", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(600));
        controller.enqueue(new Uint8Array(425));
      },
      cancel,
    });
    await expectDownloadFailure(await POST(downloadRequest({ body })), 413);
    expect(cancel).toHaveBeenCalledOnce();
    expect(auth).not.toHaveBeenCalled();
  });

  it("cancels a stalled form stream at its deadline", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const body = new ReadableStream({ cancel });
    const pending = POST(downloadRequest({ body }));
    await vi.advanceTimersByTimeAsync(5000);
    await expectDownloadFailure(await pending, 408);
    expect(cancel).toHaveBeenCalledOnce();
    expect(auth).not.toHaveBeenCalled();
  });

  it("cancels an interrupted form stream and hides the abort reason", async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const body = new ReadableStream({ cancel });
    const pending = POST(downloadRequest({ body, signal: controller.signal }));
    controller.abort(privateFailure);
    await expectDownloadFailure(await pending, 400);
    expect(cancel).toHaveBeenCalledOnce();
    expect(auth).not.toHaveBeenCalled();
  });

  it.each([
    ["unauthenticated", 401],
    ["forbidden", 404],
  ] as const)(
    "rejects %s sessions before reading any metadata",
    async (status, code) => {
      auth.mockResolvedValue({ status });
      await expectDownloadFailure(await POST(downloadRequest()), code);
      expect(dataApi).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    },
  );

  it("uses the same response for a missing or inaccessible exact version", async () => {
    catalog([]);
    await expectDownloadFailure(
      await POST(downloadRequest()),
      404,
      "The file is unavailable.",
    );
    expect(calls).toEqual([]);
  });

  it.each([{ id: otherId }, { document_id: otherId }, { company_id: otherId }])(
    "blocks worker requests on mismatched version identity",
    async (override) => {
      catalog([{ ...documentRow, versions: [{ ...versionRow, ...override }] }]);
      await expectDownloadFailure(await POST(downloadRequest()), 503);
      expect(calls).toEqual([]);
    },
  );

  it("hides metadata service failures", async () => {
    dataApi.mockRejectedValueOnce(new Error(privateFailure));
    await expectDownloadFailure(await POST(downloadRequest()), 503);
    expect(calls).toEqual([]);
  });

  it.each([
    [401, 401],
    [403, 404],
    [404, 404],
    [409, 503],
    [503, 503],
  ])(
    "responds safely to audited worker failure %s",
    async (upstream, status) => {
      versionMetadata();
      workerFailure(upstream);
      await expectDownloadFailure(
        await POST(downloadRequest()),
        status,
        status === 404 ? "The file is unavailable." : undefined,
      );
      expect(calls).toHaveLength(1);
    },
  );

  it.each([
    { mime: "application/octet-stream", body: Uint8Array.of(0, 1) },
    { mime: "text/html", body: bytes },
    { mime: "application/octet-stream", cache: "public", body: bytes },
  ])("never serves an invalid upstream download %#", async (workerReply) => {
    versionMetadata();
    serve = () => workerReply;
    await expectDownloadFailure(await POST(downloadRequest()), 503);
  });
});
