import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEquityLedgerSession } from "../auth/session";
import { withAuthorizedEquityExport } from "./export-authorization";

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../auth/config", () => ({
  supabaseConfig: () => ({ url: "https://synthetic.example", key: "fake-key" }),
}));
vi.mock("../auth/session", () => ({ getEquityLedgerSession: vi.fn() }));
vi.mock("../auth/supabase", () => ({
  createSessionClient: async () => ({ auth: { getUser } }),
}));

const companyId = "10000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000002";
const otherId = "10000000-0000-4000-8000-000000000003";
const grant = {
  company_id: companyId,
  user_id: userId,
  id: "10000000-0000-4000-8000-000000000004",
  updated_at: "2026-12-01T12:00:00.123456+00:00",
  role: "member" as const,
  workspace_scopes: ["equity"],
};
const session = {
  status: "authorized" as const,
  companyId,
  userId,
  bearer: "Bearer fake-caller",
  expiry: 0,
};
const selected = {
  companyId,
  userId,
  membershipId: grant.id,
  membershipUpdatedAt: grant.updated_at,
  role: grant.role,
  workspaceScopes: grant.workspace_scopes,
  revision: "2",
};
const metadata = {
  as_of: "2017-01-01",
  generated_at: "2017-01-01t00:59:60.123456789+01:00",
  comments: ["Fictional 🐙\nline", "", "Fictional 🐙\nline"],
};
const import_manifest = { ledger_revision: "1", metadata };
const importReceipt = {
  company_id: companyId,
  actor_id: userId,
  membership_id: grant.id,
  membership_updated_at: grant.updated_at,
  ledger_revision: "2",
  format: "ocf",
  audit_id: "10000000-0000-4000-8000-000000000005",
  authorized_at: "2026-12-01T12:00:00.123457+00:00",
  import_manifest,
};
const issuer = {
  id: "fictional-issuer",
  object_type: "ISSUER",
  legal_name: "Fictional Export Company",
  formation_date: "2016-02-29",
  country_of_formation: "US",
};
const stockClass = {
  id: "fictional-class",
  object_type: "STOCK_CLASS",
  name: "Fictional common stock",
  class_type: "COMMON",
  default_id_prefix: "FC-",
  initial_shares_authorized: "9007199254740993.00000",
  votes_per_share: "+1.000",
  seniority: "0",
};

function row(
  payload: typeof issuer | typeof stockClass,
  revision: number,
  source: string,
) {
  return {
    company_id: companyId,
    id: `10000000-0000-4000-8000-${String(100 + revision).padStart(12, "0")}`,
    ledger_revision: String(revision),
    position: 1,
    source,
    object_type: payload.object_type,
    ocf_id: payload.id,
    payload,
  };
}

const imported = [row(issuer, 1, "external"), row(stockClass, 2, "native")];
const native = [row(issuer, 1, "native"), row(stockClass, 2, "native")];
const fetchMock = vi.fn<typeof fetch>();
const verifySession = vi.mocked(getEquityLedgerSession);
const authorizationPosts = () =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
const prepare = vi.fn((value: unknown) => value);

function rows(data: unknown[], total = data.length) {
  return Response.json(data, {
    status: total > data.length ? 206 : 200,
    headers: {
      "Content-Range": total === 0 ? "*/0" : `0-${data.length - 1}/${total}`,
      "Preference-Applied": "count=exact, timezone=UTC",
    },
  });
}

function headRows(objects: typeof imported) {
  const head = objects.at(-1);
  return rows(
    head
      ? [
          {
            company_id: head.company_id,
            id: head.id,
            ledger_revision: head.ledger_revision,
            position: head.position,
          },
        ]
      : [],
    objects.length,
  );
}

function queueAuthority(
  objects: typeof imported,
  membership = [grant],
  passes = 2,
) {
  for (let pass = 0; pass < passes; pass++) {
    fetchMock
      .mockResolvedValueOnce(headRows(objects))
      .mockResolvedValueOnce(rows(membership));
  }
}

function queueSnapshot(objects = imported) {
  fetchMock
    .mockResolvedValueOnce(rows([grant]))
    .mockResolvedValueOnce(headRows(objects));
  if (objects.length) fetchMock.mockResolvedValueOnce(rows(objects));
  queueAuthority(objects);
}

function json(
  body: string | Uint8Array<ArrayBuffer>,
  headers: Record<string, string> = {},
) {
  return new Response(body, {
    headers: { "Content-Type": "application/json", ...headers },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  session.expiry = Date.now() + 60_000;
  verifySession.mockResolvedValue(session);
  getUser.mockResolvedValue({
    data: { user: { id: userId, is_anonymous: false } },
    error: null,
  });
  prepare.mockImplementation((value) => value);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("withAuthorizedEquityExport", () => {
  it("audits exactly one bound OCF export after an import and native posting", async () => {
    queueSnapshot();
    fetchMock.mockResolvedValueOnce(Response.json(importReceipt));
    const result = await withAuthorizedEquityExport(
      { selection: selected, format: "ocf" },
      (authorized) => {
        expect(getUser).toHaveBeenCalledTimes(1);
        expect(authorized).toEqual({
          snapshot: { companyId, revision: "2", objects: imported },
          selection: selected,
          receipt: importReceipt,
        });
        queueAuthority(imported);
        return "fictional prepared export";
      },
    );
    expect(result).toBe("fictional prepared export");
    expect(authorizationPosts()).toEqual([
      [
        new URL(
          "https://synthetic.example/rest/v1/rpc/authorize_equity_export",
        ),
        expect.objectContaining({
          method: "POST",
          cache: "no-store",
          redirect: "error",
          signal: verifySession.mock.calls[0][0],
          headers: expect.objectContaining({
            Authorization: session.bearer,
            apikey: "fake-key",
            "Cache-Control": "no-store",
            "Accept-Encoding": "identity",
          }),
          body: JSON.stringify({
            p_format: "ocf",
            p_company_id: companyId,
            p_actor_id: userId,
            p_membership_id: grant.id,
            p_membership_updated_at: grant.updated_at,
            p_ledger_revision: "2",
          }),
        }),
      ],
    ]);
    expect(getUser.mock.calls).toEqual([["fake-caller"], ["fake-caller"]]);
    expect(verifySession).toHaveBeenCalledTimes(3);
  });

  it("accepts retained comments near the context limit and decodes a split UTF-8 sequence", async () => {
    const note = "🐙".repeat(4_000);
    const receipt = {
      ...importReceipt,
      import_manifest: {
        ...import_manifest,
        metadata: { ...metadata, comments: [note, note, note, note] },
      },
    };
    const bytes = new TextEncoder().encode(JSON.stringify(receipt));
    const split = bytes.indexOf(0xf0) + 1;
    const response = new Response(
      new ReadableStream({
        start(stream) {
          stream.enqueue(bytes.subarray(0, split));
          stream.enqueue(bytes.subarray(split));
          stream.close();
        },
      }),
      {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": String(bytes.byteLength),
        },
      },
    );
    queueSnapshot();
    fetchMock.mockResolvedValueOnce(response);
    queueAuthority(imported);
    await expect(
      withAuthorizedEquityExport(
        { selection: selected, format: "ocf" },
        ({ receipt }) =>
          receipt.import_manifest?.metadata.comments?.join("") ===
          note.repeat(4),
      ),
    ).resolves.toBe(true);
  });

  it.each([
    { format: "ocf", objects: native, context: null },
    { format: "csv", objects: imported, context: null },
    { format: "ocf", objects: [], context: null },
    {
      format: "ocf",
      objects: imported.slice(0, 1),
      context: {
        ...import_manifest,
        metadata: {
          as_of: metadata.as_of,
          generated_at: metadata.generated_at,
        },
      },
    },
    {
      format: "ocf",
      objects: imported.slice(0, 1),
      context: { ...import_manifest, metadata: { ...metadata, comments: [] } },
    },
  ])(
    "binds $format with history of $objects.length objects and preserves optional metadata",
    async ({ format, objects, context }) => {
      const revision = objects.at(-1)?.ledger_revision ?? "0";
      const selection = { ...selected, revision };
      const receipt = {
        ...importReceipt,
        format,
        import_manifest: context,
        ledger_revision: revision,
      };
      queueSnapshot(objects);
      fetchMock.mockResolvedValueOnce(Response.json(receipt));
      queueAuthority(objects);
      await expect(
        withAuthorizedEquityExport({ selection, format }, prepare),
      ).resolves.toEqual({
        snapshot: { companyId, revision, objects },
        selection,
        receipt,
      });
      expect(authorizationPosts()).toHaveLength(1);
    },
  );

  it.each([
    ["format", { format: "csv" }],
    ["company", { company_id: otherId }],
    ["actor", { actor_id: otherId }],
    ["grant", { membership_id: otherId }],
    [
      "grant microsecond",
      { membership_updated_at: "2026-12-01T12:00:00.123457+00:00" },
    ],
    ["head", { ledger_revision: "1" }],
    ["numeric head", { ledger_revision: 2 }],
    ["audit ID", { audit_id: null }],
    ["audit date", { authorized_at: "2026-02-29T12:00:00+00:00" }],
    ["absent import", { import_manifest: null }],
    [
      "import revision",
      { import_manifest: { ...import_manifest, ledger_revision: "2" } },
    ],
    [
      "civil date",
      {
        import_manifest: {
          ...import_manifest,
          metadata: { ...metadata, as_of: "2017-02-29" },
        },
      },
    ],
    [
      "invalid leap second",
      {
        import_manifest: {
          ...import_manifest,
          metadata: { ...metadata, generated_at: "2017-01-02T00:59:60+01:00" },
        },
      },
    ],
    [
      "null comment",
      {
        import_manifest: {
          ...import_manifest,
          metadata: { ...metadata, comments: [null] },
        },
      },
    ],
    [
      "private field",
      {
        import_manifest: {
          ...import_manifest,
          metadata: {
            ...metadata,
            private_context: "synthetic private marker",
          },
        },
      },
    ],
    ["missing field", { audit_id: undefined }],
  ])(
    "withholds the snapshot for a substituted or invalid %s",
    async (_label, patch) => {
      queueSnapshot();
      fetchMock.mockResolvedValueOnce(
        Response.json({ ...importReceipt, ...patch }),
      );
      await expect(
        withAuthorizedEquityExport(
          { selection: selected, format: "ocf" },
          prepare,
        ),
      ).rejects.toMatchObject({
        code: "unavailable",
        message: "The Equity ledger is unavailable.",
      });
      expect(prepare).not.toHaveBeenCalled();
      expect(authorizationPosts()).toHaveLength(1);
    },
  );

  it.each([
    { format: "ocf", objects: native },
    {
      format: "ocf",
      objects: [native[0], { ...native[1], source: "external" }],
    },
    { format: "csv", objects: imported },
  ])(
    "denies import context for a $format snapshot where it is inapplicable",
    async ({ format, objects }) => {
      queueSnapshot(objects);
      fetchMock.mockResolvedValueOnce(
        Response.json({ ...importReceipt, format }),
      );
      await expect(
        withAuthorizedEquityExport({ selection: selected, format }, prepare),
      ).rejects.toMatchObject({ code: "unavailable" });
      expect(prepare).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["array result", () => Response.json([importReceipt])],
    [
      "redirect response",
      () => Response.redirect("https://elsewhere.example/fixture"),
    ],
    [
      "audit failure",
      () =>
        Response.json(
          { code: "P0001", message: "synthetic private marker" },
          { status: 500 },
        ),
    ],
    [
      "RPC stale revision",
      () => Response.json({ code: "P0002" }, { status: 500 }),
    ],
    [
      "rollback receipt",
      () =>
        Response.json(importReceipt, {
          headers: { "Preference-Applied": "tx=rollback" },
        }),
    ],
    [
      "duplicate receipt field",
      () => json(`{"format":"ocf",${JSON.stringify(importReceipt).slice(1)}`),
    ],
    [
      "duplicate escaped metadata field",
      () =>
        json(
          JSON.stringify(importReceipt).replace(
            '"as_of":',
            '"as_\\u006ff":"2017-01-01","as_of":',
          ),
        ),
    ],
    ["truncated JSON", () => json(JSON.stringify(importReceipt).slice(0, -1))],
    [
      "truncated framing",
      () => json(JSON.stringify(importReceipt), { "Content-Length": "1200" }),
    ],
    ["invalid UTF-8", () => json(new Uint8Array([0xff]))],
    ["wrong media type", () => new Response(JSON.stringify(importReceipt))],
    [
      "compressed body",
      () => json(JSON.stringify(importReceipt), { "Content-Encoding": "gzip" }),
    ],
    [
      "oversized declared body",
      () => json(JSON.stringify(importReceipt), { "Content-Length": "999999" }),
    ],
    [
      "oversized streamed body",
      () =>
        json(
          JSON.stringify({
            ...importReceipt,
            import_manifest: {
              ...import_manifest,
              metadata: { ...metadata, comments: ["🟣".repeat(17_000)] },
            },
          }),
        ),
    ],
  ] as const)("fails closed for %s", async (_label, response) => {
    queueSnapshot();
    fetchMock.mockResolvedValueOnce(response());
    await expect(
      withAuthorizedEquityExport(
        { selection: selected, format: "ocf" },
        prepare,
      ),
    ).rejects.toMatchObject({
      code: "unavailable",
      message: "The Equity ledger is unavailable.",
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(authorizationPosts()).toHaveLength(1);
  });

  it.each([
    {
      selection: { ...selected, companyId: otherId },
      format: "ocf",
      code: "forbidden",
    },
    {
      selection: { ...selected, userId: otherId },
      format: "ocf",
      code: "forbidden",
    },
    {
      selection: { ...selected, revision: "1" },
      format: "ocf",
      code: "changed",
    },
    {
      selection: { ...selected, membershipId: otherId },
      format: "ocf",
      code: "changed",
    },
    { selection: selected, format: "OCF", code: "invalid_request" },
  ])(
    "denies a changed or invalid selection before audit ($code)",
    async ({ code, ...input }) => {
      queueSnapshot();
      await expect(
        withAuthorizedEquityExport(input, prepare),
      ).rejects.toMatchObject({ code });
      expect(prepare).not.toHaveBeenCalled();
      expect(authorizationPosts()).toHaveLength(0);
    },
  );

  it("denies an anonymous Auth user before audit even with a matching grant", async () => {
    queueSnapshot();
    getUser.mockResolvedValueOnce({
      data: { user: { id: userId, is_anonymous: true } },
      error: null,
    });
    await expect(
      withAuthorizedEquityExport(
        { selection: selected, format: "ocf" },
        prepare,
      ),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(prepare).not.toHaveBeenCalled();
    expect(authorizationPosts()).toHaveLength(0);
  });

  it.each([
    { status: 401, code: "unauthenticated" },
    { status: 403, code: "forbidden" },
  ])("withholds data on an RPC denial ($status)", async ({ status, code }) => {
    queueSnapshot();
    fetchMock.mockResolvedValueOnce(Response.json(importReceipt, { status }));
    await expect(
      withAuthorizedEquityExport(
        { selection: selected, format: "ocf" },
        prepare,
      ),
    ).rejects.toMatchObject({ code });
    expect(prepare).not.toHaveBeenCalled();
    expect(authorizationPosts()).toHaveLength(1);
  });

  it.each([
    { objects: imported, membership: [], code: "forbidden" },
    {
      objects: imported,
      membership: [
        { ...grant, updated_at: "2026-12-01T12:00:00.123457+00:00" },
      ],
      code: "changed",
    },
    { objects: imported.slice(0, 1), membership: [grant], code: "changed" },
  ])(
    "withholds a prepared export after an authority change ($code)",
    async ({ objects, membership, code }) => {
      queueSnapshot();
      fetchMock.mockResolvedValueOnce(Response.json(importReceipt));
      const assemble = vi.fn(() => {
        queueAuthority(objects, membership, 1);
        return "fictional prepared content";
      });
      await expect(
        withAuthorizedEquityExport(
          { selection: selected, format: "ocf" },
          assemble,
        ),
      ).rejects.toMatchObject({ code });
      expect(assemble).toHaveBeenCalledTimes(1);
      expect(authorizationPosts()).toHaveLength(1);
    },
  );

  it("withholds a prepared export after the original bearer rotates", async () => {
    queueSnapshot();
    fetchMock.mockResolvedValueOnce(Response.json(importReceipt));
    const assemble = vi.fn(() => {
      verifySession.mockResolvedValueOnce({
        ...session,
        bearer: "Bearer rotated-caller",
      });
      return "fictional prepared content";
    });
    await expect(
      withAuthorizedEquityExport(
        { selection: selected, format: "ocf" },
        assemble,
      ),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(assemble).toHaveBeenCalledTimes(1);
  });

  it("does not retry on an ambiguous network failure and discards transport diagnostics", async () => {
    queueSnapshot();
    fetchMock.mockRejectedValueOnce(new Error("synthetic private marker"));
    await expect(
      withAuthorizedEquityExport(
        { selection: selected, format: "ocf" },
        prepare,
      ),
    ).rejects.toMatchObject({
      code: "unavailable",
      message: "The Equity ledger is unavailable.",
    });
    expect(authorizationPosts()).toHaveLength(1);
    expect(prepare).not.toHaveBeenCalled();
  });

  it.each(["cancel", "deadline"] as const)(
    "interrupts a stalled receipt stream on %s",
    async (event) => {
      vi.useFakeTimers();
      queueSnapshot();
      const controller = new AbortController();
      const cancel = vi.fn();
      const pull = vi.fn();
      fetchMock.mockResolvedValueOnce(
        new Response(new ReadableStream({ cancel, pull }), {
          headers: { "Content-Type": "application/json" },
        }),
      );
      const result = withAuthorizedEquityExport(
        { selection: selected, format: "ocf" },
        prepare,
        controller.signal,
      );
      const rejected = expect(result).rejects.toMatchObject(
        event === "deadline"
          ? { code: "timeout" }
          : {
              code: "unavailable",
              message: "The Equity ledger is unavailable.",
            },
      );
      await vi.advanceTimersByTimeAsync(1);
      expect(pull).toHaveBeenCalled();
      expect(authorizationPosts()).toHaveLength(1);
      if (event === "deadline") await vi.advanceTimersByTimeAsync(10_000);
      else controller.abort(new Error("synthetic private marker"));
      await rejected;
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(prepare).not.toHaveBeenCalled();
    },
  );
});
