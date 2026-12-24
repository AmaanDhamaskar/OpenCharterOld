import { expect, test } from "@playwright/test";

const hostile = '<img src=x onerror="alert(1)"> javascript:alert(1)';

test("returns keyboard focus after opening the exact source", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/assistant-source.html");
  const citation = page.getByRole("button", { name: /Document version/ });
  await citation.focus();
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog", { name: "Assistant source" });
  await expect(dialog.getByRole("heading", { name: hostile })).toBeVisible();
  await expect(dialog.getByText("Page 17", { exact: true })).toBeVisible();
  await expect(dialog.getByText("UTF-16 offsets 30–32")).toBeVisible();
  await expect(dialog.locator("mark")).toHaveText("🦉");
  await expect(dialog.locator("img, a")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(citation).toBeFocused();

  await page.keyboard.press("Space");
  const back = dialog.getByRole("button", { name: "Back to assistant" });
  await back.focus();
  await page.keyboard.press("Enter");
  await expect(citation).toBeFocused();
});

test("announces unavailable evidence without displaying source values", async ({
  page,
}) => {
  await page.goto("/assistant-source.html?unavailable");
  await page.getByRole("button", { name: /Document version/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("status")).toHaveText(
    "This source is unavailable.",
  );
  await expect(dialog.getByText(hostile)).toHaveCount(0);
  await expect(dialog.locator("mark")).toHaveCount(0);
});

test("drops an old read when the workspace or result context changes", async ({
  page,
}) => {
  await page.goto("/assistant-source.html?defer");
  const draft = page.getByRole("textbox", { name: "Panel draft" });
  await draft.fill("Preserve panel state");
  const citation = page.getByRole("button", { name: /Document version/ });
  await citation.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("status")).toHaveText("Loading source…");
  await page.evaluate(() =>
    window.dispatchEvent(new Event("change-source-context")),
  );
  await expect(dialog).toBeHidden();
  await expect(draft).toHaveValue("Preserve panel state");
  await expect(page.locator("body")).toHaveAttribute(
    "data-source-aborted",
    "true",
  );
  await citation.click();
  await expect(dialog.getByRole("status")).toHaveText(
    "This source is unavailable.",
  );
  await page.evaluate(() => window.dispatchEvent(new Event("release-source")));
  await expect(dialog.getByRole("status")).toHaveText(
    "This source is unavailable.",
  );
  await expect(page.getByText("Stale source")).toHaveCount(0);
});
