import { createClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import {
  getAppointment,
  getCompanyProfile,
  listAppointments,
  resolveRecordDirectoryEntry,
  resolveRecordSource,
  saveAppointment,
  saveCompanyProfile,
} from "./operations";

const { getDefaultCompanyId, getVerifiedSession, getVaultVersion } = vi.hoisted(
  () => ({
    getDefaultCompanyId: vi.fn(),
    getVerifiedSession: vi.fn(),
    getVaultVersion: vi.fn(),
  }),
);
vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getDefaultCompanyId, getVerifiedSession }));
vi.mock("../vault/listing", () => ({ getVaultVersion }));

const id = (index: number) =>
  `00000000-0000-4000-a000-${String(index).padStart(12, "0")}`;
const companyId = id(1);
const userId = id(2);
const personId = id(3);
const agentId = id(4);
const charterId = id(5);
const bylawsId = id(6);
const evidenceId = id(7);
const documentId = id(8);
const appointmentId = id(9);
const otherCompany = id(99);
const company = { companyId };
const updatedAt = "2026-12-12T10:20:30.123456+00:00";
const later = "2026-12-12T10:20:30.123457+00:00";
const audit = {
  company_id: companyId,
  created_by: userId,
  created_at: updatedAt,
  updated_at: updatedAt,
};
const membership = {
  company_id: companyId,
  user_id: userId,
  role: "member",
  workspace_scopes: ["record"],
};
const profileFields = {
  jurisdiction: "US-DE",
  formation_date: "0001-03-04",
  registered_agent: { kind: "organization", id: agentId },
  charter_document_version_id: charterId,
  bylaws_document_version_id: bylawsId,
};
const profile = { ...profileFields, ...audit };
const roleFields = {
  person_id: personId,
  kind: "director",
  starts_on: "2026-12-01",
  ends_on: "2026-12-01",
  title: "Board Chair",
};
const role = { id: appointmentId, ...roleFields, ...audit };
const roleTarget = { companyId, appointment: { id: appointmentId, updatedAt } };
const profileTarget = { companyId, updatedAt };
const getRole = { companyId, appointmentId };
const rolePage = {
  companyId,
  period: "current",
  asOf: "2026-12-01",
  limit: 1,
} as const;
const requests: Request[] = [];
const signals: (AbortSignal | null | undefined)[] = [];
const responses: Response[] = [];

function reply(data: unknown, status = 200) {
  responses.push(Response.json(data, { status }));
}

function grant(data = membership) {
  reply([data]);
}

function params(index: number) {
  return new URL(requests[index].url).searchParams;
}

function path(index: number) {
  return new URL(requests[index].url).pathname;
}

beforeEach(() => {
  vi.resetAllMocks();
  requests.length = 0;
  signals.length = 0;
  responses.length = 0;
  const client = createClient("http://supabase.example.test", "synthetic-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: async (input, init) => {
        requests.push(new Request(input, init));
        signals.push(init?.signal);
        const response = responses.shift();
        if (!response) throw new Error("Unexpected fictional request");
        return response;
      },
    },
  });
  getVerifiedSession.mockResolvedValue({ client, user: { id: userId } });
  getDefaultCompanyId.mockResolvedValue(companyId);
});

it("does not read or write Record data outside the verified company and current scope", async () => {
  getVerifiedSession.mockResolvedValueOnce(null);
  await expect(getCompanyProfile(company)).rejects.toMatchObject({
    code: "unauthenticated",
  });
  await expect(
    saveAppointment({ companyId: otherCompany, appointment: null }, roleFields),
  ).rejects.toMatchObject({ code: "forbidden" });
  expect(requests).toHaveLength(0);

  grant({ ...membership, workspace_scopes: ["legal"] });
  await expect(getAppointment(getRole)).rejects.toMatchObject({
    code: "forbidden",
  });
  grant({ ...membership, role: "counsel", workspace_scopes: ["legal"] });
  await expect(
    resolveRecordSource({ companyId, versionId: charterId }),
  ).rejects.toMatchObject({ code: "forbidden" });
  reply([]);
  await expect(
    saveCompanyProfile(profileTarget, profileFields),
  ).rejects.toMatchObject({ code: "forbidden" });
  expect(getVaultVersion).not.toHaveBeenCalled();
  expect(requests.map((_, index) => path(index))).toEqual(
    Array(3).fill("/rest/v1/memberships"),
  );
});

it.each([
  [{ ...membership, company_id: otherCompany }],
  [{ ...membership, user_id: id(30) }],
  [membership, membership],
  [{ ...membership, role: "counsel", workspace_scopes: ["record"] }],
])("rejects invalid membership results", async (...rows) => {
  reply(rows);
  await expect(getCompanyProfile(company)).rejects.toMatchObject({
    code: "unavailable",
  });
  expect(requests).toHaveLength(1);
});

it("reads one profile and distinguishes its absence with a new authority check", async () => {
  grant({ ...membership, role: "admin", workspace_scopes: [] });
  reply([profile]);
  await expect(getCompanyProfile(company)).resolves.toEqual(profile);
  grant();
  reply([]);
  await expect(getCompanyProfile(company)).resolves.toBeNull();
  expect(path(0)).toBe("/rest/v1/memberships");
  expect(Object.fromEntries(params(0))).toEqual({
    select: "company_id,user_id,role,workspace_scopes",
    company_id: `eq.${companyId}`,
    user_id: `eq.${userId}`,
    limit: "2",
  });
  expect(path(1)).toBe("/rest/v1/company_profiles");
  expect(Object.fromEntries(params(1))).toEqual({
    select:
      "company_id,jurisdiction,formation_date,registered_agent,charter_document_version_id,bylaws_document_version_id,created_at,updated_at,created_by",
    company_id: `eq.${companyId}`,
    limit: "2",
  });
  expect(requests[1].headers.get("Prefer")).toBe("timezone=UTC");
  expect(path(2)).toBe("/rest/v1/memberships");
  expect(signals[0]).toBeInstanceOf(AbortSignal);
  expect(signals[1]).toBe(signals[0]);
  expect(signals[2]).toBeInstanceOf(AbortSignal);
  expect(signals[2]).not.toBe(signals[0]);
});

it("rejects invalid profile projections without conflating them with an absent profile", async () => {
  for (const data of [
    [{ ...profile, company_id: otherCompany }],
    [{ ...profile, formation_date: "2026-02-29" }],
    [{ ...profile, updated_at: "2026-12-12T10:20:30.123455Z" }],
    [{ ...profile, updated_at: "2026-12-12T02:20:30.123456-08:00" }],
    [{ ...profile, token: "fictional diagnostic" }],
    [profile, profile],
    null,
  ]) {
    grant();
    reply(data);
    await expect(getCompanyProfile(company)).rejects.toMatchObject({
      code: "unavailable",
    });
  }
});

it("pages appointments by start day and ID and treats their end date as inclusive", async () => {
  const earlier = { ...role, id: id(7), ends_on: null };
  grant();
  reply([role, earlier]);
  const first = await listAppointments(rolePage);
  expect(first).toEqual({
    items: [role],
    nextCursor: { startsOn: role.starts_on, id: appointmentId },
  });
  expect(Object.fromEntries(params(1))).toMatchObject({
    company_id: `eq.${companyId}`,
    starts_on: "lte.2026-12-01",
    or: "(ends_on.is.null,ends_on.gte.2026-12-01)",
    order: "starts_on.desc,id.desc",
    limit: "2",
  });

  grant();
  reply([earlier]);
  await expect(
    listAppointments({ ...rolePage, cursor: first.nextCursor! }),
  ).resolves.toEqual({ items: [earlier], nextCursor: null });
  expect(params(3).getAll("or")).toEqual([
    `(starts_on.lt.2026-12-01,and(starts_on.eq.2026-12-01,id.lt.${appointmentId}))`,
    "(ends_on.is.null,ends_on.gte.2026-12-01)",
  ]);

  grant();
  reply([role]);
  await expect(
    listAppointments({ companyId, period: "historical", asOf: "2026-12-02" }),
  ).resolves.toEqual({ items: [role], nextCursor: null });
  expect(params(5).get("ends_on")).toBe("lt.2026-12-02");
  expect(params(5).get("limit")).toBe("26");

  const future = { ...role, starts_on: "2027-01-01", ends_on: null };
  grant();
  reply([future]);
  await expect(listAppointments({ companyId, period: "all" })).resolves.toEqual(
    { items: [future], nextCursor: null },
  );
  expect(params(7).has("starts_on")).toBe(false);
  expect(params(7).has("ends_on")).toBe(false);
});

it("requests a lookahead row for a full 50-appointment page", async () => {
  const rows = Array.from({ length: 51 }, (_, index) => ({
    ...role,
    id: id(51 - index),
  }));
  const page = { companyId, period: "all", limit: 50 } as const;
  grant();
  reply(rows);
  const { items, nextCursor } = await listAppointments(page);
  expect(params(1).get("limit")).toBe("51");
  expect(items).toEqual(rows.slice(0, 50));
  expect(nextCursor).toEqual({ startsOn: role.starts_on, id: id(2) });

  grant();
  reply(rows.slice(50));
  await expect(
    listAppointments({ ...page, cursor: nextCursor! }),
  ).resolves.toEqual({ items: rows.slice(50), nextCursor: null });
});

it("rejects oversized, duplicate, misordered, foreign, out-of-period and out-of-cursor appointment results", async () => {
  for (const data of [
    [role, { ...role, id: id(8) }, { ...role, id: id(7) }],
    [role, role],
    [{ ...role, id: id(8) }, role],
    [{ ...role, company_id: otherCompany }],
    [{ ...role, starts_on: "2026-12-02", ends_on: null }],
    [{ ...role, starts_on: "2026-11-01", ends_on: "2026-11-29" }],
  ]) {
    grant();
    reply(data);
    await expect(listAppointments(rolePage)).rejects.toMatchObject({
      code: "unavailable",
    });
  }
  grant();
  reply([role]);
  await expect(
    listAppointments({
      ...rolePage,
      cursor: { startsOn: role.starts_on, id: appointmentId },
    }),
  ).rejects.toMatchObject({ code: "unavailable" });
  grant();
  reply([role]);
  await expect(
    listAppointments({ ...rolePage, period: "historical" }),
  ).rejects.toMatchObject({ code: "unavailable" });
});

it("looks up exact appointments and both directory kinds independently of list pages", async () => {
  const person = { id: personId, name: "Fictional Person", ...audit };
  const organization = { id: agentId, name: "Fictional Agent", ...audit };
  grant();
  reply([role]);
  await expect(getAppointment(getRole)).resolves.toEqual(role);
  grant();
  reply([person]);
  await expect(
    resolveRecordDirectoryEntry({ companyId, kind: "person", id: personId }),
  ).resolves.toEqual(person);
  grant();
  reply([organization]);
  await expect(
    resolveRecordDirectoryEntry({
      companyId,
      kind: "organization",
      id: agentId,
    }),
  ).resolves.toEqual(organization);
  expect([path(1), path(3), path(5)]).toEqual([
    "/rest/v1/roles_held",
    "/rest/v1/people",
    "/rest/v1/organizations",
  ]);
  [appointmentId, personId, agentId].forEach((value, index) => {
    const request = index * 2 + 1;
    expect(Object.fromEntries(params(request))).toMatchObject({
      company_id: `eq.${companyId}`,
      id: `eq.${value}`,
      limit: "2",
    });
    expect(requests[request].headers.get("Prefer")).toBe("timezone=UTC");
    expect(requests[request].url).not.toContain("Fictional");
  });

  grant();
  reply([]);
  await expect(getAppointment(getRole)).resolves.toBeNull();
  grant();
  reply([]);
  await expect(
    resolveRecordDirectoryEntry({ companyId, kind: "person", id: personId }),
  ).resolves.toBeNull();
  grant();
  reply([{ ...role, id: personId }]);
  await expect(getAppointment(getRole)).rejects.toMatchObject({
    code: "unavailable",
  });
  grant();
  reply([{ ...person, company_id: otherCompany }]);
  await expect(
    resolveRecordDirectoryEntry({ companyId, kind: "person", id: personId }),
  ).rejects.toMatchObject({ code: "unavailable" });
});

it("returns the exact T41 version under current Record authority", async () => {
  const document = {
    id: documentId,
    company_id: companyId,
    title: "Fictional Charter",
    workspace_scope: "record",
    privileged: false,
    head: { id: id(50) },
  };
  const version = {
    id: charterId,
    company_id: companyId,
    document_id: documentId,
    version_number: 1,
  };
  grant();
  getVaultVersion.mockResolvedValueOnce({ document, version });
  await expect(
    resolveRecordSource({ companyId, versionId: charterId }),
  ).resolves.toEqual({
    documentId,
    versionId: charterId,
    title: document.title,
    versionNumber: 1,
  });
  expect(getVaultVersion).toHaveBeenCalledWith({
    workspaceScope: "record",
    documentId: undefined,
    versionId: charterId,
  });
  grant();
  getVaultVersion.mockResolvedValueOnce(null);
  await expect(
    resolveRecordSource({ companyId, documentId, versionId: charterId }),
  ).resolves.toBeNull();

  for (const result of [
    { document: { ...document, company_id: otherCompany }, version },
    { document: { ...document, workspace_scope: "legal" }, version },
    { document: { ...document, privileged: true }, version },
    { document, version: { ...version, company_id: otherCompany } },
    { document, version: { ...version, id: document.head.id } },
    { document, version: { ...version, document_id: evidenceId } },
    {
      document: { ...document, id: evidenceId },
      version: { ...version, document_id: evidenceId },
    },
  ]) {
    grant();
    getVaultVersion.mockResolvedValueOnce(result);
    await expect(
      resolveRecordSource({ companyId, documentId, versionId: charterId }),
    ).rejects.toMatchObject({ code: "unavailable" });
  }
});

it("creates both full records using authenticated POSTs and clears nullable fields", async () => {
  grant();
  reply(profile);
  await expect(
    saveCompanyProfile(
      { companyId, updatedAt: null },
      profileFields,
      evidenceId,
    ),
  ).resolves.toEqual(profile);
  expect(path(1)).toBe("/rest/v1/rpc/save_company_profile");
  expect(await requests[1].json()).toEqual({
    p_company_id: companyId,
    p_jurisdiction: "US-DE",
    p_formation_date: "0001-03-04",
    p_registered_agent_kind: "organization",
    p_registered_agent_id: agentId,
    p_charter_document_version_id: charterId,
    p_bylaws_document_version_id: bylawsId,
    p_source_document_version_id: evidenceId,
  });

  grant();
  reply(role);
  await expect(
    saveAppointment(
      { companyId, appointment: null },
      { ...roleFields, title: " Board  Chair " },
    ),
  ).resolves.toEqual(role);
  expect(path(3)).toBe("/rest/v1/rpc/save_role_held");
  expect(await requests[3].json()).toEqual({
    p_company_id: companyId,
    p_person_id: personId,
    p_kind: "director",
    p_title: "Board Chair",
    p_starts_on: "2026-12-01",
    p_ends_on: "2026-12-01",
  });

  const cleared = {
    ...profileFields,
    registered_agent: null,
    charter_document_version_id: null,
    bylaws_document_version_id: null,
  };
  grant();
  reply({ ...audit, ...cleared, updated_at: later });
  await expect(
    saveCompanyProfile(profileTarget, cleared),
  ).resolves.toMatchObject(cleared);
  expect(await requests[5].json()).toMatchObject({
    p_registered_agent_kind: null,
    p_registered_agent_id: null,
    p_charter_document_version_id: null,
    p_bylaws_document_version_id: null,
    p_expected_updated_at: updatedAt,
  });

  grant();
  reply({ ...role, updated_at: later, ends_on: null });
  await expect(
    saveAppointment(roleTarget, { ...roleFields, ends_on: null }, evidenceId),
  ).resolves.toMatchObject({ ends_on: null, updated_at: later });
  expect(await requests[7].json()).toMatchObject({
    p_id: appointmentId,
    p_expected_updated_at: updatedAt,
    p_ends_on: null,
    p_source_document_version_id: evidenceId,
  });

  for (const request of requests.filter(
    (request) => request.method === "POST",
  )) {
    expect(new URL(request.url).search).toBe("");
    expect(request.headers.get("Prefer")).toBe("timezone=UTC");
    expect(request.headers.get("Authorization")).toBe("Bearer synthetic-key");
  }
});

it("sends the exact revisions returned by reads and lets the RPC reject stale changes", async () => {
  grant();
  reply([profile]);
  const displayedProfile = await getCompanyProfile(company);
  grant();
  reply([role]);
  const displayedAppointment = await getAppointment(getRole);
  if (!displayedProfile || !displayedAppointment)
    throw new Error("Expected fictional records");

  grant();
  reply(
    {
      code: "P0002",
      message: "Company profile unavailable or changed",
      details: "Fictional diagnostic",
    },
    400,
  );
  await expect(
    saveCompanyProfile(
      { ...company, updatedAt: displayedProfile.updated_at },
      profileFields,
    ),
  ).rejects.toMatchObject({ code: "conflict" });
  grant();
  reply(
    {
      code: "P0002",
      message: "Role appointment unavailable or changed",
      details: "Fictional diagnostic",
    },
    400,
  );
  await expect(
    saveAppointment(
      {
        ...company,
        appointment: {
          id: displayedAppointment.id,
          updatedAt: displayedAppointment.updated_at,
        },
      },
      roleFields,
    ),
  ).rejects.toMatchObject({ code: "conflict" });

  expect(requests).toHaveLength(8);
  expect(await requests[5].json()).toMatchObject({
    p_expected_updated_at: updatedAt,
  });
  expect(await requests[7].json()).toMatchObject({
    p_id: appointmentId,
    p_expected_updated_at: updatedAt,
  });
});

it("rejects edits whose receipt was created after the displayed revision", async () => {
  grant();
  reply({ ...profile, created_at: later, updated_at: later });
  await expect(
    saveCompanyProfile(profileTarget, profileFields),
  ).rejects.toMatchObject({ code: "unavailable" });

  grant();
  reply({ ...role, created_at: later, updated_at: later });
  await expect(saveAppointment(roleTarget, roleFields)).rejects.toMatchObject({
    code: "unavailable",
  });
});

it("requires a newer revision for an evidence-only appointment edit and accepts canonical no-ops", async () => {
  const echoedRole = { ...role, updated_at: "2026-12-12T10:20:30.123456Z" };
  grant();
  reply(echoedRole);
  await expect(
    saveAppointment(roleTarget, roleFields, evidenceId),
  ).rejects.toMatchObject({ code: "unavailable" });

  const savedRole = { ...role, updated_at: later };
  grant();
  reply(savedRole);
  await expect(
    saveAppointment(roleTarget, roleFields, evidenceId),
  ).resolves.toEqual(savedRole);

  grant();
  reply(echoedRole);
  await expect(saveAppointment(roleTarget, roleFields)).resolves.toEqual(
    echoedRole,
  );

  grant();
  reply(profile);
  await expect(
    saveCompanyProfile(profileTarget, profileFields, evidenceId),
  ).resolves.toEqual(profile);
});

it("rejects invalid dates, targets, URLs and additional editable fields before using Supabase", async () => {
  const operations = [
    () =>
      saveCompanyProfile(
        { ...profileTarget, updatedAt: "2026-12-12T10:20:30.1234567Z" },
        profileFields,
      ),
    () =>
      saveCompanyProfile(
        { ...profileTarget, updatedAt: "2026-12-12T10:20Z" },
        profileFields,
      ),
    () =>
      saveCompanyProfile(profileTarget, {
        ...profileFields,
        company_id: otherCompany,
      }),
    () =>
      saveCompanyProfile(profileTarget, {
        ...profileFields,
        formation_date: "0000-01-01",
      }),
    () =>
      saveCompanyProfile(
        profileTarget,
        profileFields,
        "Fictional evidence title",
      ),
    () =>
      saveAppointment(roleTarget, {
        ...roleFields,
        id: id(12),
        updated_at: later,
      }),
    () => saveAppointment(roleTarget, { ...roleFields, ends_on: "2026-11-30" }),
    () => getAppointment({ companyId, appointmentId: "Fictional name" }),
    () => resolveRecordSource({ companyId, versionId: "Fictional title" }),
    () =>
      listAppointments({
        ...rolePage,
        cursor: { id: "sql", startsOn: "2026-12-01" },
      }),
    () => listAppointments({ ...rolePage, limit: 51 }),
  ];
  for (const operation of operations)
    await expect(operation()).rejects.toMatchObject({
      code: "invalid_request",
    });
  expect(requests).toHaveLength(0);
});

it.each([
  [403, "42501", "Fictional diagnostic", "forbidden"],
  [401, "PGRST301", "Fictional diagnostic", "unauthenticated"],
  [400, "22023", "Fictional diagnostic", "invalid_request"],
  [409, "23503", "Fictional diagnostic", "directory_reference_unavailable"],
  [400, "P0002", "Record document version unavailable", "source_unavailable"],
  [500, "P0002", "Fictional diagnostic", "unavailable"],
  [500, "XX000", "Fictional diagnostic", "unavailable"],
])("maps %s %s to a safe error", async (status, code, message, expected) => {
  grant();
  reply(
    { code, message, details: "Fictional secret", hint: "Fictional hint" },
    status,
  );
  const result = await saveAppointment(roleTarget, roleFields).catch(
    (error: unknown) => error,
  );
  expect(result).toMatchObject({ code: expected });
  expect(JSON.stringify(result)).not.toContain("Fictional");
  expect(String(result)).not.toContain("Fictional");
});

it("rejects malicious write receipts and sanitizes unexpected transport errors", async () => {
  for (const data of [
    { ...role, id: id(23) },
    { ...role, company_id: otherCompany },
    { ...role, title: "Fictional mismatched title" },
    {
      ...role,
      created_at: "2026-12-12T10:20:30.123450Z",
      updated_at: "2026-12-12T10:20:30.123455Z",
    },
    { ...role, extra: "Fictional diagnostic" },
  ]) {
    grant();
    reply(data);
    await expect(saveAppointment(roleTarget, roleFields)).rejects.toMatchObject(
      { code: "unavailable" },
    );
  }
  grant();
  reply({ ...profile, created_by: id(42) });
  await expect(
    saveCompanyProfile({ companyId, updatedAt: null }, profileFields),
  ).rejects.toMatchObject({ code: "unavailable" });
  grant();
  reply({ ...profile, charter_document_version_id: id(42) });
  await expect(
    saveCompanyProfile(profileTarget, profileFields),
  ).rejects.toMatchObject({ code: "unavailable" });

  getVerifiedSession.mockRejectedValueOnce(new Error("Fictional raw token"));
  await expect(getCompanyProfile(company)).rejects.toMatchObject({
    code: "unavailable",
    message: "The company record operation is unavailable.",
  });
});
