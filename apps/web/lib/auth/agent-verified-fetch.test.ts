import { createAgentSupabaseFetch } from "@opencharter/core/server/agent-verified-fetch";
import { createServerClient } from "@supabase/ssr";
import { expect, it, vi } from "vitest";

vi.mock(
  "../../../../packages/core/src/verified-supabase-request.ts",
  () =>
    import("../../../../packages/core/src/verified-supabase-request.fixture.ts"),
);

vi.mock("../../../../packages/core/src/agent-network-diagnostics.ts", () => {
  return import("../../../../packages/core/src/agent-startup.fixture.ts");
});

it("accepts Supabase server session Auth and Data API calls", async () => {
  const origin = "http://127.0.0.1:54321";
  const signal = new AbortController().signal;
  const token = "fixture.token.signature";
  const authorization = "Bearer " + token;
  const id = "11111111-0000-4000-8000-000000000000";
  const replies = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ id, is_anonymous: false }))
    .mockResolvedValueOnce(Response.json(id))
    .mockResolvedValueOnce(Response.json([{ id }]));
  vi.stubGlobal("fetch", replies);

  try {
    const verifiedFetch = createAgentSupabaseFetch(origin);
    const client = createServerClient(origin, "fixture-key", {
      cookies: { getAll: () => [], setAll: () => {} },
      db: { retry: false },
      global: {
        fetch: (input, init) =>
          verifiedFetch(input, {
            ...init,
            cache: "no-store",
            redirect: "error",
            signal,
          }),
      },
    });

    const user = await client.auth.getUser(token);
    expect(user.data.user?.id).toBe(id);
    const company = await client
      .rpc("get_default_company_id")
      .setHeader("Authorization", authorization);
    expect(company.data).toBe(id);
    const membership = await client
      .from("memberships")
      .select("id")
      .setHeader("Authorization", authorization);
    expect(membership.data).toEqual([{ id }]);

    const calls = replies.mock.calls.map(([url, init]) => ({
      path: url.pathname,
      method: init.method,
      body: init.body,
      authorized: init.headers.get("authorization") === authorization,
      deadlineBound:
        init.signal instanceof AbortSignal && init.signal !== signal,
    }));
    expect(calls).toEqual([
      {
        path: "/auth/v1/user",
        method: "GET",
        body: undefined,
        authorized: true,
        deadlineBound: true,
      },
      {
        path: "/rest/v1/rpc/get_default_company_id",
        method: "POST",
        body: "{}",
        authorized: true,
        deadlineBound: true,
      },
      {
        path: "/rest/v1/memberships",
        method: "GET",
        body: undefined,
        authorized: true,
        deadlineBound: true,
      },
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});
