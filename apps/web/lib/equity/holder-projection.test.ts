import { once } from "node:events";
import { createServer, type Server, type Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEquityWorkerSession } from "../auth/session";
import { readHolderProjection } from "./holder-projection";

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getEquityWorkerSession: vi.fn() }));

const uuid = (last: number) =>
  "10000000-0000-4000-8000-" + String(last).padStart(12, "0");
const input = {
  company_id: uuid(1),
  actor_id: uuid(2),
  membership_id: uuid(3),
  membership_updated_at: "2026-12-01T12:30:00.123456+00:00",
  as_of: "2026-12-01",
};
const binding = {
  company_id: input.company_id,
  mapping_id: uuid(4),
  recipient_id: input.actor_id,
  recipient_membership_id: input.membership_id,
  recipient_membership_updated_at: input.membership_updated_at,
  stakeholder_id: uuid(5),
  recipient_verified: true,
};
const position = {
  securityId: "synthetic-security",
  stockClassId: "synthetic-class",
  shares: "9007199254740993",
};
const award = {
  ...position,
  kind: "option",
  vestedQuantity: "1/3",
  unvestedQuantity: "27021597764222978/3",
  stoppedQuantity: "0",
  exercisableQuantity: "0",
  releasableQuantity: "0",
  expiresOn: "2030-12-01",
};
const positions = {
  asOf: input.as_of,
  stock: [
    { ...position, vesting: null },
    { ...position, securityId: "unresolved", vesting: { kind: "unresolved" } },
    {
      ...position,
      securityId: "resolved",
      vesting: {
        kind: "resolved",
        vestedQuantity: "1/3",
        unvestedQuantity: "27021597764222978/3",
      },
    },
  ],
  awards: [
    award,
    {
      ...award,
      securityId: "rsu",
      kind: "rsu",
      stockClassId: null,
      expiresOn: null,
    },
  ],
  pendingDeliveries: [
    { ...position, stockClassId: null, settlesOn: "2026-12-31" },
  ],
  warrants: [{ ...position, stockClassId: null, shares: null }],
  convertibles: [
    {
      securityId: "synthetic-convertible",
      principal: { amount: "1234567890123456789/100", currency: "USD" },
    },
  ],
};
const reply = {
  ...positions,
  mappingId: binding.mapping_id,
  stakeholderId: binding.stakeholder_id,
  stakeholderOcfId: "fixture-holder",
};
const workerOrigin = "VAULT_WORKER_ORIGIN";
const bearer = "Bearer synthetic-holder-token";
const verifySession = vi.mocked(getEquityWorkerSession);
const lookup = vi.fn<typeof fetch>();
type Authorized = Extract<
  Awaited<ReturnType<typeof getEquityWorkerSession>>,
  { status: "authorized" }
>;
let session: Authorized;
let listener: Server | undefined;
const sockets = new Set<Socket>();
let requests: { header: string; body: string; lookups: number }[];

async function serve(raw: string | Buffer | null) {
  listener = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.once("close", () => sockets.delete(socket));
    let request = "";
    socket.on("data", (chunk: Buffer) => {
      request += chunk.toString("utf8");
      const boundary = request.indexOf("\r\n\r\n");
      if (boundary === -1) return;
      const header = request.slice(0, boundary);
      const body = request.slice(boundary + 4);
      const size = Number(/content-length: (\d+)/iu.exec(header)?.[1]);
      if (body.length !== size) return;
      requests.push({ header, body, lookups: lookup.mock.calls.length });
      if (raw !== null) socket.end(raw);
    });
  }).listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Test listener");
  vi.stubEnv(workerOrigin, "http://127.0.0.1:" + address.port);
}

function frame(body: string, headers = "", status = 200) {
  return (
    `HTTP/1.1 ${status} Fixture\r\n` +
    "Content-Type: application/json\r\nCache-Control: no-store\r\n" +
    `Content-Length: ${Buffer.byteLength(body)}\r\n${headers}\r\n${body}`
  );
}

async function expectCode(result: Promise<unknown>, code: string) {
  await expect(result).rejects.toMatchObject({ code });
}

beforeEach(() => {
  vi.resetAllMocks();
  requests = [];
  vi.stubEnv(workerOrigin, "http://127.0.0.1:4210");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.example");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-public-key");
  vi.stubGlobal("fetch", lookup);
  session = {
    status: "authorized",
    companyId: input.company_id,
    bearer,
    expiry: Date.now() + 60_000,
    verified: {
      user: {
        id: input.actor_id,
        is_anonymous: false,
      } as Authorized["verified"]["user"],
      client: {} as Authorized["verified"]["client"],
    },
  };
  verifySession.mockResolvedValue(session);
  lookup.mockImplementation(async () => Response.json(binding));
});

afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  if (listener) {
    await new Promise<void>((resolve) => listener?.close(() => resolve()));
    listener = undefined;
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("holder web projection", () => {
  it.each(["holder", "admin"])("binds an exact %s self-read", async (role) => {
    if (role === "admin") {
      lookup
        .mockResolvedValueOnce(
          Response.json({ mapping: binding, revision: "7" }),
        )
        .mockResolvedValueOnce(
          Response.json({ mapping: binding, revision: "8" }),
        );
    }
    const expected = {
      ...positions,
      warrants: [{ ...positions.warrants[0], securityId: "合".repeat(1500) }],
    };
    await serve(frame(JSON.stringify({ ...reply, ...expected })));
    await expect(readHolderProjection(input)).resolves.toEqual(expected);
    expect(verifySession).toHaveBeenCalledTimes(2);
    expect(requests).toHaveLength(1);
    expect(requests[0].lookups).toBe(1);
    expect(requests[0].header.split("\r\n")[0]).toBe("POST /holder HTTP/1.1");
    expect(
      requests[0].header.includes("\r\nAuthorization: " + bearer + "\r\n"),
    ).toBe(true);
    expect(requests[0].header).toContain("Accept-Encoding: identity");
    expect(requests[0].header).toContain("Cache-Control: no-store");
    expect(requests[0].header.toLowerCase()).not.toContain("cookie");
    expect(JSON.parse(requests[0].body)).toEqual(input);
    expect(lookup).toHaveBeenCalledTimes(2);
    for (const [url, init] of lookup.mock.calls) {
      expect(String(url)).toBe(
        "https://synthetic.example/rest/v1/rpc/read_holder_mapping",
      );
      expect(init).toMatchObject({
        method: "POST",
        cache: "no-store",
        redirect: "error",
      });
      expect(new Headers(init?.headers).get("Authorization") === bearer).toBe(
        true,
      );
      expect(JSON.parse(String(init?.body))).toEqual({
        p_company_id: input.company_id,
        p_actor_id: input.actor_id,
        p_actor_membership_id: input.membership_id,
        p_actor_membership_updated_at: input.membership_updated_at,
        p_recipient_id: input.actor_id,
      });
    }
  });

  it.each([
    { recipient_id: uuid(8) },
    { stakeholder_id: uuid(8) },
    { stakeholderOcfId: "foreign" },
    { mapping_id: uuid(8) },
    { as_of: "2026-02-29" },
    { membership_updated_at: "2026-12-01T12:30:00.1234560+00:00" },
  ])("rejects overrides and invalid dates", async (extra) => {
    await expectCode(
      readHolderProjection({ ...input, ...extra }),
      "invalid_request",
    );
    expect(verifySession).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { ...binding, recipient_id: uuid(8) },
    { ...binding, recipient_verified: false },
    { ...binding, recipient_membership_id: uuid(8) },
    {
      ...binding,
      recipient_membership_updated_at: "2026-12-01T12:30:00.123457+00:00",
    },
  ])("requires a current verified self-mapping", async (value) => {
    lookup.mockResolvedValueOnce(Response.json(value));
    await serve(frame(JSON.stringify(reply)));
    await expectCode(readHolderProjection(input), "forbidden");
    expect(requests).toEqual([]);
  });

  it.each([
    null,
    { ...binding, mapping_id: uuid(8) },
    { ...binding, stakeholder_id: uuid(8) },
    { ...binding, recipient_membership_id: uuid(8) },
  ])("withholds positions after an authority change", async (value) => {
    lookup
      .mockResolvedValueOnce(Response.json(binding))
      .mockResolvedValueOnce(Response.json(value));
    await serve(frame(JSON.stringify(reply)));
    await expectCode(readHolderProjection(input), "forbidden");
    expect(requests).toHaveLength(1);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it.each([0, 1])("withholds positions on grant denial", async (allowed) => {
    if (allowed) lookup.mockResolvedValueOnce(Response.json(binding));
    lookup.mockResolvedValueOnce(
      Response.json({ secret: "synthetic-diagnostic" }, { status: 403 }),
    );
    await serve(frame(JSON.stringify(reply)));
    await expect(readHolderProjection(input)).rejects.toMatchObject({
      code: "forbidden",
      message: "Holder positions access was denied.",
    });
    expect(requests).toHaveLength(allowed);
  });

  it("denies foreign workspaces and anonymous users", async () => {
    verifySession.mockResolvedValueOnce({ ...session, companyId: uuid(8) });
    await expectCode(readHolderProjection(input), "forbidden");
    verifySession.mockResolvedValueOnce({
      ...session,
      verified: {
        ...session.verified,
        user: { ...session.verified.user, is_anonymous: true },
      },
    });
    await expectCode(readHolderProjection(input), "unauthenticated");
    expect(lookup).not.toHaveBeenCalled();
  });

  it("rejects session rotation after a valid worker read", async () => {
    verifySession
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce({
        ...session,
        bearer: "Bearer synthetic-replacement",
      });
    await serve(frame(JSON.stringify(reply)));
    await expectCode(readHolderProjection(input), "unauthenticated");
    expect(lookup).toHaveBeenCalledOnce();
    expect(requests).toHaveLength(1);
  });

  it.each([
    { mappingId: uuid(8) },
    { stakeholderId: uuid(8), stakeholderOcfId: "other-fixture-holder" },
    { asOf: "2026-12-02" },
    { stakeholderOcfId: "" },
    { awards: undefined },
    { ledger: [] },
    {
      stock: [
        { ...position, vesting: { kind: "unresolved", reason: "private" } },
      ],
    },
    { awards: [{ ...award, shares: 100 }] },
    { awards: [{ ...award, expiresOn: "2026-02-29" }] },
    {
      convertibles: [
        {
          securityId: "fixture",
          principal: { amount: "1/0", currency: "USD" },
        },
      ],
    },
  ])("rejects mismatched bindings and malformed positions", async (extra) => {
    await serve(frame(JSON.stringify({ ...reply, ...extra })));
    await expectCode(readHolderProjection(input), "unavailable");
    expect(lookup).toHaveBeenCalledOnce();
  });

  it.each([
    frame("null", "Location: https://other.example\r\n", 302),
    frame(JSON.stringify(reply), "Content-Encoding: gzip\r\n"),
    frame(JSON.stringify(reply), "Transfer-Encoding: chunked\r\n"),
    frame(JSON.stringify(reply), "Content-Length: 1\r\n"),
    frame(JSON.stringify(reply)).slice(0, -1),
    frame(JSON.stringify(reply)) + frame(JSON.stringify(reply)),
    frame('{"asOf":"2026-12-01",' + JSON.stringify(reply).slice(1)),
    frame("x".repeat(1024 * 1024 + 1)),
  ])("withholds ambiguous responses without retrying", async (response) => {
    await serve(response);
    await expect(readHolderProjection(input)).rejects.toMatchObject({
      code: "unavailable",
      message: "Holder positions are unavailable.",
    });
    expect(requests).toHaveLength(1);
    expect(lookup).toHaveBeenCalledOnce();
  });

  it.each([
    "",
    "http://localhost:4210",
    "http://127.1:4210",
    "http://user@127.0.0.1:4210",
    "https://example.invalid:",
    "https://example.invalid/holder",
  ])("rejects invalid private origins", async (origin) => {
    vi.stubEnv(workerOrigin, origin);
    await expectCode(readHolderProjection(input), "unavailable");
    expect(verifySession).not.toHaveBeenCalled();
  });

  it("cancels the worker socket and skips the final lookup", async () => {
    await serve(null);
    const cancellation = new AbortController();
    const outcome = expect(
      readHolderProjection(input, cancellation.signal),
    ).rejects.toMatchObject({
      code: "cancelled",
      message: "The holder positions request was cancelled.",
    });
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    cancellation.abort("private synthetic diagnostic");
    await outcome;
    await vi.waitFor(() => expect(sockets.size).toBe(0));
    expect(lookup).toHaveBeenCalledOnce();
  });

  it("times out when session verification stalls", async () => {
    vi.useFakeTimers();
    verifySession.mockImplementationOnce(() => new Promise(() => {}));
    const outcome = expectCode(readHolderProjection(input), "timeout");
    await vi.advanceTimersByTimeAsync(30_001);
    await outcome;
    expect(lookup).not.toHaveBeenCalled();
  });
});
