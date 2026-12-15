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
const session: Session = {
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

function queue(...payloads: unknown[]) {
  for (const payload of payloads)
    fetchRpc.mockResolvedValueOnce(Response.json(payload));
}

function requestPaths() {
  return fetchRpc.mock.calls.map(([url]) => new URL(String(url)).pathname);
}

beforeEach(() => {
  vi.resetAllMocks();
  session.expiry = Date.now() + 60_000;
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
    queue(self, null);
    await expect(readHolderMapping(selection)).resolves.toEqual({
      kind: "holder",
      mapping: self,
    });
    await expect(readHolderMapping(selection)).resolves.toEqual({
      kind: "holder",
      mapping: null,
    });
    expect(fetchRpc.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({
        p_company_id: selection.company_id,
        p_actor_id: selection.actor_id,
        p_actor_membership_id: selection.actor_membership_id,
        p_actor_membership_updated_at: selection.actor_membership_updated_at,
        p_recipient_id: selection.actor_id,
      }),
    );
  });

  it("keeps the admin envelope for self and exact recipient lookups", async () => {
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

  it("denies other tenants, other actors, anonymous and expired sessions", async () => {
    await expect(
      readHolderMapping({ ...selection, company_id: uuid(12) }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      readHolderMapping({ ...selection, actor_id: uuid(12) }),
    ).rejects.toMatchObject({ code: "forbidden" });
    authorized.mockResolvedValueOnce({ status: "unauthenticated" });
    await expect(readHolderMapping(selection)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    authorized.mockResolvedValueOnce({
      ...session,
      verified: {
        ...session.verified,
        user: { ...session.verified.user, is_anonymous: true },
      },
    });
    await expect(readHolderMapping(selection)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    authorized.mockResolvedValueOnce({ ...session, expiry: Date.now() });
    await expect(readHolderMapping(selection)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(fetchRpc).not.toHaveBeenCalled();
  });

  it("denies a session rotated while a lookup was in flight", async () => {
    queue(self);
    authorized
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce({ ...session, bearer: "Bearer rotated-caller" });
    await expect(readHolderMapping(selection)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });

  it("redacts T81 denials for another recipient and for a replaced grant", async () => {
    for (const input of [
      { ...selection, recipient_id: binding.recipient_id },
      { ...selection, actor_membership_id: uuid(12) },
    ]) {
      fetchRpc.mockResolvedValueOnce(
        Response.json(
          { code: "42501", message: "private synthetic diagnostic" },
          { status: 403 },
        ),
      );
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
    await expect(readHolderMapping(selection)).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("requires the admin envelope for another recipient", async () => {
    queue(binding);
    await expect(
      readHolderMapping({ ...selection, recipient_id: binding.recipient_id }),
    ).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("holder mapping decisions", () => {
  it("sends one exact assignment POST and confirms it with a fresh read", async () => {
    queue(
      { mapping: null, revision },
      receipt,
      { mapping: binding, revision: nextRevision },
    );
    await expect(decideHolderMapping(assign)).resolves.toEqual(receipt);
    expect(requestPaths()).toEqual([readRpc, decisionRpc, readRpc]);
    expect(authorized).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchRpc.mock.calls) {
      expect(new URL(String(url)).origin).toBe("https://synthetic.example");
      expect(new URL(String(url)).search).toBe("");
      expect(init).toMatchObject({
        method: "POST",
        redirect: "error",
        cache: "no-store",
        headers: { Authorization: session.bearer },
      });
    }
    expect(fetchRpc.mock.calls[1]?.[1]?.body).toBe(
      JSON.stringify({
        p_company_id: selection.company_id,
        p_actor_id: selection.actor_id,
        p_actor_membership_id: selection.actor_membership_id,
        p_actor_membership_updated_at: selection.actor_membership_updated_at,
        p_recipient_id: binding.recipient_id,
        p_recipient_membership_id: binding.recipient_membership_id,
        p_recipient_membership_updated_at:
          binding.recipient_membership_updated_at,
        p_stakeholder_id: binding.stakeholder_id,
        p_expected_revision: revision,
        p_action: "assign",
        p_mapping_id: null,
        p_approved: true,
      }),
    );
    expect(fetchRpc.mock.calls[0]?.[1]?.body).toBe(
      fetchRpc.mock.calls[2]?.[1]?.body,
    );
  });

  it("revokes the exact reservation even if the recipient is unverified", async () => {
    queue(
      { mapping: { ...binding, recipient_verified: false }, revision },
      revoked,
      { mapping: null, revision: nextRevision },
    );
    await expect(decideHolderMapping(revoke)).resolves.toEqual(revoked);
    expect(requestPaths()).toEqual([readRpc, decisionRpc, readRpc]);
    expect(JSON.parse(String(fetchRpc.mock.calls[1]?.[1]?.body))).toMatchObject({
      p_action: "revoke",
      p_mapping_id: binding.mapping_id,
      p_recipient_membership_id: binding.recipient_membership_id,
      p_recipient_membership_updated_at: binding.recipient_membership_updated_at,
      p_stakeholder_id: binding.stakeholder_id,
    });
  });

  it.each([
    { approved: false },
    { approved: undefined },
    { expected_revision: "9223372036854775807" },
    { expected_revision: 0 },
    { mapping_id: binding.mapping_id },
    { recipient_membership_updated_at: "2026-12-01T08:31:00.0000010+00:00" },
  ])("requires explicit confirmation of valid exact inputs", async (patch) => {
    await expect(
      decideHolderMapping({ ...assign, ...patch }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(fetchRpc).not.toHaveBeenCalled();
  });

  it("requires an admin result even for a decision concerning oneself", async () => {
    queue(self);
    await expect(
      decideHolderMapping({
        ...assign,
        recipient_id: selection.actor_id,
        recipient_membership_id: selection.actor_membership_id,
        recipient_membership_updated_at: selection.actor_membership_updated_at,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(requestPaths()).toEqual([readRpc]);
  });

  it.each([
    { mapping: binding, revision: nextRevision },
    { mapping: { ...binding, mapping_id: uuid(12) }, revision },
    { mapping: { ...binding, stakeholder_id: uuid(12) }, revision },
    { mapping: { ...binding, recipient_membership_id: uuid(12) }, revision },
    { mapping: null, revision },
  ])("stops on changed grants, mappings or revisions before posting", async (before) => {
    queue(before);
    await expect(decideHolderMapping(revoke)).rejects.toMatchObject({
      code: "changed",
    });
    expect(requestPaths()).toEqual([readRpc]);
  });

  it.each([
    { company_id: uuid(12) },
    { decision_id: uuid(12) },
    { audit_id: null },
    { revision },
    { action: "revoke" },
    { decided_at: "2026-13-01T00:00:00+00:00" },
  ])("returns uncertain for invalid or mismatched receipts", async (patch) => {
    queue({ mapping: null, revision }, { ...receipt, ...patch });
    await expect(decideHolderMapping(assign)).rejects.toMatchObject({
      code: "uncertain",
    });
    expect(requestPaths()).toEqual([readRpc, decisionRpc]);
  });

  it("rejects a rollback receipt without resubmitting", async () => {
    queue({ mapping: null, revision });
    fetchRpc.mockResolvedValueOnce(
      Response.json(receipt, {
        headers: { "Preference-Applied": "handling=strict, tx=rollback" },
      }),
    );
    await expect(decideHolderMapping(assign)).rejects.toMatchObject({
      code: "uncertain",
    });
    expect(requestPaths()).toEqual([readRpc, decisionRpc]);
  });

  it.each([
    { mapping: null, revision: nextRevision },
    { mapping: binding, revision },
    { mapping: binding, revision: "9007199254740995" },
    { mapping: { ...binding, recipient_verified: false }, revision: nextRevision },
    { mapping: { ...binding, stakeholder_id: uuid(12) }, revision: nextRevision },
    { mapping: { ...binding, mapping_id: uuid(12) }, revision: nextRevision },
  ])("returns uncertain on an inconclusive separate read", async (after) => {
    queue({ mapping: null, revision }, receipt, after);
    await expect(decideHolderMapping(assign)).rejects.toMatchObject({
      code: "uncertain",
    });
    expect(requestPaths()).toEqual([readRpc, decisionRpc, readRpc]);
  });

  it("returns uncertain if the session changes after the write", async () => {
    queue({ mapping: null, revision }, receipt);
    authorized
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce({ status: "unauthenticated" });
    await expect(decideHolderMapping(assign)).rejects.toMatchObject({
      code: "uncertain",
    });
    expect(requestPaths()).toEqual([readRpc, decisionRpc]);
  });
});

describe("holder mapping transport bounds", () => {
  it.each([
    () => Response.redirect("https://other.example"),
    () => new Response(null, { status: 204 }),
    () =>
      new Response("null", {
        headers: { "Content-Type": "application/json", "Content-Length": "5" },
      }),
    () =>
      new Response("null", {
        headers: { "Content-Type": "application/json", "Content-Length": "4097" },
      }),
    () => Response.json("x".repeat(4097)),
    () =>
      new Response('{"revision":"1","mapping":null,"mapping":null}', {
        headers: { "Content-Type": "application/json" },
      }),
  ])("rejects unexpected response framing and malformed JSON", async (make) => {
    fetchRpc.mockResolvedValueOnce(make());
    await expect(readHolderMapping(selection)).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(requestPaths()).toEqual([readRpc]);
  });

  it("cancels before dispatch and while reading a response stream", async () => {
    const stop = new AbortController();
    stop.abort("private synthetic cancellation");
    await expect(readHolderMapping(selection, stop.signal)).rejects.toMatchObject(
      { code: "cancelled", message: "The holder mapping request was cancelled." },
    );
    expect(fetchRpc).not.toHaveBeenCalled();

    const pending = new AbortController();
    const cancel = vi.fn();
    fetchRpc.mockResolvedValueOnce(
      new Response(new ReadableStream({ cancel }), {
        headers: { "Content-Type": "application/json" },
      }),
    );
    const result = readHolderMapping(selection, pending.signal);
    await vi.waitFor(() => expect(fetchRpc).toHaveBeenCalledTimes(1));
    pending.abort();
    await expect(result).rejects.toMatchObject({ code: "cancelled" });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("bounds stalled requests and never resubmits a timed-out decision", async () => {
    vi.useFakeTimers();
    queue({ mapping: null, revision });
    fetchRpc.mockImplementationOnce(() => new Promise(() => {}));
    const outcome = expect(decideHolderMapping(assign)).rejects.toMatchObject({
      code: "uncertain",
    });
    await vi.advanceTimersByTimeAsync(10_001);
    await outcome;
    expect(requestPaths()).toEqual([readRpc, decisionRpc]);
  });
});
