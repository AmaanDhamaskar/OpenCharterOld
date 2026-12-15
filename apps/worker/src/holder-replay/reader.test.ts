import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseHolderReplayReader } from "./reader.ts";

const id = (value: number) =>
  "10000000-0000-4000-8000-" + String(value).padStart(12, "0");
const selection = {
  company_id: id(1),
  actor_id: id(2),
  membership_id: id(3),
  membership_updated_at: "2026-12-01T12:30:00.123456+00:00",
};
const binding = {
  company_id: selection.company_id,
  mapping_id: id(4),
  recipient_id: selection.actor_id,
  recipient_membership_id: selection.membership_id,
  recipient_membership_updated_at: selection.membership_updated_at,
  stakeholder_id: id(5),
  recipient_verified: true,
};
const holder = {
  object_type: "STAKEHOLDER",
  id: "fictional-holder",
  name: { legal_name: "Paper Lantern Cooperative" },
  stakeholder_type: "INSTITUTION",
  current_relationships: ["INVESTOR"],
};
const authUser = {
  id: selection.actor_id,
  is_anonymous: false,
  email_confirmed_at: "2026-12-01T10:00:00Z",
};
const auth = "/auth/v1/user";
const mapping = "/rest/v1/rpc/read_holder_mapping";
const page = "/rest/v1/rpc/read_holder_replay_page";
const confirm = "/rest/v1/rpc/confirm_holder_replay";

function jwt(claims: object) {
  const header = Buffer.from('{"alg":"HS256"}').toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = Buffer.alloc(32, 23).toString("base64url");
  return [header, payload, signature].join(".");
}

function bearer(extra: object = {}) {
  return jwt({
    exp: 4_102_444_800,
    role: "authenticated",
    sub: selection.actor_id,
    ...extra,
  });
}

const publicKey = jwt({ role: "anon" });
const service = jwt({ role: "service_role" });
const config = {
  NEXT_PUBLIC_SUPABASE_URL: "https://synthetic.example",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
  SUPABASE_SERVICE_ROLE_KEY: service,
};

const lastRow = { ledger_revision: "2", position: 1, payload: holder };
const firstRows = Array.from({ length: 250 }, (_, index) => ({
  ledger_revision: "1",
  position: index + 1,
  payload: { ...holder, id: "fictional-stakeholder-" + index },
}));
const pageData = {
  company_id: selection.company_id,
  recipient_id: selection.actor_id,
  membership_id: selection.membership_id,
  membership_updated_at: selection.membership_updated_at,
  mapping_id: binding.mapping_id,
  stakeholder_id: binding.stakeholder_id,
  stakeholder_ocf_id: holder.id,
  ledger_revision: "2",
  row_count: 251,
  offset: 0,
  objects: firstRows,
};
const finalPage = { ...pageData, offset: 250, objects: [lastRow] };
const singlePage = {
  ...pageData,
  ledger_revision: "1",
  row_count: 1,
  objects: [{ ...lastRow, ledger_revision: "1" }],
};

const fetchMock = vi.fn<typeof fetch>();

function scalar(value: unknown, headers: HeadersInit = {}) {
  const result = new Headers(headers);
  if (!result.has("Content-Range")) result.set("Content-Range", "0-0/*");
  return Response.json(value, { headers: result });
}

function reply(...responses: Response[]) {
  responses.forEach((response) => fetchMock.mockResolvedValueOnce(response));
}

function start() {
  reply(Response.json(authUser), scalar(binding), scalar(singlePage));
}

function requestPaths() {
  return fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname);
}

function requestBody(index: number): unknown {
  return JSON.parse(String(fetchMock.mock.calls[index]?.[1]?.body));
}

type Projection = { positions: number };

function run(
  token = bearer(),
  project: () => Projection | Promise<Projection> = vi.fn(() => ({
    positions: 1,
  })),
  signal?: AbortSignal,
) {
  const read = createSupabaseHolderReplayReader(config);
  if (!read) throw new Error("Invalid fixture configuration");
  return read(selection, token, project, signal);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("trusted holder replay", () => {
  it.each(["holder", "admin"])(
    "binds the complete ledger and rechecks a %s using the original bearer",
    async (role) => {
      const claims = role === "holder" ? {} : { is_anonymous: false };
      const token = bearer(claims);
      const lookup =
        role === "holder" ? binding : { mapping: binding, revision: "3" };
      reply(
        Response.json(authUser),
        scalar(lookup),
        scalar(pageData),
        scalar(finalPage),
        Response.json(authUser),
        scalar(true, {
          "Content-Range": "0-0/1",
          "Preference-Applied": "tx=commit",
        }),
      );
      const read = createSupabaseHolderReplayReader(config);
      if (!read) throw new Error("Invalid fixture configuration");
      type Input = Parameters<Parameters<typeof read>[2]>[0];
      const project = vi.fn(({ objects, stakeholderOcfId }: Input) => {
        expect(requestPaths()).toEqual([auth, mapping, page, page]);
        expect(objects).toEqual([
          ...firstRows.map(({ payload }) => payload),
          holder,
        ]);
        expect(stakeholderOcfId).toBe(holder.id);
        return { positions: 1 };
      });
      await expect(read(selection, token, project)).resolves.toEqual({
        positions: 1,
      });
      expect(project).toHaveBeenCalledOnce();
      const expectedPaths = [auth, mapping, page, page, auth, confirm];
      expect(requestPaths()).toEqual(expectedPaths);
      expect(requestBody(1)).toEqual({
        p_company_id: selection.company_id,
        p_actor_id: selection.actor_id,
        p_actor_membership_id: selection.membership_id,
        p_actor_membership_updated_at: selection.membership_updated_at,
        p_recipient_id: selection.actor_id,
      });
      const bound = {
        p_company_id: selection.company_id,
        p_recipient_id: selection.actor_id,
        p_membership_id: selection.membership_id,
        p_membership_updated_at: selection.membership_updated_at,
        p_mapping_id: binding.mapping_id,
        p_stakeholder_id: binding.stakeholder_id,
        p_verified_claims: { sub: selection.actor_id, ...claims },
      };
      expect(requestBody(2)).toEqual({
        ...bound,
        p_offset: 0,
        p_ledger_revision: null,
        p_row_count: null,
      });
      expect(requestBody(3)).toEqual({
        ...bound,
        p_offset: 250,
        p_ledger_revision: "2",
        p_row_count: 251,
      });
      expect(requestBody(5)).toEqual({
        ...bound,
        p_ledger_revision: "2",
        p_row_count: 251,
      });
      fetchMock.mock.calls.forEach(([url, options], index) => {
        const headers = new Headers(options?.headers);
        const privileged = index === 2 || index === 3 || index === 5;
        const endpoint = new URL(String(url));
        expect(endpoint.origin).toBe(config.NEXT_PUBLIC_SUPABASE_URL);
        expect(headers.get("authorization")).toBe(
          "Bearer " + (privileged ? service : token),
        );
        expect(headers.get("apikey")).toBe(privileged ? service : publicKey);
        expect(options?.cache).toBe("no-store");
        expect(options?.redirect).toBe("error");
      });
    },
  );

  it.each([
    bearer({ role: "anon" }),
    bearer({ is_anonymous: true }),
    bearer({ is_anonymous: "false" }),
    bearer({ is_anonymous: null }),
    bearer({ exp: 1 }),
    bearer({ sub: undefined }),
    publicKey,
    service,
  ])("rejects an ineligible bearer before Auth", async (token) => {
    const result = run(token);
    await expect(result).rejects.toMatchObject({ code: "unauthenticated" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires seconds in the exact grant version", async () => {
    const read = createSupabaseHolderReplayReader(config);
    if (!read) throw new Error("Invalid fixture configuration");
    const input = {
      ...selection,
      membership_updated_at: "2026-12-01T12:30+00:00",
    };
    const project = vi.fn();
    await expect(read(input, bearer(), project)).rejects.toMatchObject({
      code: "invalid_request",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a bearer claiming a different subject", async () => {
    await expect(run(bearer({ sub: id(10) }))).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { ...authUser, id: id(11) },
    { ...authUser, is_anonymous: true },
    { ...authUser, is_anonymous: undefined },
    { ...authUser, email_confirmed_at: null },
  ])("stops at Auth for a mismatched or unverified user", async (user) => {
    reply(Response.json(user));
    await expect(run()).rejects.toBeInstanceOf(Error);
    expect(requestPaths()).toEqual([auth]);
  });

  it.each([
    null,
    { mapping: null, revision: "1" },
    { ...binding, recipient_verified: false },
    { ...binding, company_id: id(12) },
    { ...binding, recipient_id: id(12) },
    { ...binding, recipient_membership_id: id(12) },
    {
      ...binding,
      recipient_membership_updated_at: "2026-12-01T12:30:00.123457+00:00",
    },
    { mapping: { ...binding, recipient_id: id(12) }, revision: "3" },
  ])("rejects absent, foreign or stale mappings", async (data) => {
    reply(Response.json(authUser), scalar(data));
    await expect(run()).rejects.toMatchObject({ code: "forbidden" });
    expect(requestPaths()).toEqual([auth, mapping]);
  });

  it("stops when T81 denies the exact live grant", async () => {
    reply(
      Response.json(authUser),
      Response.json(
        { message: "fictional private diagnostics" },
        { status: 403 },
      ),
    );
    await expect(run()).rejects.toMatchObject({
      code: "forbidden",
      message: "Holder replay access was denied.",
    });
    expect(requestPaths()).toEqual([auth, mapping]);
  });
});

describe("holder ledger integrity", () => {
  it.each([
    { company_id: id(13) },
    { recipient_id: id(13) },
    { membership_id: id(13) },
    { membership_updated_at: "2026-12-01T12:30:00.123457+00:00" },
    { mapping_id: id(13) },
    { stakeholder_id: id(13) },
    { stakeholder_ocf_id: "fictional-stakeholder-0" },
    { offset: 249 },
    { ledger_revision: "3" },
    { row_count: 252 },
    { objects: [] },
    { objects: [{ ...lastRow, position: 2 }] },
    { objects: [{ ...lastRow, ledger_revision: "1", position: 251 }] },
    { objects: [{ ...lastRow, payload: { ...holder, name: {} } }] },
    { objects: [{ ...lastRow, payload: firstRows[0].payload }] },
  ])("rejects invalid pages before projection", async (change) => {
    reply(
      Response.json(authUser),
      scalar(binding),
      scalar(pageData),
      scalar({ ...finalPage, ...change }),
    );
    const project = vi.fn(() => ({ positions: 1 }));
    const result = run(bearer(), project);
    await expect(result).rejects.toMatchObject({ code: "unavailable" });
    expect(requestPaths()).toEqual([auth, mapping, page, page]);
    expect(project).not.toHaveBeenCalled();
  });

  it("rejects a complete ledger missing the bound stakeholder", async () => {
    reply(
      Response.json(authUser),
      scalar(binding),
      scalar({ ...singlePage, stakeholder_ocf_id: "fictional-missing" }),
    );
    const project = vi.fn(() => ({ positions: 1 }));
    const result = run(bearer(), project);
    await expect(result).rejects.toMatchObject({ code: "unavailable" });
    expect(project).not.toHaveBeenCalled();
  });

  it.each([
    ["Content-Range", "0-0/2"],
    ["Content-Length", "999"],
    ["Content-Length", "17000000"],
    ["Content-Encoding", "gzip"],
    ["Content-Type", "application/octet-stream"],
  ])("rejects invalid RPC framing from %s", async (header, value) => {
    const response = scalar(singlePage, { [header]: value });
    reply(Response.json(authUser), scalar(binding), response);
    await expect(run()).rejects.toMatchObject({ code: "unavailable" });
    expect(requestPaths()).toEqual([auth, mapping, page]);
  });

  it("rejects array-wrapped mappings and redirects", async () => {
    reply(
      Response.json(authUser),
      scalar([binding]),
      Response.redirect("https://foreign.example/"),
    );
    await expect(run()).rejects.toMatchObject({ code: "unavailable" });
    await expect(run()).rejects.toMatchObject({ code: "unavailable" });
    expect(requestPaths()).toEqual([auth, mapping, auth]);
  });
});

describe("holder replay delivery", () => {
  it("stops after projection when the bearer is revoked", async () => {
    start();
    reply(new Response(null, { status: 401 }));
    const project = vi.fn(() => ({ positions: 1 }));
    const result = run(bearer(), project);
    await expect(result).rejects.toMatchObject({ code: "unauthenticated" });
    expect(project).toHaveBeenCalledOnce();
    expect(requestPaths()).toEqual([auth, mapping, page, auth]);
  });

  it.each([
    () => scalar(false),
    () => scalar([true]),
    () => scalar(true, { "Preference-Applied": "tx=rollback" }),
    () => Response.json({ code: "P0002" }, { status: 404 }),
    () => Response.json({ code: "42501" }, { status: 403 }),
  ])("requires committed confirmation", async (response) => {
    start();
    reply(Response.json(authUser), response());
    await expect(run()).rejects.toBeInstanceOf(Error);
    expect(requestPaths()).toEqual([auth, mapping, page, auth, confirm]);
  });

  it("discards valid confirmation after cancellation", async () => {
    start();
    reply(Response.json(authUser));
    const cancellation = new AbortController();
    fetchMock.mockImplementationOnce(async () => {
      cancellation.abort(new Error("fictional sensitive reason"));
      return scalar(true);
    });
    const result = run(bearer(), undefined, cancellation.signal);
    await expect(result).rejects.toMatchObject({
      code: "cancelled",
      message: "The holder replay request was cancelled.",
    });
    expect(requestPaths()).toEqual([auth, mapping, page, auth, confirm]);
  });

  it("times out a stalled projection and skips confirmation", async () => {
    vi.useFakeTimers();
    start();
    let finish: (() => void) | undefined;
    const project = vi.fn(
      () =>
        new Promise<Projection>((resolve) => {
          finish = () => resolve({ positions: 1 });
        }),
    );
    const result = run(bearer(), project);
    const rejected = expect(result).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(10_000);
    await rejected;
    expect(project).toHaveBeenCalledOnce();
    finish?.();
    await Promise.resolve();
    expect(requestPaths()).toEqual([auth, mapping, page]);
  });

  it.each([
    { NEXT_PUBLIC_SUPABASE_URL: "http://synthetic.example" },
    { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:0" },
    { NEXT_PUBLIC_SUPABASE_URL: "https://synthetic.example/private" },
    { NEXT_PUBLIC_SUPABASE_URL: "https://key@synthetic.example" },
    { NEXT_PUBLIC_SUPABASE_ANON_KEY: service },
    { SUPABASE_SERVICE_ROLE_KEY: publicKey },
    { SUPABASE_SERVICE_ROLE_KEY: bearer() },
  ])("rejects unsafe origins and confused credentials", (change) => {
    const reader = createSupabaseHolderReplayReader({ ...config, ...change });
    expect(reader).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
