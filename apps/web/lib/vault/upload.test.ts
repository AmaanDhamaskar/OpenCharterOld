import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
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
import { POST } from "../../app/api/vault/upload/route";
import { getVaultSession } from "../auth/session";
import { readUploadInput } from "./upload-input";

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getVaultSession: vi.fn() }));

const origin = "https://vault.example.test:8443";
const host = "vault.example.test:8443";
const companyId = "aaaaaaaa-0000-4000-8000-000000000001";
const userId = "bbbbbbbb-0000-4000-8000-000000000002";
const documentId = "cccccccc-0000-4000-8000-000000000003";
const versionId = "dddddddd-0000-4000-8000-000000000004";
const predecessorId = "eeeeeeee-0000-4000-8000-000000000005";
const otherId = "ffffffff-0000-4000-8000-000000000006";
const bearer = "Bearer fictional-upload-session";
const timestamp = "2026-12-13T10:29:31.123456+00:00";
const diagnostic = "Fictional private upload failure";
const fileLimit = 8 * 1024 * 1024;
const bodyLimit = 12 * 1024 * 1024;
const file = { documentId, versionId, contentBase64: "AP8K" };
const identity = { expectedCompanyId: companyId, expectedUserId: userId };
const createPayload = {
  ...file,
  mode: "create",
  title: "  Fictional upload 📑 ",
  folder: "governance",
  privileged: true,
  workspaceScope: "legal",
};
const appendPayload = {
  ...file,
  mode: "append",
  expectedVersionId: predecessorId,
};
const createInput = { ...createPayload, ...identity };
const appendInput = { ...appendPayload, ...identity, workspaceScope: "legal" };
const receipt = {
  company_id: companyId,
  created_by: userId,
  document_id: documentId,
  document_version_id: versionId,
  version_number: 1,
  size_bytes: 3,
  media_type: "application/pdf",
  created_at: timestamp,
};
const predecessor = {
  id: predecessorId,
  company_id: companyId,
  document_id: documentId,
  version_number: 2,
};
const documentRow = {
  id: documentId,
  company_id: companyId,
  workspace_scope: "legal",
  privileged: true,
  title: "Fictional legal document",
  folder: "governance",
  metadata_revision: 1,
  created_at: timestamp,
  updated_at: timestamp,
  tags: [],
  head: [predecessor],
  versions: [
    {
      ...predecessor,
      media_type: receipt.media_type,
      size_bytes: receipt.size_bytes,
      created_at: timestamp,
      created_by: userId,
    },
  ],
};

const auth = vi.mocked(getVaultSession);
const dataApi = vi.fn<typeof fetch>();
const calls: {
  method?: string;
  path?: string;
  authorized: boolean;
  json: unknown;
}[] = [];
let serve: (response: ServerResponse) => void;
let workerOrigin: string;
const worker = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  calls.push({
    method: request.method,
    path: request.url,
    authorized: request.headers.authorization === bearer,
    json: JSON.parse(Buffer.concat(chunks).toString("utf8")),
  });
  serve(response);
});

beforeAll(async () => {
  worker.listen(0, "127.0.0.1");
  await once(worker, "listening");
  const address = worker.address();
  if (!address || typeof address === "string")
    throw new Error("Expected a loopback worker fixture");
  workerOrigin = `http://127.0.0.1:${address.port}`;
});

function session(overrides: Partial<typeof identity> = {}) {
  return {
    status: "authorized",
    companyId: overrides.expectedCompanyId ?? companyId,
    userId: overrides.expectedUserId ?? userId,
    bearer,
    expiry: Date.now() + 60_000,
  } as const;
}

beforeEach(() => {
  vi.resetAllMocks();
  calls.length = 0;
  vi.stubEnv("VAULT_WORKER_ORIGIN", workerOrigin);
  vi.stubEnv("APP_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://data.example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fictional-public-key");
  vi.stubGlobal("fetch", dataApi);
  auth.mockResolvedValue(session());
  workerReply();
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

function workerReply(
  value: unknown = receipt,
  status = 200,
  cache = "no-store",
) {
  serve = (response) => {
    response.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": cache,
    });
    response.end(JSON.stringify(value));
  };
}

function catalog(rows: unknown[] = [documentRow]) {
  dataApi.mockImplementationOnce(async () => Response.json(rows));
}

function request(
  body: BodyInit | null = JSON.stringify(createInput),
  options: {
    headers?: Record<string, string | null | undefined>;
    query?: string;
    signal?: AbortSignal;
  } = {},
) {
  const headers = new Headers({
    Origin: origin,
    Host: host,
    "Sec-Fetch-Site": "same-origin",
    "Content-Type": "application/json",
  });
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (value === null) headers.delete(name);
    else if (value !== undefined) headers.set(name, value);
  }
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers,
    body,
    signal: options.signal,
    duplex: "half",
  };
  return new Request(
    `http://127.0.0.1:9999/api/vault/upload${options.query ?? ""}`,
    init,
  );
}

function submit(input: unknown) {
  return POST(request(JSON.stringify(input)));
}

async function expectFailure(
  pending: Promise<Response>,
  status: number,
  code: string,
) {
  const response = await pending;
  expect(response.status).toBe(status);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(await response.json()).toEqual({ code });
}

function expectWorkerPayload(payload: object, callIndex = 0) {
  expect(calls[callIndex]).toEqual({
    method: "POST",
    path: "/vault",
    authorized: true,
    json: { companyId, userId, operation: "upload", payload },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("vault upload operation", () => {
  it("sends only the worker's create fields and returns its verified receipt", async () => {
    const body = JSON.stringify({
      ...createInput,
      expectedCompanyId: companyId.toUpperCase(),
      expectedUserId: userId.toUpperCase(),
      documentId: documentId.toUpperCase(),
    });
    const response = await POST(
      request(body, {
        headers: {
          "Content-Type": 'application/json; charset="utf-8"',
          "Content-Length": String(Buffer.byteLength(body)),
          "Content-Encoding": "identity",
          "Sec-Fetch-Site": null,
        },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(await response.json()).toEqual(receipt);
    expect(auth).toHaveBeenCalledOnce();
    expect(dataApi).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expectWorkerPayload(createPayload);
  });

  it("appends against the exact scoped predecessor and verifies the next ordinal", async () => {
    catalog();
    const version = { ...receipt, version_number: 3 };
    workerReply(version);
    const response = await submit(appendInput);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(version);
    expect(auth).toHaveBeenCalledTimes(2);
    const [url, options] = dataApi.mock.calls[0];
    const params = new URL(String(url)).searchParams;
    expect(params.get("company_id")).toBe(`eq.${companyId}`);
    expect(params.get("id")).toBe(`eq.${documentId}`);
    expect(params.get("workspace_scope")).toBe("eq.legal");
    expect(params.get("versions.company_id")).toBe(`eq.${companyId}`);
    expect(params.get("versions.document_id")).toBe(`eq.${documentId}`);
    expect(params.get("versions.id")).toBe(`eq.${predecessorId}`);
    expect(options?.cache).toBe("no-store");
    expectWorkerPayload(appendPayload);
  });

  it("allows an exact retry after an ambiguous result even after the head moves", async () => {
    catalog();
    workerReply(diagnostic, 503);
    await expectFailure(submit(appendInput), 503, "unavailable");
    catalog([
      {
        ...documentRow,
        head: [{ ...predecessor, id: otherId, version_number: 5 }],
      },
    ]);
    const saved = { ...receipt, version_number: 3 };
    workerReply(saved);
    const replay = await submit(appendInput);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(saved);
    expect(calls).toHaveLength(2);
    expectWorkerPayload(appendPayload, 0);
    expectWorkerPayload(appendPayload, 1);
  });

  it("lets the worker reject a stale predecessor for a new write", async () => {
    catalog([
      {
        ...documentRow,
        head: [{ ...predecessor, id: otherId, version_number: 5 }],
      },
    ]);
    workerReply(diagnostic, 409);
    await expectFailure(submit(appendInput), 409, "conflict");
    expectWorkerPayload(appendPayload);
  });

  it("fails closed when RLS hides the exact scoped predecessor", async () => {
    catalog([]);
    await expectFailure(submit(appendInput), 404, "not_found");
    expect(calls).toEqual([]);
  });

  it("preserves the worker's denial for an append target the user can read", async () => {
    catalog();
    workerReply(diagnostic, 404);
    await expectFailure(submit(appendInput), 404, "not_found");
    expectWorkerPayload(appendPayload);
  });

  it("rejects a receipt whose append ordinal does not succeed the named predecessor", async () => {
    catalog();
    workerReply({ ...receipt, version_number: 4 });
    await expectFailure(submit(appendInput), 503, "unavailable");
  });

  it.each([
    { company_id: otherId },
    { created_by: otherId },
    { document_id: otherId },
    { document_version_id: otherId },
    { document_version_id: versionId.toUpperCase() },
    { size_bytes: 4 },
    { version_number: 2 },
    { media_type: "text/html" },
    { created_at: "2026-12-13T11:29:31.123456+01:00" },
    { created_at: "2026-12-13T10:29Z" },
    { diagnostic },
  ])("rejects an invalid or mismatched create receipt %#", async (change) => {
    workerReply({ ...receipt, ...change });
    await expectFailure(submit(createInput), 503, "unavailable");
  });

  it.each(["declared", "streamed"])(
    "treats an oversized %s success response as an unverified upload",
    async (framing) => {
      const closed = deferred<boolean>();
      const oversized = bodyLimit + 1;
      serve = (response) => {
        response.once("close", () => closed.resolve(response.writableFinished));
        response.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          ...(framing === "declared" ? { "Content-Length": oversized } : {}),
        });
        if (framing === "declared") response.flushHeaders();
        else response.write(Buffer.alloc(oversized));
      };
      await expectFailure(submit(createInput), 503, "unavailable");
      await expect(closed.promise).resolves.toBe(false);
      expectWorkerPayload(createPayload);
    },
  );

  it.each([
    [400, "invalid_request"],
    [401, "unauthenticated"],
    [403, "forbidden"],
    [404, "not_found"],
    [409, "conflict"],
    [413, "too_large"],
    [415, "unsupported_format"],
    [503, "unavailable"],
  ] as const)(
    "maps worker status %s without relaying its response",
    async (status, code) => {
      workerReply({ diagnostic, contentBase64: file.contentBase64 }, status);
      await expectFailure(submit(createInput), status, code);
      expectWorkerPayload(createPayload);
    },
  );

  it.each([200, 302])(
    "discards a cacheable response or redirect (%s)",
    async (status) => {
      workerReply(receipt, status, "public");
      await expectFailure(submit(createInput), 503, "unavailable");
      expect(calls).toHaveLength(1);
    },
  );
});

describe("vault upload request boundary", () => {
  it.each([
    { Origin: null },
    { Origin: "null" },
    { Origin: "https://other.example.test" },
    { Origin: "http://vault.example.test:8443" },
    { Host: null },
    { Host: "other.example.test", "X-Forwarded-Host": host },
    { Host: "vault.example.test" },
    { "Sec-Fetch-Site": "same-site" },
  ])("denies untrusted public authorities %#", async (headers) => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    await expectFailure(POST(request(body, { headers })), 403, "forbidden");
    expect(cancel).toHaveBeenCalledOnce();
    expect(auth).not.toHaveBeenCalled();
  });

  it("requires a configured origin and an empty query", async () => {
    await expectFailure(
      POST(request(undefined, { query: "?id=example" })),
      400,
      "invalid_request",
    );
    vi.stubEnv("APP_URL", "https://vault.example.test/path");
    await expectFailure(POST(request()), 503, "unavailable");
    expect(auth).not.toHaveBeenCalled();
  });

  it.each([
    ["unauthenticated", 401],
    ["forbidden", 403],
  ] as const)(
    "requires an authorized cookie session (%s)",
    async (status, code) => {
      auth.mockResolvedValue({ status });
      await expectFailure(submit(createInput), code, status);
      expect(calls).toEqual([]);
    },
  );

  it.each([{ expectedCompanyId: otherId }, { expectedUserId: otherId }])(
    "rejects forged identity preconditions before scoped reads or dispatch %#",
    async (override) => {
      await expectFailure(
        submit({ ...createInput, ...override }),
        403,
        "forbidden",
      );
      await expectFailure(
        submit({ ...appendInput, ...override }),
        403,
        "forbidden",
      );
      expect(dataApi).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    },
  );

  it.each([{ expectedCompanyId: otherId }, { expectedUserId: otherId }])(
    "rejects a session identity change between predecessor read and dispatch %#",
    async (override) => {
      auth
        .mockResolvedValueOnce(session())
        .mockResolvedValueOnce(session(override));
      catalog();
      await expectFailure(submit(appendInput), 403, "forbidden");
      expect(dataApi).toHaveBeenCalledOnce();
      expect(auth).toHaveBeenCalledTimes(2);
      expect(calls).toEqual([]);
    },
  );

  it.each([
    ["missing identity", { expectedUserId: undefined }],
    ["invalid UUID", { versionId: "invalid" }],
    ["invalid folder", { folder: "../legal" }],
    ["invalid scope", { workspaceScope: "private" }],
    ["privilege outside legal", { workspaceScope: "record", privileged: true }],
    ["unset privilege", { privileged: undefined }],
    ["blank title", { title: " \t\n " }],
    ["too many title code points", { title: "a".repeat(256) }],
    ["too many title code units", { title: "📑".repeat(256) }],
    ["NUL in title", { title: "invalid\0" }],
    ["unpaired surrogate", { title: "\uD800" }],
    ["untrusted actor", { userId }],
    ["untrusted tenant", { companyId }],
    ["file name", { filename: "fictional.pdf" }],
    ["media type", { mediaType: "application/pdf" }],
    ["empty file", { contentBase64: "" }],
    ["missing Base64 padding", { contentBase64: "AA" }],
    ["noncanonical Base64 tail", { contentBase64: "AB==" }],
    ["URL-safe Base64", { contentBase64: "_w==" }],
    ["Base64 with whitespace", { contentBase64: "AA==\n" }],
  ])("rejects %s before auth or dispatch", async (_label, overrides) => {
    await expectFailure(
      submit({ ...createInput, ...overrides }),
      400,
      "invalid_request",
    );
    expect(auth).not.toHaveBeenCalled();
  });

  it.each([
    { expectedVersionId: undefined },
    { expectedVersionId: versionId.toUpperCase() },
    { workspaceScope: undefined },
    { privileged: false },
    { title: "Changed title" },
    { folder: "tax" },
  ])("rejects invalid append fields %#", async (overrides) => {
    await expectFailure(
      submit({ ...appendInput, ...overrides }),
      400,
      "invalid_request",
    );
    expect(auth).not.toHaveBeenCalled();
  });

  it.each([
    { "Content-Type": "text/plain" },
    { "Content-Type": "application/json; charset=utf-16" },
    { "Content-Encoding": "gzip" },
    { "Transfer-Encoding": "gzip, chunked" },
  ])("rejects unsupported body representations %#", async (headers) => {
    await expectFailure(
      POST(request(undefined, { headers })),
      415,
      "unsupported_format",
    );
    expect(auth).not.toHaveBeenCalled();
  });

  it.each([null, "{", "\uFEFF{}", Uint8Array.of(0xc0, 0xaf), "[]"])(
    "rejects malformed JSON bodies %#",
    async (body) => {
      await expectFailure(POST(request(body)), 400, "invalid_request");
      expect(auth).not.toHaveBeenCalled();
    },
  );

  it.each([
    { "Content-Length": "+1" },
    { "Content-Length": "1" },
    { "Content-Length": "1000" },
    { "Content-Length": "1", "Transfer-Encoding": "chunked" },
  ])("rejects malformed or mismatched lengths %#", async (headers) => {
    await expectFailure(
      POST(request(undefined, { headers })),
      400,
      "invalid_request",
    );
    expect(auth).not.toHaveBeenCalled();
  });

  it("rejects an oversized declared body and cancels the unread stream", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ cancel });
    const headers = { "Content-Length": String(bodyLimit + 1) };
    await expectFailure(POST(request(stream, { headers })), 413, "too_large");
    expect(cancel).toHaveBeenCalledOnce();
    expect(auth).not.toHaveBeenCalled();
  });

  it("cancels a stream as soon as it crosses the wire cap", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new Uint8Array(1024 * 1024);
        for (let i = 0; i < 12; i++) controller.enqueue(chunk);
        controller.enqueue(Uint8Array.of(0));
      },
      cancel,
    });
    const headers = { "Transfer-Encoding": "chunked" };
    await expectFailure(POST(request(stream, { headers })), 413, "too_large");
    expect(cancel).toHaveBeenCalledOnce();
    expect(auth).not.toHaveBeenCalled();
  });

  it("rejects malformed UTF-8 split across streamed chunks", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(0x7b, 0x22, 0xef));
        controller.enqueue(Uint8Array.of(0x22, 0x7d));
        controller.close();
      },
    });
    await expectFailure(POST(request(stream)), 400, "invalid_request");
    expect(auth).not.toHaveBeenCalled();
  });

  it("accepts the exact file cap and split multibyte metadata at the reader boundary", async () => {
    const contentBase64 = Buffer.alloc(fileLimit, 7).toString("base64");
    const body = Buffer.from(JSON.stringify({ ...createInput, contentBase64 }));
    const unicodeStart = body.indexOf(Buffer.from("📑"));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(body.subarray(0, unicodeStart + 1));
        controller.enqueue(body.subarray(unicodeStart + 1));
        controller.close();
      },
    });
    const parsed = await readUploadInput(request(stream));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("Expected the capped body to parse");
    expect(parsed.byteLength).toBe(fileLimit);
    expect(parsed.input.mode).toBe("create");
    expect(parsed.input.mode === "create" && parsed.input.title).toBe(
      createInput.title,
    );
  });

  it("rejects a decoded byte above the cap even when the encoded length fits", async () => {
    const contentBase64 = Buffer.alloc(fileLimit + 1).toString("base64");
    expect(contentBase64.length).toBe(4 * Math.ceil(fileLimit / 3));
    const body = JSON.stringify({ ...createInput, contentBase64 });
    const headers = { "Content-Length": String(Buffer.byteLength(body)) };
    await expectFailure(POST(request(body, { headers })), 413, "too_large");
    expect(auth).not.toHaveBeenCalled();
  });

  it("times out a stalled browser body and cancels the read", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const response = POST(request(body));
    await vi.advanceTimersByTimeAsync(30_000);
    await expectFailure(response, 408, "request_timeout");
    expect(cancel).toHaveBeenCalledOnce();
    expect(auth).not.toHaveBeenCalled();
  });

  it("cancels an aborted browser body before auth or dispatch", async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const response = POST(request(body, { signal: controller.signal }));
    controller.abort();
    await expectFailure(response, 400, "invalid_request");
    expect(cancel).toHaveBeenCalledOnce();
    expect(auth).not.toHaveBeenCalled();
  });

  it.each([createInput, appendInput])(
    "stops a cancelled $mode while authorization is stalled",
    async (input) => {
      vi.useFakeTimers();
      const caller = new AbortController();
      const authorizing = deferred<AbortSignal>();
      const pendingSession = deferred<ReturnType<typeof session>>();
      auth.mockImplementationOnce((signal) => {
        authorizing.resolve(signal);
        return pendingSession.promise;
      });
      const response = POST(
        request(JSON.stringify(input), { signal: caller.signal }),
      );
      const settled = vi.fn();
      void response.then(settled, settled);

      const signal = await authorizing.promise;
      caller.abort();
      await vi.advanceTimersByTimeAsync(0);
      expect(signal.aborted).toBe(true);
      expect(settled).toHaveBeenCalledOnce();
      await expectFailure(response, 400, "invalid_request");

      pendingSession.resolve(session());
      await vi.advanceTimersByTimeAsync(0);
      expect(auth).toHaveBeenCalledOnce();
      expect(dataApi).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    },
  );

  it("propagates cancellation to the scoped predecessor read", async () => {
    const controller = new AbortController();
    const requested = deferred<AbortSignal>();
    dataApi.mockImplementationOnce((_input, init) => {
      const signal = init?.signal;
      if (!signal)
        throw new Error("Expected a signal for the metadata request");
      requested.resolve(signal);
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      });
    });
    const response = POST(
      request(JSON.stringify(appendInput), { signal: controller.signal }),
    );
    const metadataSignal = await requested.promise;
    controller.abort();
    await expectFailure(response, 400, "invalid_request");
    expect(metadataSignal.aborted).toBe(true);
    expect(calls).toEqual([]);
  });

  it("keeps the worker deadline and returns an ambiguous outcome on timeout", async () => {
    vi.useFakeTimers();
    auth.mockImplementationOnce(() => new Promise(() => {}));
    const response = POST(request());
    await vi.advanceTimersByTimeAsync(30_000);
    await expectFailure(response, 503, "unavailable");
    expect(calls).toEqual([]);
  });

  it("closes a pending worker exchange on browser cancellation after dispatch", async () => {
    const dispatched = deferred<void>();
    const closed = deferred<void>();
    serve = (response) => {
      response.once("close", () => closed.resolve());
      dispatched.resolve();
    };
    const controller = new AbortController();
    const response = POST(request(undefined, { signal: controller.signal }));
    await dispatched.promise;
    controller.abort();
    await expectFailure(response, 400, "invalid_request");
    await closed.promise;
    expectWorkerPayload(createPayload);
  });
});
