import {
  companyRecordHistoryEventKinds,
  vaultHistoryEventKinds,
  type WorkspaceScope,
} from "@opencharter/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getVaultSession } from "../auth/session";
import { obligationHistoryEventKinds } from "../compliance/history";
import { readWorkspaceHistory } from "./index";

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getVaultSession: vi.fn() }));

const upstream = vi.fn<typeof fetch>();
const verify = vi.mocked(getVaultSession);
const id = (n: number) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const companyId = id(101);
const userId = id(102);
const actor = id(103);
const origin = "http://127.0.0.1:54321";
const first = "2028-02-29T23:59:59.999999+00:00";
const middle = "2028-03-01T00:00:00+00:00";
const last = "2028-03-01T00:00:00.000001+00:00";
const cutoff = "2028-03-01T00:00:00.000001Z";
const selection = { companyId, workspaceScope: "record", cutoff: last };
const source = { document_id: id(104), document_version_id: id(105) };
const applied = "count=exact, handling=strict, timezone=UTC";
const authorization = {
  status: "authorized",
  companyId,
  userId,
  bearer: "Bearer synthetic.history.session",
} as const;

function event<Payload extends object>(
  n: number,
  workspace_scope: WorkspaceScope,
  kind: string,
  created_at: string,
  payload: Payload,
) {
  return {
    id: id(n),
    company_id: companyId,
    workspace_scope,
    kind,
    created_at,
    created_by: actor,
    privileged: false,
    payload,
  };
}

function person(n: number) {
  return event(n, "record", "record.person.created", middle, {
    record_type: "person",
    record_id: id(1000 + n),
    before: null,
    after: { name: "Fictional Person" },
    source: null,
  });
}

function vaultCreation(workspaceScope: WorkspaceScope, privileged = false) {
  return {
    ...event(2, workspaceScope, "vault.document.created", middle, {
      record_type: "document",
      record_id: source.document_id,
      source,
      before: null,
      after: {
        workspace_scope: workspaceScope,
        privileged,
        title: "Fictional records",
        folder: "formation",
        metadata_revision: 1,
        tags: [],
        latest_version: {
          company_id: companyId,
          ...source,
          version_number: 1,
          media_type: "application/pdf",
          size_bytes: 42,
          created_at: middle,
          created_by: actor,
        },
      },
    }),
    privileged,
  };
}

function membership(role = "admin", workspace_scopes: string[] = []) {
  return {
    id: id(203),
    company_id: companyId,
    user_id: userId,
    role,
    workspace_scopes,
    updated_at: middle,
  };
}

function respondMembership(rows: unknown[] = [membership()]) {
  upstream.mockResolvedValueOnce(Response.json(rows));
}

function respondEvents(rows: unknown[], range?: string | null, status = 200) {
  const complete = rows.length ? `0-${rows.length - 1}/${rows.length}` : "*/0";
  const headers = new Headers({ "Preference-Applied": applied });
  if (range !== null) headers.set("Content-Range", range ?? complete);
  upstream.mockResolvedValueOnce(Response.json(rows, { status, headers }));
}

function requestAt(index: number) {
  const [url, options] = upstream.mock.calls[index];
  return { url: new URL(String(url)), options };
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-test-key");
  vi.stubGlobal("fetch", upstream);
  verify.mockResolvedValue({ ...authorization, expiry: Date.now() + 30_000 });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("combines Record and vault histories from one scoped snapshot at microsecond precision", async () => {
  const document = vaultCreation("record");
  const metadata = {
    ...document.payload.after,
    title: "Fictional filing",
    metadata_revision: 2,
  };
  const edited = event(8, "record", "vault.document.metadata_edited", last, {
    ...document.payload,
    before: document.payload.after,
    after: metadata,
  });
  const version2 = { ...source, document_version_id: id(106) };
  const appended = event(
    9,
    "record",
    "vault.document.version_appended",
    "2028-03-01T00:00:00.000002Z",
    {
      ...document.payload,
      source: version2,
      before: metadata,
      after: {
        ...metadata,
        latest_version: {
          ...metadata.latest_version,
          ...version2,
          version_number: 2,
          created_at: "2028-03-01T00:00:00.000002Z",
        },
      },
    },
  );
  const extraction = event(
    6,
    "record",
    "vault.document.extraction_completed",
    last,
    {
      record_type: "document_extraction",
      record_id: source.document_version_id,
      source,
      before: { status: "running" },
      after: {
        status: "succeeded",
        text_status: "text",
        page_count: 1,
        proposal_count: 1,
        has_pdf: false,
      },
    },
  );
  const decision = event(7, "record", "vault.document.term_decided", last, {
    record_type: "document_term_decision",
    record_id: id(107),
    source,
    before: { status: "pending" },
    after: { action: "confirm", proposal_index: 0 },
  });
  const profile = event(5, "record", "record.company_profile.created", first, {
    record_type: "company_profile",
    record_id: companyId,
    before: null,
    source,
    after: {
      jurisdiction: "US-DE",
      formation_date: "2028-02-29",
      registered_agent: null,
      charter_document_version_id: source.document_version_id,
      bylaws_document_version_id: null,
    },
  });
  const org = event(3, "record", "record.organization.created", middle, {
    record_type: "organization",
    record_id: id(108),
    before: null,
    after: { name: "Fictional Organization" },
    source: null,
  });
  const appointment = event(4, "record", "record.role_held.created", middle, {
    record_type: "role_held",
    record_id: id(109),
    before: null,
    source: null,
    after: {
      person_id: person(1).payload.record_id,
      kind: "officer",
      title: "Treasurer",
      starts_on: "2028-02-29",
      ends_on: null,
    },
  });
  const rows = [
    appended,
    edited,
    decision,
    extraction,
    profile,
    appointment,
    org,
    document,
    person(1),
  ];
  respondMembership();
  respondEvents(rows);
  respondMembership();

  const result = await readWorkspaceHistory({
    ...selection,
    cutoff: appended.created_at,
  });
  expect(result.timeline.map(({ id }) => id)).toEqual(
    [5, 1, 2, 3, 4, 6, 7, 8, 9].map(id),
  );
  expect(result.timeline[6]).toEqual(decision);
  expect(result.companyRecord?.profile?.id).toBe(companyId);
  expect(result.companyRecord?.appointments[0].id).toBe(
    appointment.payload.record_id,
  );
  expect(
    result.vault.documents[0].versions.map(
      ({ receipt }) => receipt.document_version_id,
    ),
  ).toEqual([source.document_version_id, version2.document_version_id]);
  expect(result.compliance).toBeNull();
  expect(verify).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));

  expect(upstream).toHaveBeenCalledTimes(3);
  for (const index of [0, 2]) {
    const { url } = requestAt(index);
    expect(url.pathname).toBe("/rest/v1/memberships");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      select: "id,company_id,user_id,role,workspace_scopes,updated_at",
      company_id: `eq.${companyId}`,
      user_id: `eq.${userId}`,
      limit: "2",
    });
  }
  const { url, options } = requestAt(1);
  expect(url.pathname).toBe("/rest/v1/events");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    select:
      "id,company_id,kind,workspace_scope,privileged,created_at,created_by,payload",
    company_id: `eq.${companyId}`,
    workspace_scope: "eq.record",
    privileged: "eq.false",
    kind: `in.(${[...vaultHistoryEventKinds, ...companyRecordHistoryEventKinds].join(",")})`,
    created_at: `lte.${appended.created_at}`,
    order: "created_at.asc,id.asc",
    limit: "500",
  });
  expect(options).toMatchObject({
    cache: "no-store",
    redirect: "error",
    signal: expect.any(AbortSignal),
    headers: {
      Authorization: authorization.bearer,
      apikey: "synthetic-test-key",
      "Cache-Control": "no-store",
      Prefer: "handling=strict, timezone=UTC, count=exact",
    },
  });
});

it("combines Compliance obligation edits and exact closing evidence with Compliance vault events", async () => {
  const open = {
    title: "Review fictional records",
    kind: "deadline",
    cadence: null,
    due_on: "2028-03-02",
    owner_id: userId,
    status: "open",
    source_type: "manual",
    rule_reference: "Example rule",
    source_citation: "Fictional handbook",
    last_reviewed_on: "2028-02-29",
    evidence_document_id: null,
    evidence_document_version_id: null,
    completed_at: null,
    completed_by: null,
    revision: 1,
  };
  const edited = { ...open, due_on: "2028-03-03", revision: 2 };
  const payload = {
    record_type: "obligation",
    record_id: id(110),
    before: null,
    after: open,
    source: null,
  };
  const creation = event(
    1,
    "compliance",
    "compliance.obligation.created",
    first,
    payload,
  );
  const update = event(
    3,
    "compliance",
    "compliance.obligation.updated",
    middle,
    { ...payload, before: open, after: edited },
  );
  const completion = event(
    4,
    "compliance",
    "compliance.obligation.completed",
    last,
    {
      ...payload,
      before: edited,
      source,
      after: {
        ...edited,
        status: "completed",
        revision: 3,
        completed_at: last,
        completed_by: actor,
        evidence_document_id: source.document_id,
        evidence_document_version_id: source.document_version_id,
      },
    },
  );
  const finance = membership("finance", ["compliance"]);
  respondMembership([finance]);
  respondEvents([completion, creation, update, vaultCreation("compliance")]);
  respondMembership([finance]);

  const result = await readWorkspaceHistory({
    ...selection,
    workspaceScope: "compliance",
  });
  expect(result.cutoff).toBe(cutoff);
  expect(result.companyRecord).toBeNull();
  expect(result.timeline.map(({ id }) => id)).toEqual([1, 2, 3, 4].map(id));
  expect(result.timeline[3]).toMatchObject({
    created_by: actor,
    created_at: cutoff,
    payload: { source },
  });
  expect(result.compliance?.obligations[0]).toMatchObject({
    state: {
      owner_id: userId,
      evidence_document_version_id: source.document_version_id,
    },
  });
  expect(requestAt(1).url.searchParams.get("kind")).toBe(
    `in.(${[...vaultHistoryEventKinds, ...obligationHistoryEventKinds].join(",")})`,
  );
});

it.each(["counsel", "admin"])(
  "permits explicit privileged Legal history for %s",
  async (role) => {
    const granted = membership(role, ["legal"]);
    respondMembership([granted]);
    respondEvents([vaultCreation("legal", true)]);
    respondMembership([granted]);

    const result = await readWorkspaceHistory({
      ...selection,
      workspaceScope: "legal",
      includePrivileged: true,
    });
    expect(result.timeline[0].privileged).toBe(true);
    expect(requestAt(1).url.searchParams.has("privileged")).toBe(false);
    expect(requestAt(1).url.searchParams.get("kind")).toBe(
      `in.(${vaultHistoryEventKinds.join(",")})`,
    );
  },
);

it("returns a verified empty Legal history and excludes privilege by default", async () => {
  const counsel = membership("counsel", ["legal"]);
  respondMembership([counsel]);
  respondEvents([]);
  respondMembership([
    { ...counsel, updated_at: "2028-03-01T00:00:00.000000Z" },
  ]);
  await expect(
    readWorkspaceHistory({ ...selection, workspaceScope: "legal" }),
  ).resolves.toMatchObject({
    timeline: [],
    vault: { documents: [] },
  });
  expect(requestAt(1).url.searchParams.get("privileged")).toBe("eq.false");
});

it.each([
  ["outside the Legal workspace", "record", membership(), true],
  ["without a privileged role", "legal", membership("member", ["legal"]), true],
  [
    "without the assigned workspace",
    "legal",
    membership("counsel", ["equity"]),
    false,
  ],
] as const)(
  "denies a query %s",
  async (_label, workspaceScope, row, includePrivileged) => {
    respondMembership([row]);
    await expect(
      readWorkspaceHistory({ ...selection, workspaceScope, includePrivileged }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(upstream).toHaveBeenCalledTimes(1);
  },
);

it("refreshes authority on a later call and rechecks it before returning a history", async () => {
  const legal = {
    ...selection,
    workspaceScope: "legal",
    includePrivileged: true,
  };
  const counsel = membership("counsel", ["legal"]);
  respondMembership([counsel]);
  respondEvents([vaultCreation("legal", true)]);
  respondMembership([counsel]);
  await expect(readWorkspaceHistory(legal)).resolves.toMatchObject({
    timeline: [{ privileged: true }],
  });

  respondMembership([counsel]);
  respondEvents([vaultCreation("legal", true)]);
  respondMembership([membership("member", ["legal"])]);
  await expect(readWorkspaceHistory(legal)).rejects.toMatchObject({
    code: "forbidden",
  });
  expect(verify).toHaveBeenCalledTimes(2);
});

it("does not report an empty history when workspace access has been revoked", async () => {
  respondMembership();
  respondEvents([]);
  respondMembership([]);
  await expect(readWorkspaceHistory(selection)).rejects.toMatchObject({
    code: "forbidden",
  });
});

it("rejects an exact empty result when the workspace grant is replaced during the read", async () => {
  const original = membership("member", ["record"]);
  respondMembership([original]);
  respondEvents([]);
  respondMembership([{ ...original, id: id(204) }]);

  await expect(readWorkspaceHistory(selection)).rejects.toMatchObject({
    code: "unavailable",
  });
  expect(upstream).toHaveBeenCalledTimes(3);
});

it("rejects a reduced Legal result when the privileged grant changes by one microsecond", async () => {
  const counsel = membership("counsel", ["legal"]);
  respondMembership([counsel]);
  respondEvents([vaultCreation("legal")]);
  respondMembership([{ ...counsel, updated_at: last }]);

  await expect(
    readWorkspaceHistory({
      ...selection,
      workspaceScope: "legal",
      includePrivileged: true,
    }),
  ).rejects.toMatchObject({ code: "unavailable" });
  expect(upstream).toHaveBeenCalledTimes(3);
});

it("rejects an invalid cutoff, missing identity and mismatched tenant before reading events", async () => {
  await expect(
    readWorkspaceHistory({ ...selection, cutoff: "2028-02-30T00:00:00Z" }),
  ).rejects.toMatchObject({ code: "invalid_request" });
  verify.mockResolvedValueOnce({ status: "unauthenticated" });
  await expect(readWorkspaceHistory(selection)).rejects.toMatchObject({
    code: "unauthenticated",
  });
  await expect(
    readWorkspaceHistory({ ...selection, companyId: id(111) }),
  ).rejects.toMatchObject({ code: "forbidden" });
  expect(upstream).not.toHaveBeenCalled();
});

it.each([
  { id: "invalid" },
  { updated_at: undefined },
  { updated_at: "2028-03-01T01:00:00+01:00" },
  { user_id: id(201) },
  { company_id: id(202) },
  { role: "guest" },
  { role: "finance", workspace_scopes: ["record"] },
  { workspace_scopes: ["record", "record"] },
])(
  "rejects an invalid actor membership before reading events (%j)",
  async (patch) => {
    respondMembership([{ ...membership(), ...patch }]);
    await expect(readWorkspaceHistory(selection)).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(upstream).toHaveBeenCalledTimes(1);
  },
);

it("accepts a complete selection at the configured row cap", async () => {
  respondMembership();
  respondEvents(Array.from({ length: 500 }, (_, index) => person(index + 1)));
  respondMembership();
  await expect(readWorkspaceHistory(selection)).resolves.toMatchObject({
    timeline: expect.arrayContaining([{ ...person(500) }]),
  });
});

it.each([
  ["missing total", null, 200, 1],
  ["unknown total", "0-0/*", 200, 1],
  ["truncated count", "0-0/2", 206, 1],
  ["inconsistent count", "0-0/2", 200, 1],
  ["wrong range", "1-1/1", 200, 1],
  ["range/body mismatch", "0-1/2", 200, 1],
  ["unknown empty result", "*/*", 200, 0],
  ["empty body with matches", "*/1", 200, 0],
  ["over the row cap", "0-500/501", 200, 501],
] as const)("fails closed for %s", async (_label, range, status, count) => {
  respondMembership();
  respondEvents(
    Array.from({ length: count }, (_, index) => person(index + 1)),
    range,
    status,
  );
  await expect(readWorkspaceHistory(selection)).rejects.toMatchObject({
    code: "unavailable",
  });
  expect(upstream).toHaveBeenCalledTimes(2);
});

it.each([
  "",
  "count=planned, timezone=UTC",
  "count=exact, timezone=America/Los_Angeles",
  "count=exact, timezone=UTC, count=planned",
])("requires acknowledged exact count and UTC (%s)", async (preferences) => {
  respondMembership();
  upstream.mockResolvedValueOnce(
    Response.json([], {
      headers: { "Content-Range": "*/0", "Preference-Applied": preferences },
    }),
  );
  await expect(readWorkspaceHistory(selection)).rejects.toMatchObject({
    code: "unavailable",
  });
});

it.each([
  ["foreign tenant", { company_id: id(999) }],
  ["foreign scope", { workspace_scope: "compliance" }],
  ["non-history kind", { kind: "vault.document.contents_read" }],
  ["future event", { created_at: "2028-03-01T00:00:00.000002Z" }],
  ["non-UTC event", { created_at: "2028-03-01T01:00:00+01:00" }],
  ["privileged event", { privileged: true }],
  ["extra projected field", { updated_at: first }],
  ["malformed payload", { payload: { private: "Synthetic upstream content" } }],
])("rejects a response containing a %s", async (_label, patch) => {
  respondMembership();
  respondEvents([{ ...person(1), ...patch }]);
  await expect(readWorkspaceHistory(selection)).rejects.toMatchObject({
    code: "unavailable",
    message: "Workspace history is unavailable.",
  });
});

it("rejects event IDs duplicated across replayers", async () => {
  respondMembership();
  respondEvents([person(2), vaultCreation("record")]);
  await expect(readWorkspaceHistory(selection)).rejects.toMatchObject({
    code: "unavailable",
  });
});

it.each([
  [
    "non-JSON",
    () =>
      new Response("Synthetic upstream content", {
        headers: { "Content-Range": "*/0" },
      }),
  ],
  [
    "invalid JSON",
    () =>
      new Response("[broken", {
        headers: { "Content-Type": "application/json", "Content-Range": "*/0" },
      }),
  ],
  [
    "over the byte limit",
    () =>
      new Response(" ".repeat(4 * 1024 * 1024 + 1), {
        headers: { "Content-Type": "application/json", "Content-Range": "*/0" },
      }),
  ],
])("rejects a %s response", async (_label, makeResponse) => {
  respondMembership();
  upstream.mockResolvedValueOnce(makeResponse());
  await expect(readWorkspaceHistory(selection)).rejects.toMatchObject({
    code: "unavailable",
  });
});

it("rejects expiry during a protected query", async () => {
  const now = Date.now();
  verify.mockResolvedValueOnce({ ...authorization, expiry: now + 10_000 });
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    respondMembership();
    upstream.mockImplementationOnce(async () => {
      clock.mockReturnValue(now + 10_000);
      return Response.json([], {
        headers: { "Content-Range": "*/0", "Preference-Applied": applied },
      });
    });
    await expect(readWorkspaceHistory(selection)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  } finally {
    clock.mockRestore();
  }
});
