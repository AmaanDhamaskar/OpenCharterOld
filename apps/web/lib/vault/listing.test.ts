import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getVaultSession } from "../auth/session";
import {
  getVaultDocument,
  getVaultVersion,
  listVaultDocuments,
  listVaultVersions,
} from "./listing";

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getVaultSession: vi.fn() }));

const id = (suffix: string) =>
  `10000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const company = id("1");
const otherCompany = id("2");
const actor = id("3");
const selection = { workspaceScope: "record", documentId: id("a") } as const;
const postgresTimestamp = "2026-12-10T00:30:00.12345+00:00";
const timestamp = "2026-12-10T00:30:00.123450Z";
const session = vi.mocked(getVaultSession);
const upstream = vi.fn<typeof fetch>();

function versionIdentity(
  versionNumber: number,
  documentId = selection.documentId,
) {
  return {
    id: id(String(20 + versionNumber)),
    company_id: company,
    document_id: documentId,
    version_number: versionNumber,
  };
}

function version(versionNumber: number) {
  return {
    ...versionIdentity(versionNumber),
    media_type: "application/pdf",
    size_bytes: 12,
    created_at: postgresTimestamp,
    created_by: actor,
  };
}

function document(documentId = selection.documentId) {
  return {
    id: documentId,
    company_id: company,
    workspace_scope: "record",
    title: " Fictional minutes 🌱 ",
    folder: "formation",
    metadata_revision: 2,
    privileged: false,
    created_at: postgresTimestamp,
    updated_at: postgresTimestamp,
    head: [versionIdentity(3, documentId)],
    tags: ["board minutes", "seed"].map((tag) => ({
      company_id: company,
      document_id: documentId,
      tag,
    })),
  };
}

function respond(data: unknown) {
  upstream.mockResolvedValueOnce(Response.json(data));
}

function queryAt(index: number) {
  return (upstream.mock.calls[index][0] as URL).searchParams;
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-publishable-key");
  vi.stubGlobal("fetch", upstream);
  session.mockResolvedValue({
    status: "authorized",
    companyId: company,
    userId: actor,
    bearer: "Bearer synthetic.verified.member",
    expiry: Date.now() + 30_000,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("scopes the explicit catalog projection and returns a matching head and revision", async () => {
  respond([document()]);
  await expect(
    getVaultDocument({
      ...selection,
      documentId: selection.documentId.toUpperCase(),
    }),
  ).resolves.toMatchObject({
    id: selection.documentId,
    company_id: company,
    title: document().title,
    metadata_revision: 2,
    tags: ["board minutes", "seed"],
    created_at: timestamp,
    updated_at: timestamp,
    head: versionIdentity(3),
  });
  const [[url, options]] = upstream.mock.calls;
  expect((url as URL).origin).toBe("https://fixture.invalid");
  expect((url as URL).pathname).toBe("/rest/v1/documents");
  expect(options).toMatchObject({
    cache: "no-store",
    redirect: "error",
    signal: session.mock.calls[0][0],
    headers: {
      Authorization: "Bearer synthetic.verified.member",
      apikey: "synthetic-publishable-key",
      "Cache-Control": "no-store",
      Prefer: "timezone=UTC",
    },
  });
  const query = queryAt(0);
  expect(Object.fromEntries(query)).toMatchObject({
    company_id: `eq.${company}`,
    workspace_scope: "eq.record",
    id: `eq.${selection.documentId}`,
    limit: "2",
    "tags.company_id": `eq.${company}`,
    "tags.order": "tag.asc",
    "tags.limit": "21",
    "head.company_id": `eq.${company}`,
    "head.order": "version_number.desc",
    "head.limit": "1",
  });
  expect(query.get("select")).toBe(
    "id,company_id,title,folder,workspace_scope,privileged,metadata_revision,created_at,updated_at," +
      "tags:document_tags!document_tags_company_id_document_id_fkey(company_id,document_id,tag)," +
      "head:document_versions!document_versions_company_id_document_id_fkey(id,company_id,document_id,version_number)",
  );
});

it("pages equal creation times by descending UUID and preserves microseconds", async () => {
  const older = {
    ...document(id("f")),
    created_at: "2026-12-10T00:30:00.123449+00:00",
  };
  respond([document(id("b")), document()]);
  respond([document(), older]);
  respond([older]);
  respond([]);
  const filter = {
    workspaceScope: "record",
    folder: "formation",
    limit: 1,
  } as const;
  const first = await listVaultDocuments(filter);
  const second = await listVaultDocuments({
    ...filter,
    cursor: first.nextCursor!,
  });
  const third = await listVaultDocuments({
    ...filter,
    cursor: second.nextCursor!,
  });
  expect(first.items.map((row) => row.id)).toEqual([id("b")]);
  expect(first.nextCursor).toEqual({ createdAt: timestamp, id: id("b") });
  expect(second.items.map((row) => row.id)).toEqual([selection.documentId]);
  expect(second.nextCursor).toEqual({
    createdAt: timestamp,
    id: selection.documentId,
  });
  expect(third.items.map((row) => row.id)).toEqual([id("f")]);
  expect(third.items[0].created_at).toBe("2026-12-10T00:30:00.123449Z");
  expect(third.nextCursor).toBeNull();
  await expect(listVaultDocuments(filter)).resolves.toEqual({
    items: [],
    nextCursor: null,
  });
  expect(Object.fromEntries(queryAt(1))).toMatchObject({
    limit: "2",
    order: "created_at.desc,id.desc",
    folder: "eq.formation",
    or: `(created_at.lt.${timestamp},and(created_at.eq.${timestamp},id.lt.${id("b")}))`,
  });
  expect(queryAt(2).get("or")).toBe(
    `(created_at.lt.${timestamp},and(created_at.eq.${timestamp},id.lt.${selection.documentId}))`,
  );
});

it("bounds the default and largest pages without counting inaccessible rows", async () => {
  respond([]);
  respond([]);
  await listVaultDocuments({ workspaceScope: "record" });
  await listVaultDocuments({ workspaceScope: "record", limit: 50 });
  expect(queryAt(0).get("limit")).toBe("21");
  expect(queryAt(1).get("limit")).toBe("51");
  expect(queryAt(1).has("folder")).toBe(false);
});

it("returns bounded history and keeps the head independent of the history cursor", async () => {
  respond([{ ...document(), versions: [version(3), version(2)] }]);
  respond([{ ...document(), versions: [version(2), version(1)] }]);
  respond([{ ...document(), versions: [version(1)] }]);
  respond([{ ...document(), versions: [] }]);
  const first = await listVaultVersions({ ...selection, limit: 1 });
  const second = await listVaultVersions({
    ...selection,
    limit: 1,
    cursor: first!.nextCursor!,
  });
  const third = await listVaultVersions({
    ...selection,
    limit: 1,
    cursor: second!.nextCursor!,
  });
  expect(first).toMatchObject({
    document: { metadata_revision: 2, head: versionIdentity(3) },
    items: [versionIdentity(3)],
    nextCursor: 3,
  });
  expect(second).toMatchObject({
    document: { head: versionIdentity(3) },
    items: [versionIdentity(2)],
    nextCursor: 2,
  });
  expect(third).toMatchObject({
    items: [versionIdentity(1)],
    nextCursor: null,
  });
  await expect(
    listVaultVersions({ ...selection, cursor: 1 }),
  ).resolves.toMatchObject({ items: [], nextCursor: null });
  expect(Object.fromEntries(queryAt(1))).toMatchObject({
    id: `eq.${selection.documentId}`,
    "versions.document_id": `eq.${selection.documentId}`,
    "versions.company_id": `eq.${company}`,
    "versions.order": "version_number.desc",
    "versions.limit": "2",
    "versions.version_number": "lt.3",
  });
  const projection = queryAt(1).get("select");
  expect(projection).toContain(
    "versions:document_versions!document_versions_company_id_document_id_fkey(id,company_id,document_id,version_number,media_type,size_bytes,created_at,created_by)",
  );
  expect(projection).not.toMatch(
    /\*|content_sha256|encrypted_payload|company_keys/u,
  );
});

it("selects the exact version independently of the current head", async () => {
  respond([{ ...document(), versions: [version(1)] }]);
  await expect(
    getVaultVersion({ ...selection, versionId: version(1).id }),
  ).resolves.toMatchObject({
    document: { id: selection.documentId, head: versionIdentity(3) },
    version: { ...version(1), created_at: timestamp },
  });
  expect(queryAt(0).get("versions.id")).toBe(`eq.${version(1).id}`);
});

it("resolves a profile version reference to its parent in the same workspace", async () => {
  respond([{ ...document(), versions: [version(1)] }]);
  const versionId = version(1).id;
  await expect(
    getVaultVersion({ workspaceScope: "record", versionId }),
  ).resolves.toMatchObject({
    document: { id: selection.documentId },
    version: { id: versionId, document_id: selection.documentId },
  });
  const query = queryAt(0);
  expect(query.get("select")).toContain(
    "versions:document_versions!document_versions_company_id_document_id_fkey!inner(",
  );
  expect(query.get("versions.id")).toBe(`eq.${versionId}`);
  expect(query.has("id")).toBe(false);
  expect(query.has("versions.document_id")).toBe(false);
});

it("represents missing and inaccessible documents and exact versions the same way", async () => {
  respond([]);
  respond([]);
  respond([]);
  respond([]);
  await expect(getVaultDocument(selection)).resolves.toBeNull();
  await expect(listVaultVersions(selection)).resolves.toBeNull();
  await expect(
    getVaultVersion({ ...selection, versionId: version(1).id }),
  ).resolves.toBeNull();
  await expect(
    getVaultVersion({ workspaceScope: "record", versionId: version(1).id }),
  ).resolves.toBeNull();
});

it.each([
  { ...selection, companyId: otherCompany },
  { ...selection, bearer: "fixture" },
  { ...selection, documentId: "not-a-uuid" },
  { ...selection, workspaceScope: "all" },
])(
  "rejects invalid or caller-supplied authority fields before I/O",
  async (input) => {
    await expect(getVaultDocument(input as never)).rejects.toMatchObject({
      code: "invalid_request",
    });
    expect(session).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
  },
);

it("rejects malformed folder, page and exact version inputs before I/O", async () => {
  for (const fields of [
    { folder: "other" },
    { limit: 0 },
    { limit: 51 },
    { limit: "2" },
    { cursor: { createdAt: "2026-02-30T00:00:00Z", id: selection.documentId } },
    {
      cursor: {
        createdAt: `${timestamp},or(injected)`,
        id: selection.documentId,
      },
    },
  ]) {
    await expect(
      listVaultDocuments({ workspaceScope: "record", ...fields } as never),
    ).rejects.toMatchObject({ code: "invalid_request" });
  }
  await expect(
    listVaultVersions({ ...selection, cursor: 2.5 }),
  ).rejects.toMatchObject({ code: "invalid_request" });
  await expect(
    getVaultVersion({ ...selection, versionId: "bad" }),
  ).rejects.toMatchObject({ code: "invalid_request" });
  expect(session).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});

it("rejects a year-zero catalog cursor before I/O", async () => {
  await expect(
    listVaultDocuments({
      workspaceScope: "record",
      cursor: {
        createdAt: "0000-01-01T00:00:00.123456Z",
        id: selection.documentId,
      },
    }),
  ).rejects.toMatchObject({ code: "invalid_request" });
  expect(session).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});

it.each([
  ["wrong tenant", [{ ...document(), company_id: otherCompany }]],
  ["wrong workspace", [{ ...document(), workspace_scope: "legal" }]],
  ["invalid privilege", [{ ...document(), privileged: true }]],
  ["wrong document", [document(id("b"))]],
  ["wrong revision", [{ ...document(), metadata_revision: 0 }]],
  [
    "bad timestamp",
    [{ ...document(), created_at: "2026-06-31T03:01:00+00:00" }],
  ],
  [
    "year-zero timestamp",
    [{ ...document(), created_at: "0000-01-01T00:00:00+00:00" }],
  ],
  ["invalid UTF-16", [{ ...document(), title: "\ud800" }]],
  ["blank title", [{ ...document(), title: " \t\n" }]],
  ["unexpected payload", [{ ...document(), encrypted_payload: "synthetic" }]],
  ["wrong head", [{ ...document(), head: [versionIdentity(3, id("b"))] }]],
  ["missing head", [{ ...document(), head: [] }]],
  [
    "wrong tag tenant",
    [
      {
        ...document(),
        tags: [{ ...document().tags[0], company_id: otherCompany }],
      },
    ],
  ],
  [
    "wrong tag document",
    [
      {
        ...document(),
        tags: [{ ...document().tags[0], document_id: id("b") }],
      },
    ],
  ],
  [
    "duplicate tags",
    [{ ...document(), tags: [document().tags[0], document().tags[0]] }],
  ],
  [
    "wrong tag order",
    [{ ...document(), tags: [...document().tags].reverse() }],
  ],
  [
    "malformed tag",
    [{ ...document(), tags: [{ ...document().tags[0], tag: "two  spaces" }] }],
  ],
  ["ambiguous document", [document(), document()]],
])("fails closed on a %s response", async (_case, data) => {
  respond(data);
  await expect(getVaultDocument(selection)).rejects.toMatchObject({
    code: "invalid_response",
  });
});

it("rejects out-of-order, overfull, out-of-cursor and wrong-folder pages", async () => {
  const list = {
    workspaceScope: "record",
    folder: "formation",
    limit: 1,
  } as const;
  for (const data of [
    [document(), document(id("b"))],
    [document(id("c")), document(id("b")), document()],
    [{ ...document(), folder: "tax" }],
  ]) {
    respond(data);
    await expect(listVaultDocuments(list)).rejects.toMatchObject({
      code: "invalid_response",
    });
  }
  respond([document()]);
  await expect(
    listVaultDocuments({
      ...list,
      cursor: { id: selection.documentId, createdAt: timestamp },
    }),
  ).rejects.toMatchObject({ code: "invalid_response" });
});

it("rejects wrong version identities, ordering, bounds and head consistency", async () => {
  for (const versions of [
    [{ ...version(3), company_id: otherCompany }],
    [{ ...version(3), document_id: id("b") }],
    [{ ...version(3), id: id("ffe") }],
    [{ ...version(3), size_bytes: 8 * 1024 * 1024 + 1 }],
    [{ ...version(3), media_type: "text/html; charset=UTF-8" }],
    [version(3), version(1), version(2)],
    [version(3), version(3)],
    [version(4), version(3)],
    [version(2)],
    [],
  ]) {
    respond([{ ...document(), versions }]);
    await expect(listVaultVersions(selection)).rejects.toMatchObject({
      code: "invalid_response",
    });
  }
  respond([{ ...document(), versions: [version(2)] }]);
  await expect(
    listVaultVersions({ ...selection, cursor: 2 }),
  ).rejects.toMatchObject({ code: "invalid_response" });
  respond([{ ...document(), versions: [version(2)] }]);
  await expect(
    getVaultVersion({ ...selection, versionId: version(1).id }),
  ).rejects.toMatchObject({ code: "invalid_response" });
  respond([{ ...document(), versions: [] }]);
  await expect(
    getVaultVersion({ ...selection, versionId: version(3).id }),
  ).rejects.toMatchObject({ code: "invalid_response" });
});

it("rechecks the session and tenant for every read, including after revocation", async () => {
  respond([document()]);
  await expect(getVaultDocument(selection)).resolves.toMatchObject({
    company_id: company,
  });
  session.mockResolvedValueOnce({ status: "forbidden" });
  await expect(getVaultDocument(selection)).rejects.toMatchObject({
    code: "forbidden",
  });
  session.mockResolvedValueOnce({
    status: "authorized",
    companyId: otherCompany,
    userId: id("ef"),
    bearer: "Bearer synthetic.other.member",
    expiry: Date.now() + 30_000,
  });
  respond([]);
  await expect(getVaultDocument(selection)).resolves.toBeNull();
  expect(queryAt(1).get("company_id")).toBe(`eq.${otherCompany}`);
  expect(upstream.mock.calls[1][1]?.headers).toMatchObject({
    Authorization: "Bearer synthetic.other.member",
  });
  expect(session).toHaveBeenCalledTimes(3);
  expect(upstream).toHaveBeenCalledTimes(2);
});

it("denies missing and expired credentials before sending a catalog request", async () => {
  session.mockResolvedValueOnce({ status: "unauthenticated" });
  session.mockResolvedValueOnce({
    status: "authorized",
    companyId: company,
    userId: actor,
    bearer: "Bearer synthetic.expired.member",
    expiry: Date.now(),
  });
  await expect(getVaultDocument(selection)).rejects.toMatchObject({
    code: "unauthenticated",
  });
  await expect(getVaultDocument(selection)).rejects.toMatchObject({
    code: "unauthenticated",
  });
  expect(upstream).not.toHaveBeenCalled();
});

it("discards a response if the verified session expired during the request", async () => {
  vi.useFakeTimers();
  const expiry = Date.now() + 100;
  session.mockResolvedValueOnce({
    status: "authorized",
    companyId: company,
    userId: actor,
    bearer: "Bearer synthetic.verified.member",
    expiry,
  });
  upstream.mockImplementationOnce(async () => {
    vi.setSystemTime(expiry);
    return Response.json([document()]);
  });
  await expect(getVaultDocument(selection)).rejects.toMatchObject({
    code: "unauthenticated",
  });
});

it.each([
  [401, "unauthenticated"],
  [403, "forbidden"],
  [500, "unavailable"],
])("maps HTTP %d without revealing the upstream body", async (status, code) => {
  upstream.mockResolvedValueOnce(
    Response.json({ detail: "synthetic upstream detail" }, { status }),
  );
  const error: unknown = await getVaultDocument(selection).catch(
    (error: unknown) => error,
  );
  expect(error).toMatchObject({ code });
  expect(String(error)).not.toContain("synthetic upstream detail");
});

it("rejects unusable configuration and maps transport failures without exposing details", async () => {
  vi.stubEnv(
    "NEXT_PUBLIC_SUPABASE_URL",
    "https://fixture.invalid/unexpected-path",
  );
  await expect(getVaultDocument(selection)).rejects.toMatchObject({
    code: "unavailable",
  });
  expect(session).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.invalid");
  upstream.mockRejectedValueOnce(new Error("synthetic transport detail"));
  await expect(getVaultDocument(selection)).rejects.toMatchObject({
    code: "unavailable",
    message: "The vault is unavailable.",
  });
});

it("rejects malformed JSON, wrong response types and streamed oversize", async () => {
  const cancel = vi.fn();
  upstream.mockResolvedValueOnce(
    new Response("{not JSON}", {
      headers: { "content-type": "application/json" },
    }),
  );
  upstream.mockResolvedValueOnce(
    new Response("[]", { headers: { "content-type": "text/html" } }),
  );
  upstream.mockResolvedValueOnce(
    new Response(
      new ReadableStream({
        start: (controller) => controller.enqueue(new Uint8Array(513 * 1024)),
        cancel,
      }),
      { headers: { "content-type": "application/json" } },
    ),
  );
  for (let attempt = 0; attempt < 3; attempt++) {
    await expect(getVaultDocument(selection)).rejects.toMatchObject({
      code: "invalid_response",
    });
  }
  expect(cancel).toHaveBeenCalledOnce();
});

it("applies the deadline and aborts I/O", async () => {
  vi.useFakeTimers();
  upstream.mockImplementationOnce(() => new Promise(() => {}));
  const assertion = expect(getVaultDocument(selection)).rejects.toMatchObject({
    code: "timeout",
  });
  await vi.advanceTimersByTimeAsync(10_000);
  await assertion;
  expect(upstream.mock.calls[0][1]?.signal?.aborted).toBe(true);
});

it("withholds a version if the transport becomes unsafe during its response", async () => {
  let allowed = true;
  const requestFetch = vi.fn<typeof fetch>(async () => {
    allowed = false;
    return Response.json([{ ...document(), versions: [version(3)] }]);
  });
  const checkBeforeFetch = () => {
    if (!allowed) throw new Error("Synthetic dispatch denied");
  };

  await expect(
    getVaultVersion(
      { ...selection, versionId: version(3).id, expectedCompanyId: company },
      {
        expectedUserId: actor,
        expectedBearer: "Bearer synthetic.verified.member",
        signal: new AbortController().signal,
        checkBeforeFetch,
        requestFetch,
      },
    ),
  ).rejects.toMatchObject({
    code: "unavailable",
    message: "The vault is unavailable.",
  });
  expect(requestFetch).toHaveBeenCalledOnce();
  expect(upstream).not.toHaveBeenCalled();
});

it("refuses to query when the fresh session switched away from the route company", async () => {
  const expected = { ...selection, expectedCompanyId: otherCompany };
  await expect(getVaultDocument(expected)).rejects.toMatchObject({
    code: "forbidden",
  });
  await expect(
    getVaultVersion({ ...expected, versionId: id("25") }),
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(listVaultVersions(expected)).rejects.toMatchObject({
    code: "forbidden",
  });
  await expect(
    listVaultDocuments({
      workspaceScope: expected.workspaceScope,
      expectedCompanyId: expected.expectedCompanyId,
    }),
  ).rejects.toMatchObject({ code: "forbidden" });
  expect(upstream).not.toHaveBeenCalled();
});
