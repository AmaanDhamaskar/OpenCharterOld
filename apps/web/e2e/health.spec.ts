import { expect, test } from "@playwright/test";

test("renders the OpenCharter home page", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "OpenCharter" }),
  ).toBeVisible();
});

test("both processes report liveness", async ({ request }) => {
  const web = await request.get("/api/health");
  const worker = await request.get("http://127.0.0.1:3401/health");

  for (const response of [web, worker]) {
    expect(response.ok()).toBe(true);
    expect(await response.json()).toEqual({ status: "ok" });
  }
});
