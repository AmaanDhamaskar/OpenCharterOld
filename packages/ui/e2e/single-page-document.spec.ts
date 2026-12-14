import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/?fixture=single-page-document");
});

test("keyboard citations focus the exact UTF-16 occurrence and can refocus it", async ({
  page,
}) => {
  const source = page.getByRole("region", { name: "Page 3", exact: true });
  const mark = source.locator("mark");
  const second = page.getByRole("button", { name: "Second notice" });
  await expect(source).toContainText("<em>Fictional</em>");
  await expect(source.locator("em")).toHaveCount(0);

  await second.press("Enter");
  await expect(mark).toBeFocused();
  await expect(mark).toBeInViewport();
  await expect(mark).toHaveText("Notice due");
  expect(await mark.evaluate((node) => node.previousSibling?.textContent)).toBe(
    "🚀 Notice due after review.\nSupplement says ",
  );

  const search = page.getByRole("searchbox", { name: "Search this page" });
  await search.fill("notice due");
  await expect(page.getByText("Match found on this page.")).toBeVisible();
  await expect(search).toBeFocused();
  await second.press("Enter");
  await expect(mark).toBeFocused();

  await page.getByRole("button", { name: "First notice" }).press("Enter");
  await expect(mark).toBeFocused();
  expect(await mark.evaluate((node) => node.previousSibling?.textContent)).toBe(
    "🚀 ",
  );
  await expect(page.getByLabel("Page read requests")).toHaveText("0");
  await expect(page).toHaveURL(/\?fixture=single-page-document$/);
});

test("invalid, stale and failed selections leave no highlighted passage", async ({
  page,
}) => {
  const source = page.getByRole("region", { name: "Page 3", exact: true });
  const mark = source.locator("mark");
  const invalid = page.getByRole("combobox", {
    name: "Invalid citation fixture",
  });
  const second = page.getByRole("button", { name: "Second notice" });
  await page
    .getByRole("searchbox", { name: "Search this page" })
    .fill("Notice due");

  for (const label of [
    "Wrong page",
    "Negative start",
    "Fractional start",
    "End beyond text",
    "Reversed offsets",
    "Empty span",
    "Wrong quote",
    "Split surrogate",
  ]) {
    await second.press("Enter");
    await expect(mark).toBeFocused();
    await invalid.focus();
    await invalid.selectOption({ label });
    await expect(mark).toHaveCount(0);
    await expect(invalid).toBeFocused();
  }

  await second.press("Enter");
  await page.getByRole("button", { name: "Replace page text" }).press("Enter");
  await expect(source).toHaveText("Notice due elsewhere.");
  await expect(mark).toHaveCount(0);

  await page.getByRole("button", { name: "Complete page read" }).press("Enter");
  await expect(mark).toBeFocused();
  await page.getByRole("button", { name: "Reject page read" }).press("Enter");
  await expect(source).toHaveText("Page text is unavailable.");
  await expect(mark).toHaveCount(0);
  await expect(page.getByText("Match found on this page.")).toHaveCount(0);
  await expect(page.getByLabel("Page read requests")).toHaveText("0");
});

test("a selection can highlight the exact passage without moving focus", async ({
  page,
}) => {
  const trigger = page.getByRole("button", {
    name: "Highlight in place",
  });
  const mark = page
    .getByRole("region", { name: "Page 3", exact: true })
    .locator("mark");
  await trigger.press("Enter");
  await expect(mark).toHaveText("Notice due");
  expect(await mark.evaluate((node) => node.previousSibling?.textContent)).toBe(
    "🚀 Notice due after review.\nSupplement says ",
  );
  await expect(trigger).toBeFocused();

  await page
    .getByRole("button", { name: "Second notice", exact: true })
    .press("Enter");
  await expect(mark).toBeFocused();
});

test("page navigation requests one read and searches only the loaded page", async ({
  page,
}) => {
  const next = page.getByRole("button", { name: "Next page" });
  const previous = page.getByRole("button", { name: "Previous page" });
  const complete = page.getByRole("button", { name: "Complete page read" });
  const search = page.getByRole("searchbox", { name: "Search this page" });
  const requests = page.getByLabel("Page read requests");
  await expect(page.getByText("Page 3 of 5")).toBeVisible();
  await expect(requests).toHaveText("0");
  await search.fill("when signed");
  await expect(page.getByText("No matches on this page.")).toBeVisible();
  await page.getByRole("button", { name: "Second notice" }).press("Enter");
  await expect(page.locator("mark")).toBeFocused();

  await next.press("Enter");
  const fourth = page.getByRole("region", { name: "Page 4", exact: true });
  await expect(page.getByText("Page 4 of 5")).toBeVisible();
  await expect(requests).toHaveText("1");
  await expect(next).toBeFocused();
  await expect(search).toBeDisabled();
  await expect(fourth).toHaveText("Page text is unavailable.");
  await expect(page.getByText("No matches on this page.")).toHaveCount(0);
  await expect(page.locator("mark")).toHaveCount(0);

  await complete.press("Enter");
  await expect(fourth).toContainText("Supplement says Notice due when signed.");
  await expect(page.getByText("Match found on this page.")).toBeVisible();
  await expect(fourth.locator("mark")).toHaveCount(0);

  await next.press("Enter");
  await complete.press("Enter");
  await expect(page.getByText("Page 5 of 5")).toBeVisible();
  await expect(next).toBeDisabled();
  await expect(page.getByRole("region", { name: "Page 5" })).toHaveText(
    "Page text is unavailable.",
  );
  await next.press("Enter");
  await expect(requests).toHaveText("2");
  await expect(page.getByText("Match found on this page.")).toHaveCount(0);

  await previous.press("Enter");
  await previous.press("Enter");
  await previous.press("Enter");
  await complete.press("Enter");
  await expect(page.getByRole("region", { name: "Page 2" })).toHaveText(
    "This page has no extracted text.",
  );
  await expect(search).toBeDisabled();
  await expect(page.locator("mark")).toHaveCount(0);

  await previous.press("Enter");
  await complete.press("Enter");
  await expect(page.getByText("Page 1 of 5")).toBeVisible();
  await expect(page.getByRole("region", { name: "Page 1" })).toHaveText(
    "Meeting agenda",
  );
  await expect(previous).toBeDisabled();
  await previous.press("Enter");
  await expect(requests).toHaveText("6");
});

test("the authorized page and fields stay keyboard reachable in a narrow layout", async ({
  page,
}) => {
  const documentPage = page.getByRole("region", {
    name: "Page 3",
    exact: true,
  });
  const fields = page.getByRole("complementary", { name: "Extracted fields" });
  for (const width of [1024, 320]) {
    await page.setViewportSize({ width, height: 600 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBe(width);
    const pageBox = (await documentPage.boundingBox())!;
    const fieldsBox = (await fields.boundingBox())!;
    if (width === 320) {
      expect(fieldsBox.x).toBe(pageBox.x);
      expect(fieldsBox.y).toBeGreaterThan(pageBox.y + pageBox.height);
    } else {
      expect(fieldsBox.y).toBe(pageBox.y);
      expect(fieldsBox.x).toBeGreaterThan(pageBox.x + pageBox.width);
    }
  }

  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Previous page" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Next page" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("searchbox", { name: "Search this page" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(documentPage).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    fields.getByRole("button", { name: "First notice" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    fields.getByRole("button", { name: "Second notice" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(documentPage.locator("mark")).toBeFocused();
  await expect(documentPage.locator("mark")).toBeInViewport();
});
