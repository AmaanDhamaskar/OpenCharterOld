// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, test, type Page } from "@playwright/test";
import { installPlacement, origin } from "./signing-field-placement.fixture.ts";

test.use({
  serviceWorkers: "block",
  trace: "off",
  screenshot: "off",
  video: "off",
});

const url = `${origin}/placement`;
const status = (page: Page) => page.getByRole("status");
const review = (page: Page) =>
  page.getByRole("button", { name: "Continue to review" });
const add = (page: Page) => page.getByRole("button", { name: "Add field" });
const canvas = (page: Page) => page.getByRole("img", { name: "Reviewed page" });
const readCandidate = (page: Page) =>
  page.evaluate(() => window.placementFixture.candidate());

async function place(page: Page, x: number, y: number, w: number, h: number) {
  for (const [label, value] of [
    ["Left", x],
    ["Top", y],
    ["Width", w],
    ["Height", h],
  ] as const) {
    await page.getByLabel(label, { exact: true }).fill(String(value));
  }
  await page.getByRole("button", { name: "Apply position" }).press("Enter");
}

test("places exact edges by keyboard and repairs overlap", async ({
  context,
  page,
}) => {
  const requests = await installPlacement(context);
  await page.goto(url);
  await expect(canvas(page)).toBeVisible();
  await expect(status(page)).toHaveText("Reviewed page ready.");
  await review(page).press("Enter");
  await expect(status(page)).toContainText("Add a signature field");

  const signers = page.getByLabel("Signers in order");
  await expect(signers.locator("option").first()).toHaveText("Signer Birch");
  await signers.press("End");
  await expect(signers.locator("option:checked")).toHaveText("Signer Alder");
  await add(page).press("Enter");
  await expect(add(page)).toBeFocused();
  await place(page, 0, 0, 2600, 650);

  await signers.press("Home");
  await add(page).press("Enter");
  await place(page, 2599, 0, 7401, 650);
  await review(page).press("Enter");
  await expect(status(page)).toContainText("Fields overlap");
  expect(await readCandidate(page)).toBeUndefined();

  await place(page, 2600, 0, 7400, 650);
  await page.getByLabel("Page zoom").selectOption({ label: "200%" });
  await page.setViewportSize({ width: 1000, height: 840 });
  const aligned = await page.evaluate(() => {
    const [left, right] = document.querySelectorAll(".oc-placement-box");
    const first = left.getBoundingClientRect();
    const second = right.getBoundingClientRect();
    const image = document.querySelector("canvas")?.getBoundingClientRect();
    if (!image) return false;
    return (
      Math.abs(first.left - image.left) < 1 &&
      Math.abs(first.right - second.left) < 1 &&
      Math.abs(second.right - image.right) < 1
    );
  });
  expect(aligned).toBe(true);
  await review(page).press("Enter");
  await expect(status(page)).toHaveText("Draft prepared for review.");
  const prepared = await readCandidate(page);
  expect(prepared?.plan.fields.map(({ rect }) => rect)).toEqual([
    { x: 0, y: 0, width: 2600, height: 650 },
    { x: 2600, y: 0, width: 7400, height: 650 },
  ]);

  await page.evaluate(() => window.placementFixture.distort());
  await review(page).press("Enter");
  const candidate = await readCandidate(page);
  expect(candidate?.plan.fields[0].rect.x).toBe(0);
  expect(candidate?.plan.routing.kind).toBe("serial");
  expect(candidate?.grants).toHaveLength(3);
  expect(page.url()).toBe(url);
  const storage = await page.evaluate(
    () => localStorage.length + sessionStorage.length,
  );
  expect(storage).toBe(0);
  expect(await context.cookies()).toHaveLength(0);
  expect(requests).toEqual([]);
});

test("moves and resizes with a pointer, reassigns, removes and undoes", async ({
  context,
  page,
}) => {
  await installPlacement(context, { routing: "parallel" });
  await page.goto(url);
  await expect(canvas(page)).toBeVisible();
  await add(page).click();
  for (const kind of ["Initials", "Date", "Text", "Checkbox"]) {
    await page.getByLabel("Field type").selectOption({ label: kind });
    await add(page).click();
  }
  await expect(page.locator(".oc-placement-box")).toHaveCount(5);
  const signature = page.getByRole("button", {
    name: "Signature · Signer Alder",
  });
  // Parallel routing retains the draft's recipient order.
  await signature.press("Enter");
  const mark = page.locator(".oc-placement-box-selected");
  await mark.scrollIntoViewIfNeeded();
  const box = await mark.boundingBox();
  if (!box) throw new Error("Synthetic field marker unavailable.");
  await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2);
  await page.mouse.down();
  const dragX = box.x + box.width / 3;
  const dragY = box.y + box.height / 2;
  await page.mouse.move(dragX + 30, dragY + 15);
  await page.mouse.up();
  const left = page.getByLabel("Left", { exact: true });
  expect(Number(await left.inputValue())).toBeGreaterThan(500);

  const corner = await mark.locator("span").boundingBox();
  if (!corner) throw new Error("Synthetic resize handle unavailable.");
  const cornerX = corner.x + corner.width / 2;
  const cornerY = corner.y + corner.height / 2;
  await page.mouse.move(cornerX, cornerY);
  await page.mouse.down();
  await page.mouse.move(cornerX + 18, cornerY + 6);
  await page.mouse.up();
  const width = page.getByLabel("Width", { exact: true });
  expect(Number(await width.inputValue())).toBeGreaterThan(2600);

  await page.getByLabel("Assign to").selectOption({ label: "Signer Birch" });
  await page.getByRole("button", { name: "Reassign field" }).press("Enter");
  const reassigned = page.getByRole("button", {
    name: "Signature · Signer Birch",
  });
  await expect(reassigned).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Remove field" }).press("Enter");
  await expect(page.locator(".oc-placement-box")).toHaveCount(4);
  await page.getByRole("button", { name: "Undo" }).press("Enter");
  await expect(page.locator(".oc-placement-box")).toHaveCount(5);

  await page.getByRole("button", { name: "Next page" }).press("Enter");
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await expect(canvas(page)).toBeVisible();
  const docs = page.getByLabel("Document", { exact: true });
  await docs.selectOption({ label: "Example schedule" });
  await expect(canvas(page)).toBeVisible();
  await add(page).click();
  await expect(status(page)).toContainText("no grant");
  const signers = page.getByLabel("Signers in parallel");
  await signers.selectOption({ label: "Signer Birch" });
  await add(page).click();
  const assignTo = page.getByLabel("Assign to");
  await assignTo.selectOption({ label: "Signer Alder (no grant)" });
  await page.getByRole("button", { name: "Reassign field" }).press("Enter");
  await expect(status(page)).toContainText("no grant");
  await expect(reassigned).toHaveAttribute("aria-pressed", "true");

  await docs.selectOption({ label: "Sample instrument" });
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await expect(page.locator(".oc-placement-box")).toHaveCount(0);
  await page.getByRole("button", { name: "Previous page" }).press("Enter");
  await expect(page.locator(".oc-placement-box")).toHaveCount(5);
  await reassigned.press("Enter");
  await place(page, 4000, 5500, 2000, 600);
  await signers.selectOption({ label: "Signer Alder" });
  await add(page).click();
  await review(page).press("Enter");
  await expect(status(page)).toHaveText("Draft prepared for review.");
  const candidate = await readCandidate(page);
  expect(candidate?.plan.routing.kind).toBe("parallel");
  expect(candidate?.grants).toHaveLength(3);
});

test.describe("compact touch controls", () => {
  test.use({
    colorScheme: "dark",
    reducedMotion: "reduce",
    viewport: { width: 360, height: 720 },
    hasTouch: true,
    isMobile: true,
  });

  test("edits at 200% text size without dragging or page overflow", async ({
    context,
    page,
  }) => {
    await installPlacement(context);
    await page.goto(url);
    await expect(canvas(page)).toBeVisible();
    const surface = page.getByRole("region", {
      name: "Signing field placement",
    });
    const background = () =>
      surface.evaluate((node) => getComputedStyle(node).backgroundColor);
    const dark = await background();
    await page.emulateMedia({ colorScheme: "light" });
    expect(await background()).not.toBe(dark);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });

    await add(page).tap();
    const move = page.getByRole("button", { name: "Move right" });
    await move.tap();
    await expect(page.getByLabel("Left", { exact: true })).toHaveValue("600");
    await page.getByLabel("Width", { exact: true }).fill("4400");
    await page.getByRole("button", { name: "Apply position" }).tap();
    await expect(page.getByLabel("Width", { exact: true })).toHaveValue("4400");

    const fits = await move.evaluate(
      (button) =>
        button.getBoundingClientRect().height >= 44 &&
        getComputedStyle(button).transitionDuration === "0s" &&
        document.documentElement.scrollWidth <= innerWidth,
    );
    expect(fits).toBe(true);
  });
});

test("retires stale controls, skipped pages, artwork and edits", async ({
  context,
  page,
}) => {
  await installPlacement(context, { hold: true });
  await page.goto(url);
  await expect(canvas(page)).toBeVisible();
  const stale = await add(page).elementHandle();
  await add(page).click();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(canvas(page)).toHaveCount(0);
  await expect(review(page)).toBeDisabled();
  await page.evaluate((button) => {
    if (button instanceof HTMLButtonElement) button.click();
  }, stale);

  const docs = page.getByLabel("Document", { exact: true });
  await docs.selectOption({ label: "Example schedule" });
  await expect(canvas(page)).toBeVisible();
  await expect(page.locator(".oc-placement-box")).toHaveCount(0);
  await page.evaluate(() => window.placementFixture.retire());
  await expect(status(page)).toHaveText("Field placement is unavailable.");
  await expect(page.getByText("Example schedule")).toHaveCount(0);
  await expect(page.getByRole("button")).toHaveCount(0);
  await page.evaluate(() => window.placementFixture.release());
  await expect
    .poll(() => page.evaluate(() => window.placementFixture.cleared()))
    .toBe(true);
  expect(await readCandidate(page)).toBeUndefined();
});

for (const mode of ["viewer", "sealed"] as const) {
  test(`keeps the ${mode} profile out of this placement surface`, async ({
    context,
    page,
  }) => {
    await installPlacement(context, { mode });
    await page.goto(url);
    await expect(status(page)).toHaveText("Field placement is unavailable.");
    await expect(add(page)).toHaveCount(0);
    await expect(canvas(page)).toHaveCount(0);
  });
}

test("denies a crossed page presentation and keeps review unavailable", async ({
  context,
  page,
}) => {
  await installPlacement(context, { cross: true });
  await page.goto(url);
  await expect(status(page)).toHaveText("The reviewed page is unavailable.");
  await expect(add(page)).toBeDisabled();
  await expect(review(page)).toBeDisabled();
  const cleared = await page.evaluate(() => window.placementFixture.cleared());
  expect(cleared).toBe(true);
});

for (const exit of ["source", "navigation", "unmount"] as const) {
  test(`clears the display after ${exit}`, async ({ context, page }) => {
    await installPlacement(context);
    await page.goto(url);
    await expect(canvas(page)).toBeVisible();
    await add(page).click();
    if (exit === "source") {
      await page.evaluate(() => window.placementFixture.changeSource());
      await review(page).press("Enter");
    } else if (exit === "navigation") {
      await page.evaluate(() => {
        location.hash = "exit";
      });
    } else {
      await page.evaluate(() => window.placementFixture.unmount());
    }
    await expect(status(page)).toHaveText("Field placement is unavailable.");
    await expect(canvas(page)).toHaveCount(0);
    await expect(page.getByLabel("Left", { exact: true })).toHaveCount(0);
    const cleared = await page.evaluate(() =>
      window.placementFixture.cleared(),
    );
    expect(cleared).toBe(true);
  });
}
