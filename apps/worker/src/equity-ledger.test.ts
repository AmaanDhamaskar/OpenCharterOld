import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeProposalJsonBytes } from "../../../packages/equity/src/ocf/json-bytes.ts";
import {
  createSupabaseEquityAuthorizer,
  type EquityGrant,
} from "./equity-auth.ts";
import {
  createSupabaseEquityLedgerReader,
  createSupabaseEquityLedgerReaderWithEvidence,
} from "./equity-ledger.ts";

const companyId = "20000000-0000-4000-8000-000000000001";
const userId = "20000000-0000-4000-8000-000000000002";
const grantId = "20000000-0000-4000-8000-000000000003";
const otherId = "20000000-0000-4000-8000-000000000004";
const config = {
  NEXT_PUBLIC_SUPABASE_URL: "https://synthetic.example",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "fictional-public-key",
};
const actor = { company_id: companyId, actor_id: userId };
const membership = {
  company_id: companyId,
  user_id: userId,
  id: grantId,
  updated_at: "2026-12-01T12:00:00.123456+00:00",
  role: "member",
  workspace_scopes: ["equity"],
};
const head = {
  company_id: companyId,
  id: "20000000-0000-4000-8000-000000000005",
  ledger_revision: "1",
  position: 1,
};
const row = {
  ...head,
  source: "native",
  object_type: "STOCK_ISSUANCE",
  ocf_id: "fictional-issuance",
  payload: {
    id: "fictional-issuance",
    object_type: "STOCK_ISSUANCE",
    quantity: "9007199254740993.00000000001",
    date: "2026-12-01",
  },
};

const fetchMock = vi.fn<typeof fetch>();
let grant: EquityGrant;
let controller: AbortController;

function token(
  exp: number,
  signature = "fictional",
  claims: Record<string, unknown> = {},
) {
  const payload = Buffer.from(
    JSON.stringify({ role: "authenticated", exp, ...claims }),
  ).toString("base64url");
  return `header.${payload}.${signature}`;
}

function authReply(id = userId) {
  return Response.json({ id, is_anonymous: false });
}

function rowsReply(rows: unknown[], total = rows.length) {
  return Response.json(rows, {
    status: rows.length < total ? 206 : 200,
    headers: {
      "Content-Range": rows.length ? `0-${rows.length - 1}/${total}` : "*/0",
      "Preference-Applied": "handling=strict, count=exact, timezone=UTC",
    },
  });
}

function read(selected = grant) {
  const reader = createSupabaseEquityLedgerReader(config);
  if (!reader) throw new Error("Expected synthetic reader configuration");
  return reader(selected, controller.signal);
}

function queueBeforeFinalAuth() {
  fetchMock
    .mockResolvedValueOnce(authReply())
    .mockResolvedValueOnce(rowsReply([membership]))
    .mockResolvedValueOnce(rowsReply([head]))
    .mockResolvedValueOnce(rowsReply([row]))
    .mockResolvedValueOnce(rowsReply([head]))
    .mockResolvedValueOnce(rowsReply([membership]));
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  controller = new AbortController();
  grant = {
    ...actor,
    membership_id: grantId,
    membership_updated_at: membership.updated_at,
    role: "member",
    workspace_scopes: ["equity"],
    accessToken: token(Math.floor(Date.now() / 1_000) + 60),
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the private worker ledger reader", () => {
  it("loads evidence with the T26 grant and verifies the same bearer at the anchor", async () => {
    const object_type = "CE_STAKEHOLDER_STATUS";
    const transaction = {
      ...row,
      object_type,
      payload: { ...row.payload, object_type },
    };
    const item = {
      transaction_row_id: transaction.id,
      instrument: null,
      consent: { document_id: otherId, document_version_id: grantId },
    };
    fetchMock
      .mockResolvedValueOnce(authReply())
      .mockResolvedValueOnce(rowsReply([membership]))
      .mockResolvedValueOnce(rowsReply([head]))
      .mockResolvedValueOnce(rowsReply([transaction]))
      .mockResolvedValueOnce(
        Response.json({
          ...actor,
          membership_id: grantId,
          membership_updated_at: membership.updated_at,
          items: [item],
        }),
      )
      .mockResolvedValueOnce(rowsReply([head]))
      .mockResolvedValueOnce(rowsReply([membership]))
      .mockResolvedValueOnce(authReply())
      .mockResolvedValueOnce(rowsReply([head]))
      .mockResolvedValueOnce(rowsReply([membership]));

    const reader = createSupabaseEquityLedgerReaderWithEvidence(
      config,
      decodeProposalJsonBytes,
    );
    if (!reader) throw new Error("Expected synthetic reader configuration");
    await expect(reader(grant, controller.signal)).resolves.toEqual({
      companyId,
      revision: "1",
      objects: [transaction],
      postedEvidence: [{ ...item, transaction_id: transaction.ocf_id }],
    });
    for (const index of [0, 4, 7]) {
      expect(fetchMock.mock.calls[index][1]?.headers).toMatchObject({
        Authorization: `Bearer ${grant.accessToken}`,
      });
    }
  });

  it("reads under a T26 grant and uses its exact bearer for Auth and every RLS query", async () => {
    fetchMock
      .mockResolvedValueOnce(authReply())
      .mockResolvedValueOnce(Response.json([membership]));
    const authorize = createSupabaseEquityAuthorizer(config);
    if (!authorize) throw new Error("Expected synthetic authorizer");
    const authorized = await authorize(
      actor,
      grant.accessToken,
      controller.signal,
    );
    if (authorized.status !== 200) throw new Error("Expected a verified grant");

    queueBeforeFinalAuth();
    fetchMock
      .mockResolvedValueOnce(authReply())
      .mockResolvedValueOnce(rowsReply([head]))
      .mockResolvedValueOnce(rowsReply([membership]));

    await expect(read(authorized.grant)).resolves.toEqual({
      companyId,
      revision: "1",
      objects: [row],
    });

    const calls = fetchMock.mock.calls.slice(2);
    const urls = calls.map(([input, init]) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(config.NEXT_PUBLIC_SUPABASE_URL);
      expect(init).toMatchObject({
        cache: "no-store",
        redirect: "error",
        headers: {
          Authorization: `Bearer ${grant.accessToken}`,
          apikey: config.NEXT_PUBLIC_SUPABASE_ANON_KEY,
          "Cache-Control": "no-store",
        },
      });
      expect(init?.signal).toBe(calls[0][1]?.signal);
      if (url.pathname.startsWith("/rest/")) {
        expect(url.searchParams.get("company_id")).toBe(`eq.${companyId}`);
        expect(init?.headers).toMatchObject({
          Prefer: "handling=strict, timezone=UTC, count=exact",
        });
      }
      if (url.pathname.endsWith("/memberships")) {
        expect(url.searchParams.get("user_id")).toBe(`eq.${userId}`);
      }
      return url;
    });
    expect(urls.map(({ pathname }) => pathname)).toEqual([
      "/auth/v1/user",
      "/rest/v1/memberships",
      "/rest/v1/ocf_objects",
      "/rest/v1/ocf_objects",
      "/rest/v1/ocf_objects",
      "/rest/v1/memberships",
      "/auth/v1/user",
      "/rest/v1/ocf_objects",
      "/rest/v1/memberships",
    ]);
    expect(urls[3].searchParams.get("ledger_revision")).toBe("lte.1");
  });

  it("rejects a posting committed while the final Auth check is in flight", async () => {
    queueBeforeFinalAuth();
    fetchMock
      .mockResolvedValueOnce(authReply())
      .mockResolvedValueOnce(
        rowsReply([{ ...head, id: otherId, ledger_revision: "2" }], 2),
      )
      .mockResolvedValueOnce(rowsReply([membership]));
    await expect(read()).rejects.toMatchObject({ code: "changed" });
  });

  it.each([
    { rows: [], code: "forbidden" },
    { rows: [{ ...membership, workspace_scopes: [] }], code: "forbidden" },
    { rows: [{ ...membership, id: otherId }], code: "changed" },
    {
      rows: [{ ...membership, updated_at: "2026-12-01T12:00:00.123457+00:00" }],
      code: "changed",
    },
  ])(
    "rejects revocation or replacement during final Auth (%#)",
    async ({ rows, code }) => {
      queueBeforeFinalAuth();
      fetchMock
        .mockResolvedValueOnce(authReply())
        .mockResolvedValueOnce(rowsReply([head]))
        .mockResolvedValueOnce(rowsReply(rows));
      await expect(read()).rejects.toMatchObject({ code });
    },
  );

  it("rejects a revoked bearer even when a replacement for the same user exists", async () => {
    const previous = grant.accessToken;
    const replacement = token(
      Math.floor(Date.now() / 1_000) + 60,
      "replacement",
    );
    queueBeforeFinalAuth();
    fetchMock.mockImplementationOnce(async (_input, init) => {
      const sent = new Headers(init?.headers).get("Authorization");
      return sent === `Bearer ${replacement}`
        ? authReply()
        : new Response(null, { status: 401 });
    });
    await expect(read()).rejects.toMatchObject({ code: "unauthenticated" });
    expect(fetchMock).toHaveBeenCalledTimes(7);
    expect(fetchMock.mock.lastCall?.[1]?.headers).toMatchObject({
      Authorization: `Bearer ${previous}`,
    });
  });

  it("rejects a bearer whose verified actor differs from the grant", async () => {
    fetchMock.mockResolvedValueOnce(authReply(otherId));
    await expect(read()).rejects.toMatchObject({ code: "forbidden" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects an anonymous bearer even with a supplied matching grant", async () => {
    const expires = Math.floor(Date.now() / 1_000) + 60;
    const accessToken = token(expires, "fictional", { is_anonymous: true });
    await expect(read({ ...grant, accessToken })).rejects.toMatchObject({
      code: "unauthenticated",
      message: "Sign in to access the Equity ledger.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("discards the snapshot when Auth reports an anonymous user at the final anchor", async () => {
    queueBeforeFinalAuth();
    fetchMock.mockResolvedValueOnce(
      Response.json({
        id: userId,
        is_anonymous: true,
        detail: "synthetic confidential diagnostic",
      }),
    );
    const expires = Math.floor(Date.now() / 1_000) + 60;
    const accessToken = token(expires, "fictional", { is_anonymous: false });
    await expect(read({ ...grant, accessToken })).rejects.toMatchObject({
      code: "unauthenticated",
      message: "Sign in to access the Equity ledger.",
    });
    expect(fetchMock).toHaveBeenCalledTimes(7);
  });

  it.each([
    { membership_id: otherId },
    { membership_updated_at: "2026-12-01T12:00:00.123455+00:00" },
    { role: "admin" },
    { workspace_scopes: ["equity", "record"] },
  ] as const)("rejects a stale or spoofed T26 grant (%#)", async (override) => {
    fetchMock
      .mockResolvedValueOnce(authReply())
      .mockResolvedValueOnce(rowsReply([membership]));
    await expect(
      read({
        ...grant,
        ...override,
        workspace_scopes: [
          ...(override.workspace_scopes ?? grant.workspace_scopes),
        ],
      }),
    ).rejects.toMatchObject({ code: "changed" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    { company_id: otherId },
    { user_id: otherId },
    { role: "guest" },
    { updated_at: "2026-12-01T12:00:00.1234567+00:00" },
  ])(
    "rejects a mismatched or malformed membership result (%#)",
    async (override) => {
      fetchMock
        .mockResolvedValueOnce(authReply())
        .mockResolvedValueOnce(rowsReply([{ ...membership, ...override }]));
      await expect(read()).rejects.toMatchObject({ code: "unavailable" });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    () => rowsReply([row], 2),
    () => rowsReply([{ ...row, company_id: otherId }]),
    () => rowsReply([{ ...row, payload: { ...row.payload, id: "different" } }]),
    () =>
      new Response(
        JSON.stringify([
          { ...row, payload: { ...row.payload, seniority: "number" } },
        ]).replace('"number"', "1.0000000000000001"),
        { headers: rowsReply([row]).headers },
      ),
  ])(
    "rejects a truncated page or malformed ledger object (%#)",
    async (page) => {
      fetchMock
        .mockResolvedValueOnce(authReply())
        .mockResolvedValueOnce(rowsReply([membership]))
        .mockResolvedValueOnce(rowsReply([head]))
        .mockResolvedValueOnce(page());
      await expect(read()).rejects.toMatchObject({ code: "unavailable" });
      expect(fetchMock).toHaveBeenCalledTimes(4);
    },
  );

  it("stops even if a pending upstream request ignores the read deadline", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(() => new Promise(() => {}));
    const assertion = expect(read()).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(10_000);
    await assertion;
    expect(fetchMock.mock.lastCall?.[1]?.signal?.aborted).toBe(true);
  });

  it("aborts an in-flight page on T26 cancellation and returns a fixed error", async () => {
    let startPage!: () => void;
    const pageRequested = new Promise<void>((resolve) => {
      startPage = resolve;
    });
    fetchMock
      .mockResolvedValueOnce(authReply())
      .mockResolvedValueOnce(rowsReply([membership]))
      .mockResolvedValueOnce(rowsReply([head]))
      .mockImplementationOnce(() => {
        startPage();
        return new Promise(() => {});
      });
    const assertion = expect(read()).rejects.toMatchObject({
      code: "unavailable",
      message: "The Equity ledger is unavailable.",
    });
    await pageRequested;
    controller.abort(new Error("synthetic confidential reason"));
    await assertion;
    expect(fetchMock.mock.lastCall?.[1]?.signal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("honors an already cancelled T26 request before issuing I/O", async () => {
    controller.abort();
    await expect(read()).rejects.toMatchObject({ code: "unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a bearer that expires while the final grant response is in flight", async () => {
    vi.useFakeTimers();
    const expires = Math.floor(Date.now() / 1_000) + 1;
    queueBeforeFinalAuth();
    fetchMock
      .mockResolvedValueOnce(authReply())
      .mockResolvedValueOnce(rowsReply([head]))
      .mockImplementationOnce(async () => {
        vi.setSystemTime(expires * 1_000);
        return rowsReply([membership]);
      });
    await expect(
      read({ ...grant, accessToken: token(expires) }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it.each(["malformed", token(1)])(
    "rejects an invalid or expired bearer (%#)",
    async (accessToken) => {
      await expect(read({ ...grant, accessToken })).rejects.toMatchObject({
        code: "unauthenticated",
      });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("requires secure worker Supabase configuration", () => {
    expect(
      createSupabaseEquityLedgerReader({
        ...config,
        NEXT_PUBLIC_SUPABASE_URL: "http://synthetic.example",
      }),
    ).toBeNull();
  });

  it("imports the worker and shared server reader in native Node 24", () => {
    expect(process.versions.node.split(".")[0]).toBe("24");
    const worker = new URL("./equity-ledger.ts", import.meta.url).href;
    execFileSync(process.execPath, [
      "--input-type=module",
      "--eval",
      `
        const reader = await import(${JSON.stringify(worker)});
        if (typeof reader.createSupabaseEquityLedgerReader !== "function") process.exit(1);
        if (typeof reader.createSupabaseEquityLedgerReaderWithEvidence !== "function") process.exit(1);
      `,
    ]);
  });
});
