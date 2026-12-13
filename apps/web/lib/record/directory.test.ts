import { roleViewSchema } from "@opencharter/core";
import { createClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import {
  directoryQuerySchema,
  readDirectory,
  saveDirectoryEntry,
} from "./directory";

const { getVerifiedSession, getWorkspaceMembership } = vi.hoisted(() => ({
  getVerifiedSession: vi.fn(),
  getWorkspaceMembership: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getVerifiedSession }));
vi.mock("../workspace/membership", () => ({ getWorkspaceMembership }));

const companyId = "00000000-0000-4000-8000-000000000002";
const otherCompany = "00000000-0000-4000-8000-000000000003";
const userId = "00000000-0000-4000-8000-000000000004";
const updatedAt = "2026-12-12T10:20:30.123456+00:00";
const idFor = (index: number) =>
  `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const row = (index: number) => ({
  id: idFor(index),
  company_id: companyId,
  name: `Fictional entry ${index}`,
  created_at: updatedAt,
  updated_at: updatedAt,
  created_by: userId,
});
const edit = { id: idFor(1), updatedAt };
const from = vi.fn();
const rpc = vi.fn();

function formFor(name: string) {
  const form = new FormData();
  form.set("name", name);
  return form;
}

function requestFor(data: unknown, error?: object) {
  const response = Promise.resolve({ data, error });
  return Object.assign(response, {
    setHeader: vi.fn().mockReturnValue(response),
  });
}

function queryFor(data: unknown, error?: object) {
  const response = requestFor(data, error);
  const query = Object.assign(response, {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    gt: vi.fn(),
    maybeSingle: vi.fn().mockReturnValue(response),
  });
  for (const method of [
    query.select,
    query.eq,
    query.order,
    query.limit,
    query.gt,
  ]) {
    method.mockReturnValue(query);
  }
  from.mockReturnValueOnce(query);
  return query;
}

function membership(workspace_scopes: string[]) {
  return {
    membership: { company_id: companyId },
    view: roleViewSchema.parse({ role: "member", workspace_scopes }),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  getWorkspaceMembership.mockResolvedValue(membership(["record"]));
  getVerifiedSession.mockResolvedValue({ client: { from, rpc } });
});

it("requires a verified Record membership before any directory read or save", async () => {
  getWorkspaceMembership
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(membership(["legal"]));
  await expect(readDirectory({ kind: "person" })).resolves.toEqual({
    status: "forbidden",
  });
  await expect(
    saveDirectoryEntry(companyId, "organization", null, formFor("Fictional")),
  ).resolves.toEqual({ status: "unavailable" });
  getVerifiedSession.mockResolvedValueOnce(null);
  await expect(readDirectory({ kind: "organization" })).resolves.toEqual({
    status: "forbidden",
  });
  expect(from).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it("validates URL identifiers and scopes and bounds collections and direct entry reads", async () => {
  expect(
    directoryQuerySchema.safeParse({
      kind: ["person", "organization"],
      after: "a name",
    }).success,
  ).toBe(false);
  const rows = Array.from({ length: 26 }, (_, index) => row(index + 1));
  const list = queryFor(rows);
  const entry = queryFor(row(1));
  const result = await readDirectory({
    kind: "organization",
    after: idFor(0),
    edit: idFor(1),
  });
  expect(result).toMatchObject({
    status: "ready",
    rows: rows.slice(0, 25),
    next: idFor(25),
    entry: row(1),
  });
  expect(from.mock.calls).toEqual([["organizations"], ["organizations"]]);
  expect(list.select).toHaveBeenCalledWith(
    "id, company_id, name, created_at, updated_at, created_by",
  );
  expect(list.eq).toHaveBeenCalledWith("company_id", companyId);
  expect(list.order).toHaveBeenCalledWith("id", { ascending: true });
  expect(list.limit).toHaveBeenCalledWith(26);
  expect(list.gt).toHaveBeenCalledWith("id", idFor(0));
  expect(entry.eq.mock.calls).toEqual([
    ["company_id", companyId],
    ["id", idFor(1)],
  ]);
});

it("reports unavailable reads without returning invalid or out-of-company data", async () => {
  queryFor(null, { code: "42501" });
  await expect(readDirectory({ kind: "person" })).resolves.toEqual({
    status: "unavailable",
  });
  queryFor([row(1)], undefined);
  queryFor({ ...row(1), company_id: otherCompany });
  await expect(
    readDirectory({ kind: "person", edit: idFor(1) }),
  ).resolves.toMatchObject({ status: "ready", entry: null });
  queryFor([{ ...row(1), name: "  Fictional invalid  " }]);
  await expect(readDirectory({ kind: "person" })).resolves.toEqual({
    status: "unavailable",
  });
});

it("passes only canonical fields and the session company on creates, and includes the exact version on renames", async () => {
  rpc.mockReturnValue(requestFor(row(1)));
  const form = formFor("  Fictional   entry 1 ");
  await expect(
    saveDirectoryEntry(companyId, "person", null, form),
  ).resolves.toEqual({ status: "saved", name: row(1).name });
  await expect(
    saveDirectoryEntry(companyId, "organization", edit, form),
  ).resolves.toEqual({ status: "saved", name: row(1).name });
  expect(rpc.mock.calls).toEqual([
    ["save_person", { p_company_id: companyId, p_name: row(1).name }],
    [
      "save_organization",
      {
        p_company_id: companyId,
        p_name: row(1).name,
        p_id: edit.id,
        p_expected_updated_at: updatedAt,
      },
    ],
  ]);
});

it.each([
  ["person", "people", "save_person"],
  ["organization", "organizations", "save_organization"],
] as const)(
  "requests UTC on %s reads and saves and submits the exact microsecond revision",
  async (kind, table, procedure) => {
    const localTimestamp = "2026-12-12T02:20:30.123456-08:00";
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const request = new Request(input, init);
      const utc = request.headers.get("Prefer") === "timezone=UTC";
      const timestamp = utc ? updatedAt : localTimestamp;
      const data = { ...row(1), created_at: timestamp, updated_at: timestamp };
      return Response.json(request.method === "GET" ? [data] : data);
    });
    const client = createClient(
      "http://supabase.example.test",
      "synthetic-key",
      {
        auth: { autoRefreshToken: false, persistSession: false },
        global: { fetch },
      },
    );
    getVerifiedSession.mockResolvedValue({ client });

    const result = await readDirectory({ kind, edit: edit.id });
    expect(result).toMatchObject({
      status: "ready",
      rows: [row(1)],
      entry: row(1),
    });
    if (result.status !== "ready" || !result.entry)
      throw new Error("Expected a directory entry");
    await expect(
      saveDirectoryEntry(companyId, kind, null, formFor(row(1).name)),
    ).resolves.toEqual({ status: "saved", name: row(1).name });
    await expect(
      saveDirectoryEntry(
        companyId,
        kind,
        {
          id: result.entry.id,
          updatedAt: result.entry.updated_at,
        },
        formFor(row(1).name),
      ),
    ).resolves.toEqual({ status: "saved", name: row(1).name });

    const requests = fetch.mock.calls.map(
      ([input, init]) => new Request(input, init),
    );
    expect(
      requests.map((request) => [
        request.method,
        new URL(request.url).pathname,
        request.headers.get("Prefer"),
      ]),
    ).toEqual([
      ["GET", `/rest/v1/${table}`, "timezone=UTC"],
      ["GET", `/rest/v1/${table}`, "timezone=UTC"],
      ["POST", `/rest/v1/rpc/${procedure}`, "timezone=UTC"],
      ["POST", `/rest/v1/rpc/${procedure}`, "timezone=UTC"],
    ]);
    expect(await requests[3]?.json()).toMatchObject({
      p_id: edit.id,
      p_expected_updated_at: updatedAt,
    });
  },
);

it("rejects a mismatched company, malformed version and invalid name before the RPC", async () => {
  await expect(
    saveDirectoryEntry(otherCompany, "person", null, formFor("Fictional")),
  ).resolves.toEqual({ status: "unavailable" });
  await expect(
    saveDirectoryEntry(
      companyId,
      "person",
      { ...edit, updatedAt: "2026-12-12T10:20:30.1234567+00:00" },
      formFor("Fictional"),
    ),
  ).resolves.toEqual({ status: "invalid" });
  await expect(
    saveDirectoryEntry(companyId, "person", null, formFor("  ")),
  ).resolves.toEqual({ status: "invalid" });
  await expect(
    saveDirectoryEntry(companyId, "person", null, null),
  ).resolves.toEqual({ status: "invalid" });
  const repeated = formFor("Fictional");
  repeated.append("name", "Fictional duplicate field");
  await expect(
    saveDirectoryEntry(companyId, "person", null, repeated),
  ).resolves.toEqual({ status: "invalid" });
  expect(rpc).not.toHaveBeenCalled();
});

it.each([
  ["23505", "duplicate"],
  ["22023", "invalid"],
  ["42501", "unavailable"],
])("maps %s to %s without exposing database messages", async (code, status) => {
  rpc.mockReturnValue(
    requestFor(undefined, { code, message: "Fictional raw error" }),
  );
  await expect(
    saveDirectoryEntry(companyId, "person", edit, formFor("Fictional")),
  ).resolves.toEqual({ status });
});

it("distinguishes a stale edit from an unavailable or foreign ID with a scoped read", async () => {
  rpc.mockReturnValue(requestFor(undefined, { code: "P0002" }));
  const current = queryFor({
    ...row(1),
    updated_at: "2026-12-12T10:20:30.123457+00:00",
  });
  await expect(
    saveDirectoryEntry(companyId, "person", edit, formFor("Fictional")),
  ).resolves.toEqual({ status: "stale" });
  expect(current.eq.mock.calls).toEqual([
    ["company_id", companyId],
    ["id", edit.id],
  ]);

  queryFor(null);
  await expect(
    saveDirectoryEntry(companyId, "person", edit, formFor("Fictional")),
  ).resolves.toEqual({ status: "unavailable" });
  expect(rpc).toHaveBeenLastCalledWith("save_person", {
    p_company_id: companyId,
    p_name: "Fictional",
    p_id: edit.id,
    p_expected_updated_at: updatedAt,
  });
});
