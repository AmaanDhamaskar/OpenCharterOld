import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEquityWorkerSession } from "../auth/session";
import { decideHolderMapping, readHolderMapping } from "./holder-mapping";

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getEquityWorkerSession: vi.fn() }));

const uuid = (value: number) =>
  `10000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const selection = {
  company_id: uuid(1),
  actor_id: uuid(2),
  actor_membership_id: uuid(3),
  actor_membership_updated_at: "2026-12-01T08:30:00.123456+00:00",
};
const binding = {
  company_id: selection.company_id,
  mapping_id: uuid(4),
  recipient_id: uuid(5),
  recipient_membership_id: uuid(6),
  recipient_membership_updated_at: "2026-12-01T08:31:00.000001+00:00",
  stakeholder_id: uuid(7),
  recipient_verified: true,
};
const revision = "9007199254740993";
const nextRevision = "9007199254740994";
const assign = {
  ...selection,
  recipient_id: binding.recipient_id,
  recipient_membership_id: binding.recipient_membership_id,
  recipient_membership_updated_at: binding.recipient_membership_updated_at,
  stakeholder_id: binding.stakeholder_id,
  expected_revision: revision,
  action: "assign",
  mapping_id: null,
  approved: true,
};
const revoke = { ...assign, action: "revoke", mapping_id: binding.mapping_id };
const receipt = {
  company_id: selection.company_id,
  decision_id: binding.mapping_id,
  mapping_id: binding.mapping_id,
  revision: nextRevision,
  action: "assign",
  decided_at: "2026-12-01T08:31:01.123457+00:00",
  audit_id: uuid(8),
};
const revoked = { ...receipt, action: "revoke", decision_id: uuid(9) };
const assignedAudit = {
  id: receipt.audit_id,
  company_id: receipt.company_id,
  action: "equity.holder_mapping.assigned",
  resource_type: "holder_mapping",
  created_by: selection.actor_id,
  created_at: receipt.decided_at,
};
const revokedAudit = {
  ...assignedAudit,
  id: revoked.audit_id,
  action: "equity.holder_mapping.revoked",
};
const self = {
  ...binding,
  recipient_id: selection.actor_id,
  recipient_membership_id: selection.actor_membership_id,
  recipient_membership_updated_at: selection.actor_membership_updated_at,
};
const authorized = vi.mocked(getEquityWorkerSession);
type Session = Extract<
  Awaited<ReturnType<typeof authorized>>,
  { status: "authorized" }
>;
let session: Session = {
  status: "authorized",
  companyId: selection.company_id,
  bearer: "Bearer synthetic-caller",
  expiry: 0,
  verified: {
    user: {
      id: selection.actor_id,
      is_anonymous: false,
    } as Session["verified"]["user"],
    client: {} as Session["verified"]["client"],
  },
};

const fetchRpc = vi.fn<typeof fetch>();
const readRpc = "/rest/v1/rpc/read_holder_mapping";
const decisionRpc = "/rest/v1/rpc/record_holder_mapping_decision";
const auditPath = "/rest/v1/audit_log";

function scalar(value: unknown, range = "0-0/*", status = 200) {
  return Response.json(value, {
    status,
    headers: { "Content-Range": range },
  });
}

function queue(...payloads: unknown[]) {
  for (const payload of payloads) {
    fetchRpc.mockResolvedValueOnce(scalar(payload));
  }
}

function auditWithNonUtcDefault(
  audit: typeof assignedAudit,
  init?: RequestInit,
) {
  const utc = new Headers(init?.headers).get("Prefer") === "timezone=UTC";
  const createdAt = utc ? audit.created_at : "2026-12-01T03:31:01.123457-05:00";
  return Response.json(
    [{ ...audit, created_at: createdAt }],
    utc ? { headers: { "Preference-Applied": "timezone=UTC" } } : undefined,
  );
}

function requestPaths() {
  return fetchRpc.mock.calls.map(([url]) => new URL(String(url)).pathname);
}

function requestBody(index: number): unknown {
  return JSON.parse(String(fetchRpc.mock.calls[index]?.[1]?.body));
}

async function expectCode(operation: Promise<unknown>, code: string) {
  await expect(operation).rejects.toMatchObject({ code });
}

function rawJson(body: string, length?: string) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (length !== undefined) headers.set("Content-Length", length);
  return new Response(body, { headers });
}

beforeEach(() => {
  vi.resetAllMocks();
  session = { ...session, expiry: Date.now() + 60_000 };
  authorized.mockResolvedValue(session);
  vi.stubGlobal("fetch", fetchRpc);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.example");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-public-key");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("holder mapping lookups", () => {
  it("uses the holder's exact grant without an Equity scope", async () => {
    queue(self);
    fetchRpc.mockResolvedValueOnce(scalar(null, "0-0/1"));
    await expect(readHolderMapping(selection)).resolves.toEqual({
      kind: "holder",
      mapping: self,
    });
    await expect(readHolderMapping(selection)).resolves.toEqual({
      kind: "holder",
      mapping: null,
    });
    expect(requestBody(0)).toEqual({
      p_company_id: selection.company_id,
      p_actor_id: selection.actor_id,
      p_actor_membership_id: selection.actor_membership_id,
      p_actor_membership_updated_at: selection.actor_membership_updated_at,
      p_recipient_id: selection.actor_id,
    });
  });

  it("reads admin snapshots for self and recipients", async () => {
    queue(
      { mapping: self, revision },
      { mapping: binding, revision },
      { mapping: null, revision: "0" },
    );
    await expect(readHolderMapping(selection)).resolves.toEqual({
      kind: "admin",
      mapping: self,
      revision,
    });
    const other = { ...selection, recipient_id: binding.recipient_id };
    await expect(readHolderMapping(other)).resolves.toEqual({
      kind: "admin",
      mapping: binding,
      revision,
    });
    await expect(readHolderMapping(other)).resolves.toEqual({
      kind: "admin",
      mapping: null,
      revision: "0",
    });
  });

  it("denies foreign, anonymous and expired sessions", async () => {
    const foreignCompany = { ...selection, company_id: uuid(12) };
    const foreignActor = { ...selection, actor_id: uuid(12) };
    await expectCode(readHolderMapping(foreignCompany), "forbidden");
    await expectCode(readHolderMapping(foreignActor), "forbidden");
    authorized.mockResolvedValueOnce({ status: "unauthenticated" });
    await expectCode(readHolderMapping(selection), "unauthenticated");
    authorized.mockResolvedValueOnce({
      ...session,
      verified: {
        ...session.verified,
        user: { ...session.verified.user, is_anonymous: true },
      },
    });
    await expectCode(readHolderMapping(selection), "unauthenticated");
    authorized.mockResolvedValueOnce({ ...session, expiry: Date.now() });
    await expectCode(readHolderMapping(selection), "unauthenticated");
    expect(fetchRpc).not.toHaveBeenCalled();
  });

  it("denies a session rotated while a lookup was in flight", async () => {
    queue(self);
    authorized.mockResolvedValueOnce(session);
    authorized.mockResolvedValueOnce({
      ...session,
      bearer: "Bearer rotated-caller",
    });
    await expectCode(readHolderMapping(selection), "unauthenticated");
  });

  it("redacts other-recipient and stale-grant denials", async () => {
    const denied = { code: "42501", message: "private synthetic diagnostic" };
    for (const input of [
      { ...selection, recipient_id: binding.recipient_id },
      { ...selection, actor_membership_id: uuid(12) },
    ]) {
      fetchRpc.mockResolvedValueOnce(Response.json(denied, { status: 403 }));
      await expect(readHolderMapping(input)).rejects.toMatchObject({
        code: "forbidden",
        message: "Holder mapping access was denied.",
      });
    }
    expect(requestPaths()).toEqual([readRpc, readRpc]);
  });

  it.each([
    [{ ...self, recipient_membership_id: uuid(12) }],
    [{ ...self, recipient_verified: false }],
    [binding],
    [{ mapping: self, revision: 0 }],
    [{ mapping: self, revision: "0" }],
    [{ mapping: self, revision: "9223372036854775808" }],
    [{ ...self, unexpected: true }],
    [[self]],
  ])("rejects malformed or mismatched records", async (payload) => {
    queue(payload);
    await expectCode(readHolderMapping(selection), "unavailable");
  });

  it("requires the admin envelope for another recipient", async () => {
    queue(binding);
    const other = { ...selection, recipient_id: binding.recipient_id };
    await expectCode(readHolderMapping(other), "unavailable");
  });
});

describe("holder mapping decisions", () => {
  it("posts the exact assignment and reads it back", async () => {
    const before = { mapping: null, revision };
    const after = { mapping: binding, revision: nextRevision };
    queue(before, receipt);
    fetchRpc.mockImplementationOnce(async (_, init) => {
      expect(authorized).toHaveBeenCalledTimes(2);
      return auditWithNonUtcDefault(assignedAudit, init);
    });
    queue(after);
    await expect(decideHolderMapping(assign)).resolves.toEqual(receipt);
    expect(requestPaths()).toEqual([readRpc, decisionRpc, auditPath, readRpc]);
    expect(authorized).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchRpc.mock.calls) {
      const endpoint = new URL(String(url));
      expect(endpoint.origin).toBe("https://synthetic.example");
      expect(init).toMatchObject({
        redirect: "error",
        cache: "no-store",
        headers: {
          Authorization: session.bearer,
          apikey: "synthetic-public-key",
        },
      });
      if (endpoint.pathname === auditPath) {
        expect(init?.method).toBe("GET");
        expect(init?.body).toBeUndefined();
        expect(Object.fromEntries(endpoint.searchParams)).toEqual({
          select: "id,company_id,action,resource_type,created_by,created_at",
          company_id: `eq.${selection.company_id}`,
          id: `eq.${receipt.audit_id}`,
          resource_type: "eq.holder_mapping",
        });
        expect([...endpoint.searchParams.keys()]).toHaveLength(4);
      } else {
        expect(init?.method).toBe("POST");
        expect(new Headers(init?.headers).has("Prefer")).toBe(false);
        expect(endpoint.search).toBe("");
      }
    }
    const timestamp = binding.recipient_membership_updated_at;
    expect(requestBody(1)).toEqual({
      p_company_id: selection.company_id,
      p_actor_id: selection.actor_id,
      p_actor_membership_id: selection.actor_membership_id,
      p_actor_membership_updated_at: selection.actor_membership_updated_at,
      p_recipient_id: binding.recipient_id,
      p_recipient_membership_id: binding.recipient_membership_id,
      p_recipient_membership_updated_at: timestamp,
      p_stakeholder_id: binding.stakeholder_id,
      p_expected_revision: revision,
      p_action: "assign",
      p_mapping_id: null,
      p_approved: true,
    });
    expect(requestBody(0)).toEqual(requestBody(3));
  });

  it("revokes an unverified recipient's reservation", async () => {
    const before = {
      mapping: { ...binding, recipient_verified: false },
      revision,
    };
    const after = { mapping: null, revision: nextRevision };
    queue(before, revoked);
    fetchRpc.mockImplementationOnce(async (_, init) =>
      auditWithNonUtcDefault(revokedAudit, init),
    );
    queue(after);
    await expect(decideHolderMapping(revoke)).resolves.toEqual(revoked);
    expect(requestPaths()).toEqual([readRpc, decisionRpc, auditPath, readRpc]);
    const timestamp = binding.recipient_membership_updated_at;
    expect(requestBody(1)).toMatchObject({
      p_action: "revoke",
      p_mapping_id: binding.mapping_id,
      p_recipient_membership_id: binding.recipient_membership_id,
      p_recipient_membership_updated_at: timestamp,
      p_stakeholder_id: binding.stakeholder_id,
    });
  });

  it("rejects a rolled-back receipt after a concurrent revocation", async () => {
    const before = { mapping: binding, revision };
    const after = { mapping: null, revision: nextRevision };
    const committedAudit = {
      ...revokedAudit,
      id: uuid(10),
      created_by: uuid(11),
    };

    queue(before, revoked);
    fetchRpc.mockImplementation(async (url) => {
      const endpoint = new URL(String(url));
      if (endpoint.pathname === readRpc) return scalar(after);
      expect(endpoint.pathname).toBe(auditPath);
      return endpoint.searchParams.get("id") === `eq.${committedAudit.id}`
        ? scalar([committedAudit])
        : scalar([], "*/*");
    });

    await expectCode(decideHolderMapping(revoke), "uncertain");
    expect(requestPaths()).toEqual([readRpc, decisionRpc, auditPath]);
  });

  it.each([
    [null],
    [[]],
    [[assignedAudit, assignedAudit]],
    [[{ ...assignedAudit, id: uuid(12) }]],
    [[{ ...assignedAudit, company_id: uuid(12) }]],
    [[{ ...assignedAudit, created_by: uuid(12) }]],
    [[{ ...assignedAudit, action: "equity.holder_mapping.revoked" }]],
    [[{ ...assignedAudit, resource_type: "other" }]],
    [[{ ...assignedAudit, created_at: "2026-12-01T08:31:01.123458+00:00" }]],
    [[{ ...assignedAudit, created_at: "2026-12-01T03:31:01.123457-05:00" }]],
    [[{ ...assignedAudit, unexpected: true }]],
  ])("requires one matching audit row", async (audit) => {
    queue({ mapping: null, revision }, receipt, audit);
    await expectCode(decideHolderMapping(assign), "uncertain");
    expect(requestPaths()).toEqual([readRpc, decisionRpc, auditPath]);
  });

  it("returns uncertain if the caller loses audit access", async () => {
    queue({ mapping: null, revision }, receipt);
    fetchRpc.mockResolvedValueOnce(
      Response.json(
        { message: "private synthetic diagnostic" },
        { status: 403 },
      ),
    );
    await expect(decideHolderMapping(assign)).rejects.toMatchObject({
      code: "uncertain",
      message: "The holder mapping decision remains unconfirmed.",
    });
    expect(requestPaths()).toEqual([readRpc, decisionRpc, auditPath]);
  });

  it.each([
    { approved: false },
    { approved: undefined },
    { expected_revision: "9223372036854775807" },
    { expected_revision: 0 },
    { mapping_id: binding.mapping_id },
    { recipient_membership_updated_at: "2026-12-01T08:31:00.0000010+00:00" },
  ])("requires valid explicit confirmation", async (patch) => {
    const invalid = { ...assign, ...patch };
    await expectCode(decideHolderMapping(invalid), "invalid_request");
    expect(fetchRpc).not.toHaveBeenCalled();
  });

  it("requires an admin result for self assignment", async () => {
    queue(self);
    const assignSelf = {
      ...assign,
      recipient_id: selection.actor_id,
      recipient_membership_id: selection.actor_membership_id,
      recipient_membership_updated_at: selection.actor_membership_updated_at,
    };
    await expectCode(decideHolderMapping(assignSelf), "forbidden");
    expect(requestPaths()).toEqual([readRpc]);
  });

  it.each([
    { mapping: binding, revision: nextRevision },
    { mapping: { ...binding, mapping_id: uuid(12) }, revision },
    { mapping: { ...binding, stakeholder_id: uuid(12) }, revision },
    { mapping: { ...binding, recipient_membership_id: uuid(12) }, revision },
    { mapping: null, revision },
  ])("stops before posting when state changes", async (before) => {
    queue(before);
    await expectCode(decideHolderMapping(revoke), "changed");
    expect(requestPaths()).toEqual([readRpc]);
  });

  it.each([
    { company_id: uuid(12) },
    { decision_id: uuid(12) },
    { audit_id: null },
    { revision },
    { action: "revoke" },
    { decided_at: "2026-13-01T00:00:00+00:00" },
  ])("rejects invalid receipts", async (patch) => {
    queue({ mapping: null, revision }, { ...receipt, ...patch });
    await expectCode(decideHolderMapping(assign), "uncertain");
    expect(requestPaths()).toEqual([readRpc, decisionRpc]);
  });

  it.each(["tx=rollback", "tx=commit, tx=rollback", "tx=unknown", "tx"])(
    "returns uncertain for an ambiguous transaction preference (%s)",
    async (preference) => {
      queue({ mapping: null, revision });
      const headers = { "Preference-Applied": preference };
      fetchRpc.mockResolvedValueOnce(Response.json(receipt, { headers }));
      await expectCode(decideHolderMapping(assign), "uncertain");
      expect(requestPaths()).toEqual([readRpc, decisionRpc]);
    },
  );

  it.each([
    { mapping: null, revision: nextRevision },
    { mapping: binding, revision },
    { mapping: binding, revision: "9007199254740995" },
    {
      mapping: { ...binding, recipient_verified: false },
      revision: nextRevision,
    },
    {
      mapping: { ...binding, stakeholder_id: uuid(12) },
      revision: nextRevision,
    },
    { mapping: { ...binding, mapping_id: uuid(12) }, revision: nextRevision },
  ])("requires a matching confirmation read", async (after) => {
    queue({ mapping: null, revision }, receipt, [assignedAudit], after);
    await expectCode(decideHolderMapping(assign), "uncertain");
    expect(requestPaths()).toEqual([readRpc, decisionRpc, auditPath, readRpc]);
  });

  it("returns uncertain if the session changes after the write", async () => {
    queue({ mapping: null, revision }, receipt);
    authorized.mockResolvedValueOnce(session);
    authorized.mockResolvedValueOnce({ status: "unauthenticated" });
    await expectCode(decideHolderMapping(assign), "uncertain");
    expect(requestPaths()).toEqual([readRpc, decisionRpc]);
  });
});

describe("holder mapping transport bounds", () => {
  it.each([
    Response.redirect("https://other.example"),
    new Response(null, { status: 204 }),
    rawJson("null", "5"),
    rawJson("null", "4097"),
    scalar(null, "0-0/2", 206),
    scalar(null, "1-1/*"),
    scalar(null, "0-0/*, 0-0/*"),
    Response.json("x".repeat(4097)),
    rawJson('{"revision":"1","mapping":null,"mapping":null}'),
  ])("rejects malformed JSON and invalid framing", async (reply) => {
    fetchRpc.mockResolvedValueOnce(reply);
    await expectCode(readHolderMapping(selection), "unavailable");
    expect(requestPaths()).toEqual([readRpc]);
  });

  it("cancels before dispatch and during a read", async () => {
    const stop = new AbortController();
    stop.abort("private synthetic cancellation");
    const stopped = readHolderMapping(selection, stop.signal);
    await expect(stopped).rejects.toMatchObject({
      code: "cancelled",
      message: "The holder mapping request was cancelled.",
    });
    expect(fetchRpc).not.toHaveBeenCalled();

    const pending = new AbortController();
    const cancel = vi.fn();
    const stream = new ReadableStream({ cancel });
    const headers = { "Content-Type": "application/json" };
    fetchRpc.mockResolvedValueOnce(new Response(stream, { headers }));
    const result = readHolderMapping(selection, pending.signal);
    await vi.waitFor(() => expect(fetchRpc).toHaveBeenCalledTimes(1));
    pending.abort();
    await expect(result).rejects.toMatchObject({ code: "cancelled" });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("times out a stalled decision without retrying", async () => {
    vi.useFakeTimers();
    queue({ mapping: null, revision });
    fetchRpc.mockImplementationOnce(() => new Promise(() => {}));
    const outcome = expectCode(decideHolderMapping(assign), "uncertain");
    await vi.advanceTimersByTimeAsync(10_001);
    await outcome;
    expect(requestPaths()).toEqual([readRpc, decisionRpc]);
  });
});
