import { expect, test } from "@playwright/test";

test("redirects a signed-out visitor to sign-in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL("/sign-in");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("both processes report liveness", async ({ request }) => {
  const web = await request.get("/api/health");
  const worker = await request.get("http://127.0.0.1:3401/health");

  for (const response of [web, worker]) {
    expect(response.ok()).toBe(true);
    expect(await response.json()).toEqual({ status: "ok" });
  }
});

test("the smoke worker has no configured vault authorizer", async ({
  request,
}) => {
  const response = await request.post("http://127.0.0.1:3401/vault", {
    headers: { Authorization: "Bearer synthetic-smoke-probe" },
    data: {},
  });
  expect(response.status()).toBe(503);
});
