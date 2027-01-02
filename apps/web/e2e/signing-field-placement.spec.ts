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
  await expect(signers.locator("option").first()).toHaveText("1. Signer Birch");
  await signers.press("End");
  await expect(signers.locator("option:checked")).toHaveText("2. Signer Alder");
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

test("undo skips unchanged nudges, positions and assignments", async ({
  context,
  page,
}) => {
  await installPlacement(context);
  await page.goto(url);
  await expect(canvas(page)).toBeVisible();
  await add(page).press("Enter");
  await place(page, 0, 500, 2600, 650);

  const moveLeft = page.getByRole("button", { name: "Move left" });
  for (let press = 0; press < 21; press++) {
    await moveLeft.press("Enter");
  }
  const left = page.getByLabel("Left", { exact: true });
  await expect(left).toHaveValue("0");
  await left.fill("00000");
  await page.getByRole("button", { name: "Apply position" }).press("Enter");
  const reassign = page.getByRole("button", { name: "Reassign field" });
  await reassign.press("Enter");

  const undo = page.getByRole("button", { name: "Undo" });
  await undo.press("Enter");
  await expect(left).toHaveValue("500");

  const signer = page.getByLabel("Assign to");
  await signer.selectOption({ label: "2. Signer Alder" });
  await reassign.press("Enter");
  const assigned = signer.locator("option:checked");
  await expect(assigned).toHaveText("2. Signer Alder");
  await reassign.press("Enter");
  await undo.press("Enter");
  await expect(assigned).toHaveText("1. Signer Birch");
});

test("keeps one-unit markers inside the reviewed edge at each scale", async ({
  context,
  page,
}) => {
  await installPlacement(context);
  await page.setViewportSize({ width: 1000, height: 840 });
  await page.goto(url);
  await expect(canvas(page)).toBeVisible();
  const signers = page.getByLabel("Signers in order");
  await add(page).press("Enter");
  await place(page, 9998, 9999, 1, 1);
  await signers.press("End");
  await add(page).press("Enter");
  await place(page, 9999, 9999, 1, 1);

  for (const [zoom, width] of [
    ["100%", 1000],
    ["200%", 1000],
    ["200%", 660],
  ] as const) {
    await page.getByLabel("Page zoom").selectOption({ label: zoom });
    await page.setViewportSize({ width, height: 840 });
    const differences = await page
      .locator(".oc-placement-overlay")
      .evaluate((overlay) => {
        const pageBox = overlay.getBoundingClientRect();
        const [first, second] = Array.from(overlay.children, (field) =>
          field.getBoundingClientRect(),
        );
        const unitWidth = pageBox.width / 10000;
        const unitHeight = pageBox.height / 10000;
        return [
          first.width - unitWidth,
          second.width - unitWidth,
          first.height - unitHeight,
          second.height - unitHeight,
          first.right - second.left,
          second.right - pageBox.right,
          first.bottom - pageBox.bottom,
          second.bottom - pageBox.bottom,
        ];
      });
    for (const difference of differences) {
      expect(Math.abs(difference)).toBeLessThan(0.04);
    }
  }

  await review(page).press("Enter");
  await expect(status(page)).toHaveText("Draft prepared for review.");
  const candidate = await readCandidate(page);
  expect(candidate?.plan.fields.map(({ rect }) => rect)).toEqual([
    { x: 9998, y: 9999, width: 1, height: 1 },
    { x: 9999, y: 9999, width: 1, height: 1 },
  ]);
});

test("reports coincident fields as overlap and accepts repairs", async ({
  context,
  page,
}) => {
  await installPlacement(context);
  await page.goto(url);
  await expect(canvas(page)).toBeVisible();
  const signers = page.getByLabel("Signers in order");
  await signers.press("End");
  await add(page).press("Enter");
  await place(page, 0, 0, 1000, 300);

  await signers.press("Home");
  await add(page).press("Enter");
  await place(page, 0, 400, 1000, 300);
  await add(page).press("Enter");
  await place(page, 0, 400, 1000, 300);
  await review(page).press("Enter");
  await expect(status(page)).toHaveText(
    "Fields overlap. Move or resize the overlapping fields before review.",
  );
  expect(await readCandidate(page)).toBeUndefined();

  await place(page, 1000, 400, 1000, 300);
  await review(page).press("Enter");
  await expect(status(page)).toHaveText("Draft prepared for review.");
  const candidate = await readCandidate(page);
  const positions = candidate?.plan.fields.map(({ rect }) => rect.x);
  expect(positions).toEqual([0, 0, 1000]);
});

test("binds repeated long labels to their pinned entries", async ({
  context,
  page,
}) => {
  await installPlacement(context, { repeatLabels: true });
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto(url);
  await expect(canvas(page)).toBeVisible();

  const docs = page.getByLabel("Document", { exact: true });
  await expect(docs.locator("option")).toHaveText([
    /^1\.\s+Sample/,
    /^2\.\s+Sample/,
  ]);
  const caption = page
    .getByRole("region", { name: "Reviewed document" })
    .getByRole("heading", { level: 2 });
  await expect(caption).toHaveText(/^1\.\s+Sample/);
  await docs.selectOption({ index: 1 });
  await expect(canvas(page)).toBeVisible();
  await expect(caption).toHaveText(/^2\.\s+Sample/);

  const signers = page.getByLabel("Signers in order");
  await expect(signers.locator("option")).toHaveText([
    /^1\.\s+Signer/,
    /^2\.\s+Signer.*\(no grant\)$/s,
  ]);
  await add(page).press("Enter");
  const assignment = page.getByLabel("Assign to");
  const assignedSigner = assignment.locator("option:checked");
  await expect(assignedSigner).toHaveText(/^1\.\s+Signer/);
  await assignment.selectOption({ index: 1 });
  await page.getByRole("button", { name: "Reassign field" }).press("Enter");
  await expect(status(page)).toContainText("no grant");

  await docs.selectOption({ index: 0 });
  await expect(canvas(page)).toBeVisible();
  await signers.press("End");
  await expect(signers.locator("option:checked")).toHaveText(/^2\.\s+Signer/);
  await add(page).press("Enter");
  await expect(
    page.getByText(/^Signature · 2\.\s+Signer/).and(page.locator("p")),
  ).toBeVisible();
  await review(page).press("Enter");
  await expect(status(page)).toHaveText("Draft prepared for review.");

  const candidate = await readCandidate(page);
  if (!candidate) throw new Error("Synthetic placement candidate unavailable.");
  const { documents, recipients, fields } = candidate.plan;
  const assignments = fields.map(({ documentId, recipientId }) => ({
    documentId,
    recipientId,
  }));
  expect(assignments).toEqual([
    { documentId: documents[1].id, recipientId: recipients[1].id },
    { documentId: documents[0].id, recipientId: recipients[0].id },
  ]);
});

test("binds mixed-case label GUIDs to the pinned documents and signers", async ({
  context,
  page,
}) => {
  await installPlacement(context, {
    labelKeys: { documents: "mixed-case", recipients: "mixed-case" },
  });
  await page.goto(url);
  await expect(canvas(page)).toBeVisible();

  const docs = page.getByLabel("Document", { exact: true });
  const signers = page.getByLabel("Signers in order");
  await docs.selectOption({ label: "2. Example schedule" });
  await expect(canvas(page)).toBeVisible();
  await expect(signers.locator("option")).toHaveText([
    "1. Signer Birch",
    "2. Signer Alder (no grant)",
  ]);
  await signers.selectOption({ label: "1. Signer Birch" });
  await add(page).press("Enter");

  await docs.selectOption({ label: "1. Sample instrument" });
  await expect(canvas(page)).toBeVisible();
  await signers.selectOption({ label: "2. Signer Alder" });
  await add(page).press("Enter");
  await review(page).press("Enter");
  await expect(status(page)).toHaveText("Draft prepared for review.");

  const candidate = await readCandidate(page);
  const assignments = candidate?.plan.fields.map((field) => ({
    documentId: field.documentId,
    recipientId: field.recipientId,
    page: field.page,
  }));
  expect(assignments).toEqual([
    {
      documentId: "abcdef00-0000-4000-8000-000000000002",
      recipientId: "abcdef00-0000-4000-8000-000000000006",
      page: 1,
    },
    {
      documentId: "abcdef00-0000-4000-8000-000000000001",
      recipientId: "abcdef00-0000-4000-8000-000000000005",
      page: 1,
    },
  ]);
  expect(candidate?.reviewedDocuments).toEqual([
    {
      documentId: "abcdef00-0000-4000-8000-000000000001",
      documentVersionId: "abcdef00-0000-4000-8000-000000000003",
      privileged: false,
    },
    {
      documentId: "abcdef00-0000-4000-8000-000000000002",
      documentVersionId: "abcdef00-0000-4000-8000-000000000004",
      privileged: false,
    },
  ]);
});

for (const labels of ["documents", "recipients"] as const) {
  for (const keys of ["invalid", "duplicate"] as const) {
    test(`rejects ${keys} GUID keys for ${labels} before opening a page`, async ({
      context,
      page,
    }) => {
      await installPlacement(context, { labelKeys: { [labels]: keys } });
      await page.goto(url);
      await expect(status(page)).toHaveText("Field placement is unavailable.");
      await expect(canvas(page)).toHaveCount(0);
      await expect(add(page)).toHaveCount(0);
      await expect(review(page)).toHaveCount(0);
      const pageNeverOpened = await page.evaluate(() =>
        window.placementFixture.cleared(0),
      );
      expect(pageNeverOpened).toBe(true);
      expect(await readCandidate(page)).toBeUndefined();
    });
  }
}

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
    name: "Signature · 1. Signer Alder",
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

  await page.getByLabel("Assign to").selectOption({ label: "2. Signer Birch" });
  await page.getByRole("button", { name: "Reassign field" }).press("Enter");
  const reassigned = page.getByRole("button", {
    name: "Signature · 2. Signer Birch",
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
  await docs.selectOption({ label: "2. Example schedule" });
  await expect(canvas(page)).toBeVisible();
  await add(page).click();
  await expect(status(page)).toContainText("no grant");
  const signers = page.getByLabel("Signers in parallel");
  await signers.selectOption({ label: "2. Signer Birch" });
  await add(page).click();
  const assignTo = page.getByLabel("Assign to");
  await assignTo.selectOption({ label: "1. Signer Alder (no grant)" });
  await page.getByRole("button", { name: "Reassign field" }).press("Enter");
  await expect(status(page)).toContainText("no grant");
  await expect(reassigned).toHaveAttribute("aria-pressed", "true");

  await docs.selectOption({ label: "1. Sample instrument" });
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await expect(page.locator(".oc-placement-box")).toHaveCount(0);
  await page.getByRole("button", { name: "Previous page" }).press("Enter");
  await expect(page.locator(".oc-placement-box")).toHaveCount(5);
  await reassigned.press("Enter");
  await place(page, 4000, 5500, 2000, 600);
  await signers.selectOption({ label: "1. Signer Alder" });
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
  await add(page).click();
  const stale = await add(page).elementHandle();
  if (!stale) throw new Error("Synthetic Add button unavailable.");
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(canvas(page)).toHaveCount(0);
  await expect(review(page)).toBeDisabled();

  const docs = page.getByLabel("Document", { exact: true });
  await docs.selectOption({ label: "2. Example schedule" });
  await expect(canvas(page)).toBeVisible();
  await expect(add(page)).toBeEnabled();
  await add(page).click();
  await place(page, 1200, 1700, 1400, 500);
  const marker = page.locator(".oc-placement-box");
  await expect(marker).toHaveCount(1);
  await expect(status(page)).toHaveText("Draft updated.");

  await stale.evaluate((button) => {
    if (
      !(button instanceof HTMLButtonElement) ||
      button.isConnected ||
      button.disabled
    ) {
      throw new Error("Expected a detached enabled Add button.");
    }
    button.click();
  });

  await expect(marker).toHaveCount(1);
  await expect(marker).toHaveClass(/oc-placement-box-selected/);
  await expect(page.getByLabel("Left", { exact: true })).toHaveValue("1200");
  await expect(status(page)).toHaveText("Draft updated.");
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

test("clears transferred canvases on page switches and authority loss", async ({
  context,
  page,
}) => {
  await installPlacement(context, { offscreen: true, hold: true });
  let errors = 0;
  page.on("pageerror", () => {
    errors++;
  });

  await page.goto(url);
  await expect(canvas(page)).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(canvas(page)).toHaveCount(0);
  const firstCleared = await page.evaluate(() =>
    window.placementFixture.cleared(1),
  );
  expect(firstCleared).toBe(true);

  await page.getByLabel("Document", { exact: true }).selectOption({ index: 1 });
  await expect(canvas(page)).toBeVisible();
  await add(page).click();
  await expect(page.getByLabel("Left", { exact: true })).toBeVisible();
  await page.evaluate(() => window.placementFixture.retire());
  await expect(status(page)).toHaveText("Field placement is unavailable.");
  await expect(page.locator("main > *")).toHaveCount(1);
  await expect(canvas(page)).toHaveCount(0);
  await expect(page.getByText("Example schedule")).toHaveCount(0);
  await expect(page.getByRole("button")).toHaveCount(0);
  await expect(page.getByLabel("Left", { exact: true })).toHaveCount(0);

  await page.evaluate(() => window.placementFixture.release());
  await expect
    .poll(() => page.evaluate(() => window.placementFixture.cleared(3)))
    .toBe(true);
  expect(errors).toBe(0);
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
  await installPlacement(context, { cross: true, offscreen: true });
  await page.goto(url);
  await expect(status(page)).toHaveText("The reviewed page is unavailable.");
  await expect(canvas(page)).toHaveCount(0);
  await expect(add(page)).toBeDisabled();
  await expect(review(page)).toBeDisabled();
  const cleared = await page.evaluate(() => window.placementFixture.cleared(1));
  expect(cleared).toBe(true);
});

for (const exit of ["source", "navigation", "unmount"] as const) {
  test(`clears the display after ${exit}`, async ({ context, page }) => {
    await installPlacement(context);
    await page.goto(url);
    await expect(canvas(page)).toBeVisible();
    await add(page).click();
    if (exit === "source") {
      await place(page, 0, 500, 2600, 650);
      await page.evaluate(() => window.placementFixture.changeSource());
      await page.getByRole("button", { name: "Move left" }).press("Enter");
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
