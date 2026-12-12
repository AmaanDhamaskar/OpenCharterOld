import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { proxy } from "./proxy";

vi.mock("./lib/auth/config", () => ({
  supabaseConfig: () => ({ url: "http://127.0.0.1", key: "fixture" }),
}));
vi.mock("./lib/auth/supabase", () => ({
  authCookieOptions: () => ({}),
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (
    _url: string,
    _key: string,
    { cookies }: { cookies: { setAll: import("@supabase/ssr").SetAllCookies } },
  ) => ({
    auth: {
      getClaims: () =>
        cookies.setAll(
          [
            {
              name: "session",
              value: "refreshed",
              options: { httpOnly: true },
            },
          ],
          { "Cache-Control": "private, no-store" },
        ),
    },
  }),
}));

it("forwards the same enforced policy to rendering when refreshing session cookies", async () => {
  const request = new NextRequest("http://127.0.0.1/sign-in", {
    headers: {
      cookie: "session=previous",
      "Content-Security-Policy": "default-src *",
    },
  });
  const response = await proxy(request);
  const policy = response.headers.get("Content-Security-Policy");

  expect(policy).toMatch(/^default-src 'self'; script-src 'nonce-/u);
  expect(
    response.headers.get("x-middleware-request-content-security-policy"),
  ).toBe(policy);
  expect(response.headers.get("x-middleware-request-cookie")).toBe(
    "session=refreshed",
  );
  expect(response.cookies.get("session")).toMatchObject({
    value: "refreshed",
    httpOnly: true,
  });
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
});
