import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { deriveAgentRunGrant, type AgentRunGrant } from "@opencharter/core";
import { expect, onTestFinished, test } from "vitest";
import { createVaultSelection } from "./index.ts";

function id(number: number) {
  return "10000000-0000-4000-8000-" + String(number).padStart(12, "0");
}

const scope = {
  companyId: id(1),
  userId: id(2),
  membershipId: id(3),
  membershipUpdatedAt: "2026-12-01T00:00:00.123450Z",
  workspace: "legal",
} as const;
const member = {
  company_id: scope.companyId,
  user_id: scope.userId,
  id: scope.membershipId,
  updated_at: "2026-12-01T00:00:00.12345+00:00",
  role: "admin",
  workspace_scopes: ["legal", "equity"],
};
const authority = {
  companyId: scope.companyId,
  userId: scope.userId,
  access: "membership",
  membership: {
    companyId: member.company_id,
    userId: member.user_id,
    id: member.id,
    updatedAt: scope.membershipUpdatedAt,
    role: member.role,
    workspace_scopes: member.workspace_scopes,
  },
};
const unavailable = "Vault selection is unavailable.";
const statusPath = "/rest/v1/rpc/get_document_extraction_status";
const signal = () => new AbortController().signal;

function jwt(claims: object) {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return [
    encode({ alg: "HS256" }),
    encode(claims),
    Buffer.alloc(32, 37).toString("base64url"),
  ].join(".");
}

function document(number: number, version = id(number + 100)) {
  return {
    id: id(number),
    company_id: scope.companyId,
    workspace_scope: "legal",
    privileged: false,
    head: [
      {
        id: version,
        company_id: scope.companyId,
        document_id: id(number),
        media_type: "application/pdf",
      },
    ],
  };
}

function page(number: number, pageNumber = 1) {
  return {
    documentId: id(number),
    versionId: id(number + 100),
    page: pageNumber,
  };
}

function scopedRows(url: URL, rows: ReturnType<typeof document>[]) {
  if (!url.searchParams.has("company.documents.limit")) return [member];
  const filter = url.searchParams.get("company.documents.id");
  const matching = rows.filter(({ id }) => {
    if (filter?.startsWith("gt.")) return id > filter.slice(3);
    if (filter?.startsWith("in.("))
      return filter.slice(4, -1).split(",").includes(id);
    return true;
  });
  const limit = Number(url.searchParams.get("company.documents.limit"));
  return [
    {
      ...member,
      company: { id: scope.companyId, documents: matching.slice(0, limit) },
    },
  ];
}

function ready(documentId: string, versionId: string) {
  return {
    company_id: scope.companyId,
    document_id: documentId,
    document_version_id: versionId,
    is_current: true,
    status: "ready",
    page_count: 4,
    proposal_count: 0,
    has_pdf: false,
  };
}

type Call = {
  url: URL;
  headers: IncomingMessage["headers"];
  method: string | undefined;
  body: Record<string, string>;
};
type Reply = {
  status?: number;
  body?: unknown;
  raw?: string;
  headers?: object;
};

async function fixture(
  rows: ReturnType<typeof document>[] = [document(11)],
  override?: (call: Call) => Reply | undefined,
) {
  const calls: Call[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    const call: Call = {
      url: new URL(request.url ?? "", "http://127.0.0.1"),
      headers: request.headers,
      method: request.method,
      body: raw ? JSON.parse(raw) : {},
    };
    calls.push(call);
    const custom = override?.(call);
    const defaultBody =
      call.url.pathname === "/auth/v1/user"
        ? { id: scope.userId, is_anonymous: false }
        : call.url.pathname === "/rest/v1/memberships"
          ? scopedRows(call.url, rows)
          : ready(call.body.p_document_id, call.body.p_version_id);
    const result = custom ?? { body: defaultBody };
    response.writeHead(result.status ?? 200, {
      "Content-Type": "application/json",
      ...result.headers,
    });
    response.end(result.raw ?? JSON.stringify(result.body ?? null));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error();
  const accessToken = jwt({
    role: "authenticated",
    is_anonymous: false,
    exp: Math.floor(Date.now() / 1000) + 120,
  });
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${address.port}`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt({ role: "anon" }),
    SUPABASE_SERVICE_ROLE_KEY: jwt({ role: "service_role" }),
  };
  const grant = deriveAgentRunGrant(authority, {
    ...scope,
    task: "vault_read",
    kind: "interactive",
  })!;
  const selection = createVaultSelection(env, grant, accessToken)!;
  const statuses = () => calls.filter(({ url }) => url.pathname === statusPath);
  const snapshots = () =>
    calls.filter(({ url }) => url.pathname === "/rest/v1/memberships");
  return { calls, env, grant, accessToken, selection, statuses, snapshots };
}

test("revalidates exact pages in request order without fetching any content", async () => {
  const { calls, env, accessToken, selection, statuses, snapshots } =
    await fixture([document(11), document(12)]);
  const requested = [page(12, 4), page(11, 3), page(12, 2)];
  const receipt = await selection.checkAccess(scope, requested, signal());
  expect(receipt).toEqual({
    scope,
    authority,
    sources: requested.map((source) => ({
      ...source,
      workspace: "legal",
      privileged: false,
      sealed: false,
      current: true,
      status: "ready",
    })),
  });
  expect(calls.map(({ url }) => url.pathname)).toEqual([
    "/auth/v1/user",
    "/rest/v1/memberships",
    statusPath,
    statusPath,
    "/auth/v1/user",
    "/rest/v1/memberships",
  ]);
  for (const { url, headers, method } of snapshots()) {
    const params = url.searchParams;
    expect(method).toBe("GET");
    expect(headers).toMatchObject({
      authorization: "Bearer " + accessToken,
      apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      "cache-control": "no-store",
      "accept-encoding": "identity",
      prefer: "timezone=UTC",
    });
    expect(params.get("select")).toContain("head:document_versions!");
    expect(params.get("select")).not.toMatch(/encrypted|title|created_by/);
    expect(params.get("company_id")).toBe("eq." + scope.companyId);
    expect(params.get("user_id")).toBe("eq." + scope.userId);
    expect(params.get("company.documents.company_id")).toBe(
      "eq." + scope.companyId,
    );
    expect(params.get("company.documents.workspace_scope")).toBe("eq.legal");
    expect(params.get("company.documents.privileged")).toBe("eq.false");
    expect(params.get("company.documents.id")).toBe(`in.(${id(12)},${id(11)})`);
    expect(params.get("company.documents.head.order")).toBe(
      "version_number.desc",
    );
    expect(params.get("company.documents.head.limit")).toBe("1");
  }
  expect(statuses().map(({ body }) => body)).toEqual(
    [page(12), page(11)].map(({ documentId, versionId }) => ({
      p_company_id: scope.companyId,
      p_actor_id: scope.userId,
      p_document_id: documentId,
      p_version_id: versionId,
    })),
  );
  expect(statuses()[0].headers.apikey).toBe(env.SUPABASE_SERVICE_ROLE_KEY);
  await expect(
    selection.checkAccess(scope, [page(11, 5)], signal()),
  ).rejects.toThrow(unavailable);
  await expect(
    selection.checkVersion(scope, page(11), signal()),
  ).rejects.toThrow(unavailable);
  await expect(
    selection.checkVersion(
      scope,
      { documentId: id(11), versionId: id(111) },
      signal(),
    ),
  ).resolves.toMatchObject({ pageCount: 4 });
});

test("keeps continuation and partial coverage through unready and advancing heads", async () => {
  const rows = [document(11), document(12), document(13)];
  const { selection, statuses, snapshots } = await fixture(rows, ({ body }) => {
    if (body.p_document_id === id(11)) {
      return { status: 404, body: { code: "P0002" } };
    }
    if (body.p_document_id === id(12)) rows[1] = document(12, id(212));
  });

  const initial = await selection.selectCandidates(scope, null, signal());
  expect(initial).toEqual({
    scope,
    afterDocumentId: null,
    nextAfterDocumentId: id(12),
    candidates: [],
    partial: true,
  });
  expect(statuses().map(({ body }) => body.p_document_id)).toEqual([
    id(11),
    id(12),
  ]);
  const params = snapshots()[0].url.searchParams;
  expect(params.get("company.documents.limit")).toBe("3");
  const next = await selection.selectCandidates(scope, id(12), signal());
  expect(next).toMatchObject({
    afterDocumentId: id(12),
    nextAfterDocumentId: null,
    candidates: [{ documentId: id(13), versionId: id(113) }],
    partial: false,
  });
});

test.each([
  ["foreign company", { company_id: id(9) }],
  ["foreign workspace", { workspace_scope: "equity" }],
  ["privileged record", { privileged: true }],
  ["wrong immutable version", { head: document(11, id(211)).head }],
  [
    "sealed or unsupported representation",
    {
      head: [{ ...document(11).head[0], media_type: "application/pkcs7-mime" }],
    },
  ],
])("rejects %s before a readiness read", async (_label, override) => {
  const { selection, statuses } = await fixture([
    { ...document(11), ...override },
  ]);
  const result = selection.checkAccess(scope, [page(11)], signal());
  await expect(result).rejects.toThrow(unavailable);
  expect(statuses()).toHaveLength(0);
});

test.each([
  ["changed version", { updated_at: "2026-12-01T00:00:00.123451+00:00" }],
  ["recreated membership", { id: id(99) }],
  ["another user", { user_id: id(99) }],
  ["removed workspace", { role: "member", workspace_scopes: ["equity"] }],
])("discards results after a %s", async (_label, changed) => {
  let lookedUp = false;
  const { selection } = await fixture([document(11)], ({ url, body }) => {
    if (body.p_document_id) lookedUp = true;
    if (lookedUp && url.pathname === "/rest/v1/memberships") {
      return {
        body: [
          {
            ...member,
            ...changed,
            company: { id: scope.companyId, documents: [document(11)] },
          },
        ],
      };
    }
  });
  const result = selection.checkAccess(scope, [page(11)], signal());
  await expect(result).rejects.toThrow(unavailable);
});

test("discards a page when the document advances during status verification", async () => {
  const rows = [document(11)];
  const { selection } = await fixture(rows, ({ body }) => {
    if (body.p_document_id) rows[0] = document(11, id(211));
  });
  const result = selection.checkAccess(scope, [page(11)], signal());
  await expect(result).rejects.toThrow(unavailable);
});

test("requires the original issued grant and bounds any page or document checks", async () => {
  const { env, grant, accessToken, selection, calls } = await fixture();
  expect(createVaultSelection(env, { ...grant }, accessToken)).toBeNull();
  const otherTool = deriveAgentRunGrant(authority, {
    ...scope,
    workspace: "equity",
    task: "equity_cap_table",
    kind: "interactive",
  }) as AgentRunGrant;
  expect(createVaultSelection(env, otherTool, accessToken)).toBeNull();
  await expect(
    selection.checkAccess({ ...scope, workspace: "equity" }, [], signal()),
  ).rejects.toThrow(unavailable);
  await expect(
    selection.checkAccess(scope, [page(11), page(12), page(13)], signal()),
  ).rejects.toThrow(unavailable);
  const many = Array.from({ length: 9 }, () => page(11));
  await expect(selection.checkAccess(scope, many, signal())).rejects.toThrow(
    unavailable,
  );
  expect(calls).toHaveLength(0);
  const receipt = await selection.checkAccess(scope, [], signal());
  expect(receipt).toEqual({ scope, authority, sources: [] });
  expect(calls).toHaveLength(2);
});

test("cancels an in-flight check before further verification", async () => {
  const controller = new AbortController();
  const { selection, snapshots, statuses } = await fixture(
    undefined,
    ({ body }) => {
      if (body.p_document_id) controller.abort();
    },
  );
  await expect(
    selection.checkAccess(scope, [page(11)], controller.signal),
  ).rejects.toThrow(unavailable);
  expect(statuses()).toHaveLength(1);
  expect(snapshots()).toHaveLength(1);
  await expect(
    selection.checkAccess(scope, [], controller.signal),
  ).rejects.toThrow(unavailable);
  expect(snapshots()).toHaveLength(1);
});

test.each([
  [
    "/auth/v1/user",
    { raw: `{"id":"${id(9)}","id":"${scope.userId}","is_anonymous":false}` },
  ],
  ["/auth/v1/user", { body: { id: scope.userId, is_anonymous: true } }],
  ["/rest/v1/memberships", { body: [member, member] }],
  ["/rest/v1/memberships", { headers: { "Content-Encoding": "gzip" } }],
  ["/rest/v1/memberships", { status: 206, body: [member] }],
  [
    "/rest/v1/memberships",
    { status: 302, headers: { Location: "/auth/v1/user" } },
  ],
  [statusPath, { body: ready(id(11), id(999)) }],
  [statusPath, { raw: '{"status":"ready","status":"empty"}' }],
])("fails closed on malformed replies from %s", async (path, reply) => {
  const { calls, selection } = await fixture(undefined, ({ url }) =>
    url.pathname === path ? reply : undefined,
  );
  const result = selection.checkAccess(scope, [page(11)], signal());
  await expect(result).rejects.toThrow(unavailable);
  expect(calls.at(-1)?.url.pathname).toBe(path);
});
