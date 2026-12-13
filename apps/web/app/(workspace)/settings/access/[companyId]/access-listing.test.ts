import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import {
  accessPageSize,
  listInvitations,
  listMembers,
  stillCompanyAdmin,
} from "./access-listing";
import { accessHref, parseAccessView } from "./access-view";

vi.mock("server-only", () => ({}));

function id(n: number) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

const companyId = id(100);
const actorId = id(200);
const updatedAt = "2026-12-01T12:00:00.123456+00:00";
const projection = "id,user_id,email,role,workspace_scopes,updated_at";

function member(n: number) {
  return {
    id: id(n),
    user_id: n === 43 ? actorId : id(300 + n),
    email: `fictional-member-${n}@example.test`,
    role: n === 43 ? "admin" : "member",
    workspace_scopes: [],
    updated_at: updatedAt,
  };
}

function invitation(n: number) {
  return {
    id: id(n),
    company_id: companyId,
    email: `fictional-invitation-${n}@example.test`,
    role: "member",
    workspace_scopes: [],
    // Row 22 sorts before all the ties, while row 23 sorts after them.
    created_at: `2026-12-01T12:00:00.${n === 22 ? "123457" : n === 23 ? "123455" : "123456"}+00:00`,
    updated_at: updatedAt,
    created_by: null,
    expires_at: "2026-12-07T12:00:00Z",
    accepted_at: null,
    revoked_at: null,
  };
}

function mockApi(reply: (url: URL, init?: RequestInit) => unknown) {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    Response.json(reply(new URL(String(input)), init)),
  );
  const client = createClient(
    "https://example.test",
    "synthetic-publishable-key",
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch },
    },
  );
  return { client, fetch };
}

it("loads every member in both directions even below the requested API limit", async () => {
  const roster = Array.from({ length: 43 }, (_, index) => member(index + 1));
  const { client } = mockApi((url, init) => {
    const query = url.searchParams;
    expect(url.pathname).toBe("/rest/v1/rpc/list_company_membership_access");
    expect(init?.body).toBe(JSON.stringify({ p_company_id: companyId }));
    expect(new Headers(init?.headers).get("prefer")).toBe("timezone=UTC");
    expect(query.get("select")).toBe(projection);
    expect(Number(query.get("limit"))).toBeLessThanOrEqual(accessPageSize + 1);
    const backwards = query.get("order") === "id.desc";
    expect(query.get("order")).toBe(backwards ? "id.desc" : "id.asc");
    const edge = query.get("id");
    const rows = edge
      ? roster.filter(({ id }) =>
          backwards ? id < edge.slice(3) : id > edge.slice(3),
        )
      : [...roster];
    if (edge) expect(edge.slice(0, 3)).toBe(backwards ? "lt." : "gt.");
    if (backwards) rows.reverse();
    return rows.slice(0, Math.min(7, Number(query.get("limit"))));
  });

  const first = await listMembers(client, companyId);
  const second = await listMembers(client, companyId, first.next!);
  const last = await listMembers(client, companyId, second.next!);
  expect(first.previous).toBeUndefined();
  expect(last.next).toBeUndefined();
  expect(last.items).toHaveLength(3);
  expect(first.items.every((row) => row.user_id !== actorId)).toBe(true);
  expect([...first.items, ...second.items, ...last.items]).toEqual(roster);
  expect((await listMembers(client, companyId, last.previous!)).items).toEqual(
    second.items,
  );
  expect(
    (await listMembers(client, companyId, second.previous!)).items,
  ).toEqual(first.items);
});

it("orders invitation ties by ID and retains all cursor microseconds on forward and reverse reads", async () => {
  const rows = [
    22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2,
    1, 23,
  ].map(invitation);
  const responses = [
    rows.slice(0, 21),
    rows.slice(20),
    [],
    rows.slice(0, 1),
    rows.slice(0, 20).reverse(),
    [],
    rows.slice(-1),
  ];
  const { client, fetch } = mockApi((url, init) => {
    expect(url.pathname).toBe("/rest/v1/invitations");
    expect(url.searchParams.get("company_id")).toBe(`eq.${companyId}`);
    expect(url.searchParams.get("select")).not.toContain("token_hash");
    expect(new Headers(init?.headers).get("prefer")).toBe("timezone=UTC");
    if (!responses.length) throw new Error("Unexpected read");
    return responses.shift();
  });

  const first = await listInvitations(client, companyId);
  expect(first.items.map(({ id }) => id)).toEqual(
    rows.slice(0, 20).map(({ id }) => id),
  );
  expect(first.next).toEqual({
    direction: "next",
    position: { id: id(3), createdAt: "2026-12-01T12:00:00.123456Z" },
  });
  const last = await listInvitations(client, companyId, first.next!);
  expect(last.items.map(({ id }) => id)).toEqual([id(2), id(1), id(23)]);
  expect(last.next).toBeUndefined();
  expect(
    (await listInvitations(client, companyId, last.previous!)).items,
  ).toEqual(first.items);
  expect(responses).toHaveLength(0);
  const [firstQuery, nextQuery, , , prevQuery] = fetch.mock.calls.map(
    ([url]) => new URL(String(url)).searchParams,
  );
  expect(firstQuery?.get("order")).toBe("created_at.desc,id.desc");
  expect(nextQuery?.get("order")).toBe("created_at.desc,id.desc");
  expect(nextQuery?.get("or")).toBe(
    `(created_at.lt.2026-12-01T12:00:00.123456Z,and(created_at.eq.2026-12-01T12:00:00.123456Z,id.lt.${id(3)}))`,
  );
  expect(prevQuery?.get("order")).toBe("created_at.asc,id.asc");
  expect(prevQuery?.get("or")).toBe(
    `(created_at.gt.2026-12-01T12:00:00.123456Z,and(created_at.eq.2026-12-01T12:00:00.123456Z,id.gt.${id(2)}))`,
  );
});

it("rejects rows from another company and refuses a nonadvancing API response", async () => {
  const crossCompany = mockApi(() => [
    { ...invitation(1), company_id: id(101) },
  ]);
  await expect(listInvitations(crossCompany.client, companyId)).rejects.toThrow(
    "Could not load company access",
  );
  const repeated = mockApi(() => [member(2)]);
  await expect(listMembers(repeated.client, companyId)).rejects.toThrow(
    "Could not load company access",
  );
  expect(repeated.fetch).toHaveBeenCalledTimes(2);
});

it("checks current admin authority by company and verified actor independent of roster pages", async () => {
  const roles = [{ role: "admin" }, { role: "member" }, null];
  const { client } = mockApi((url) => {
    expect(url.pathname).toBe("/rest/v1/memberships");
    expect(url.searchParams.get("company_id")).toBe(`eq.${companyId}`);
    expect(url.searchParams.get("user_id")).toBe(`eq.${actorId}`);
    const result = roles.shift();
    return result ? [result] : [];
  });
  await expect(stillCompanyAdmin(client, companyId, actorId)).resolves.toBe(
    true,
  );
  await expect(stillCompanyAdmin(client, companyId, actorId)).resolves.toBe(
    false,
  );
  await expect(stillCompanyAdmin(client, companyId, actorId)).resolves.toBe(
    false,
  );
});

it.each([
  [`next~${id(1)}~2026-02-30T00:00:00.123456Z`],
  [`next~${id(1)}~0000-02-29T00:00:00.123456Z`],
  [`next~${id(1)}~2026-12-01T12:00:00.1234567Z`],
  [`next~${id(1)}~2026-12-01T12:00:00.123456-08:00`],
  [`next~${id(1)}~2026-12-01T12:00:00Z,id.gt.${id(9)}`],
  [[`next~${id(1)}~2026-12-01T12:00:00Z`]],
])("rejects an invalid invitation cursor %j", (value) => {
  expect(parseAccessView({ invitations: value }).invitations.success).toBe(
    false,
  );
});

it("builds URLs from validated cursor fields and a notice only", () => {
  const view = parseAccessView({
    members: [`next~${id(1)}`, `previous~${id(2)}`],
    invitations: `previous~${id(3)}~${updatedAt}`,
    email: "fictional-invitation@example.test",
  });
  expect(view.members.success).toBe(false);
  expect(
    accessHref(
      companyId,
      { members: view.members.data, invitations: view.invitations.data },
      "invitation-revoked",
    ),
  ).toBe(
    `/settings/access/${companyId}?invitations=previous%7E${id(3)}%7E2026-12-01T12%3A00%3A00.123456Z&notice=invitation-revoked`,
  );
});
