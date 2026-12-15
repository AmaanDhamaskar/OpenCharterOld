import { expect, test, type Locator } from "@playwright/test";

test("form controls work by keyboard and submit actual values", async ({
  page,
}) => {
  await page.goto("/?fixture=controls");
  await page.getByRole("textbox", { name: "Title" }).fill("Consent");
  await page.getByRole("textbox", { name: "Notes" }).fill("Draft");
  await page.getByLabel("Date", { exact: true }).fill("2026-12-01");

  const select = page.getByRole("combobox", { name: "Workspace role" });
  const listbox = page.getByRole("listbox");
  await select.press("Enter");
  await expect(listbox).toBeVisible();
  await expect(listbox.getByRole("option", { name: "Founder" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(
    listbox.getByRole("option", { name: "Counsel", selected: false }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(listbox).toBeHidden();
  await expect(select).toBeFocused();
  await expect(select).toHaveText("Counsel");

  const combobox = page.getByRole("combobox", { name: "Review role" });
  await combobox.fill("foun");
  await expect(page.getByRole("option", { name: "Founder" })).toBeVisible();
  await combobox.press("ArrowDown");
  await expect(combobox).toHaveAttribute("aria-activedescendant", /.+/);
  await combobox.press("Enter");
  await expect(combobox).toHaveValue("Founder");
  await combobox.fill("missing");
  await expect(page.getByText("No results")).toBeVisible();
  await combobox.press("Escape");
  await expect(combobox).toHaveValue("Founder");

  await page.getByRole("checkbox", { name: "Include evidence" }).press("Space");
  await page.getByRole("switch", { name: "Reminders" }).press("Space");
  const radios = page.getByRole("radiogroup", { name: "Owner role" });
  await radios.getByRole("radio", { name: "Founder" }).focus();
  await page.keyboard.down("ArrowDown");
  await expect(radios.getByRole("radio", { name: "Counsel" })).toBeChecked();
  await page.keyboard.up("ArrowDown");
  const segments = page.getByRole("radiogroup", { name: "Visible to" });
  await segments.getByRole("radio", { name: "Founder" }).focus();
  await page.keyboard.down("ArrowRight");
  await expect(segments.getByRole("radio", { name: "Counsel" })).toBeChecked();
  await page.keyboard.up("ArrowRight");
  await page.getByRole("tab", { name: "Overview" }).press("ArrowRight");
  await expect(page.getByRole("tabpanel", { name: "Activity" })).toContainText(
    "Activity details",
  );
  await page.getByRole("button", { name: "Save" }).press("Enter");

  await expect(page.getByLabel("Submitted values")).toHaveText(
    JSON.stringify({
      title: "Consent",
      notes: "Draft",
      date: "2026-12-01",
      select: "counsel",
      combobox: "founder",
      evidence: "included",
      reminders: "enabled",
      owner: "counsel",
      visible: "counsel",
    }),
  );
});

test("dialogs trap focus, dismiss on Escape and return focus", async ({
  page,
}) => {
  await page.goto("/?fixture=overlays");
  const trigger = page.getByRole("button", { name: "Open record" });
  await trigger.press("Enter");

  const dialog = page.getByRole("dialog", { name: "Record detail" });
  await expect(dialog).toHaveAccessibleDescription("Read the source.");
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Read" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.getByRole("button", { name: "Open navigation" }).press("Enter");
  await expect(
    page
      .getByRole("dialog", { name: "Navigation" })
      .getByRole("link", { name: "Vault" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Open navigation" }),
  ).toBeFocused();
});

test("Escape dismisses a combobox before its containing dialog", async ({
  page,
}) => {
  await page.goto("/?fixture=overlays");
  const trigger = page.getByRole("button", { name: "Open record" });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Record detail" });
  const combobox = dialog.getByRole("combobox", { name: "Review role" });
  await page.keyboard.press("Tab");
  await expect(combobox).toBeFocused();
  await combobox.fill("coun");
  await expect(dialog.getByRole("option", { name: "Counsel" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("listbox")).toHaveCount(0);
  await expect(combobox).toHaveAttribute("aria-expanded", "false");
  await expect(combobox).toHaveValue("Founder");
  await expect(combobox).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("command palette searches and restores shortcut focus", async ({
  page,
}) => {
  await page.goto("/?fixture=overlays");
  const target = page.getByRole("button", { name: "Return target" });
  await target.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  const search = dialog.getByRole("combobox");
  await expect(search).toBeFocused();
  await search.fill("files");
  await expect(dialog.getByRole("option")).toHaveCount(1);
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Result")).toHaveText("Vault opened");
  await expect(target).toBeFocused();

  await target.press("Meta+k");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await search.press("Escape");
  await expect(target).toBeFocused();
});

for (const { colorScheme, accent } of [
  { colorScheme: "light", accent: "rgb(32, 62, 117)" },
  { colorScheme: "dark", accent: "rgb(171, 200, 255)" },
] as const) {
  test(`keyboard-active results have a visible outline in ${colorScheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/?fixture=controls");
    await page
      .getByRole("combobox", { name: "Review role" })
      .press("ArrowDown");
    await expect(page.getByRole("option", { name: "Counsel" })).toHaveCSS(
      "outline-style",
      "none",
    );
    const option = page.getByRole("option", {
      name: "Founder",
      selected: true,
    });
    await expect(option).toHaveCSS("outline", `2px solid ${accent}`);

    await page.goto("/?fixture=overlays");
    await page
      .getByRole("button", { name: "Return target" })
      .press("Control+k");
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await palette.getByRole("combobox").press("ArrowDown");
    await expect(
      palette.getByRole("option", { name: "Open vault", selected: true }),
    ).toHaveCSS("outline", `2px solid ${accent}`);
  });
}

test("menu, tooltip, popover and toast are available to keyboard users", async ({
  page,
}) => {
  await page.goto("/?fixture=overlays");
  const actions = page.getByRole("button", { name: "Actions" });
  await actions.press("Enter");
  await expect(
    page.getByRole("menuitem", { name: "Save draft Ctrl S" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Result")).toHaveText("Draft saved");
  await expect(actions).toBeFocused();

  const source = page.getByRole("button", { name: "Source", exact: true });
  const popover = page.getByRole("dialog", { name: "Source information" });
  await page.keyboard.press("Tab");
  await expect(source).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(popover).toContainText("Draft consent");
  await expect(popover).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
  await expect(source).toBeFocused();

  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Add", exact: true }),
  ).toBeFocused();
  await expect(page.getByRole("tooltip")).toHaveText("Add record A");
  const showNotification = page.getByRole("button", {
    name: "Show notification",
  });
  await page.keyboard.press("Tab");
  await expect(showNotification).toBeFocused();
  await page.keyboard.press("Enter");

  const viewport = page
    .getByRole("region", { name: "Notifications (F8)" })
    .getByRole("list");
  const toast = viewport.getByRole("listitem");
  await expect(toast.getByText("Record saved", { exact: true })).toBeVisible();
  await page.keyboard.press("F8");
  await expect(viewport).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(toast).toBeFocused();
  await page.keyboard.press("Tab");
  const close = toast.getByRole("button", { name: "Dismiss notification" });
  await expect(close).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toast).toHaveCount(0);
});

test("approval requires a deliberate confirmation and waits for the server", async ({
  page,
}) => {
  await page.goto("/?fixture=records");
  const card = page.getByRole("article", { name: "Send consent" });
  await expect(card).toContainText("Board secretary");
  await expect(card.getByText("Draft", { exact: true })).toBeVisible();
  await expect(card).toHaveCSS("border-top-style", "dashed");
  const approve = card.getByRole("button", { name: "Approve" });
  await approve.press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Confirm approval" });
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  await expect(dialog).toHaveAccessibleDescription(
    /Send consent for signature.*Draft consent.*Board secretary/,
  );
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Last result")).toBeEmpty();
  await expect(approve).toBeFocused();

  await card.getByRole("button", { name: "Edit" }).press("Enter");
  await expect(page.getByLabel("Last result")).toHaveText("Editing");
  await card.getByRole("button", { name: "Reject" }).press("Enter");
  await expect(
    page.getByRole("alertdialog", { name: "Confirm rejection" }),
  ).toContainText("Reject the proposed action for Draft consent.");
  await page.getByRole("button", { name: "Reject action" }).press("Enter");
  await expect(page.getByLabel("Last result")).toHaveText("Rejected");

  await approve.press("Enter");
  // Wait for the reopened dialog to focus Cancel before navigating to Approve action.
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Approve action" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  const submit = dialog.getByRole("button", { name: "Approve action" });
  await expect(submit).toBeDisabled();
  await expect(cancel).toBeDisabled();
  await expect(submit).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Shift+Tab");
  await expect(submit).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(page.getByLabel("Last result", { exact: true })).toHaveText(
    "Rejected",
  );
  await page.evaluate(() =>
    document.getElementById("server-response")?.click(),
  );
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Last result")).toHaveText(
    "Approved after server response",
  );
  await expect(card).toBeVisible();
  await expect(approve).toBeFocused();
});

test("dismissing a finding requires a reason and preserves it after an error", async ({
  page,
}) => {
  await page.goto("/?fixture=records");
  const finding = page.getByRole("article", { name: "Missing signature" });
  await expect(finding).toContainText("High");
  await expect(finding).toContainText("December 31, 2026");
  await expect(finding).toContainText("Request a signature");
  await expect(finding).toContainText("Counsel");
  await finding.getByRole("button", { name: "Dismiss" }).press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Dismiss finding" });
  const reason = dialog.getByRole("textbox", { name: "Reason for dismissal" });
  const submit = dialog.getByRole("button", { name: "Dismiss finding" });
  await reason.fill("  ");
  await expect(submit).toBeDisabled();
  await reason.fill("  Filed separately  ");
  await submit.press("Enter");
  await expect(dialog.getByRole("alert")).toHaveText(
    "The action failed. Try again.",
  );
  await expect(reason).toHaveValue("  Filed separately  ");
  await submit.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Last result")).toHaveText("Filed separately");
});

test("table sorts, selects, sizes columns and presents grouped ownership", async ({
  page,
}) => {
  await page.goto("/?fixture=records");
  const table = page.getByRole("table", { name: "Ownership" });
  const rows = table.getByRole("rowheader").filter({ hasNotText: "Common" });
  await expect(rows).toHaveText(["Ada", "Charlie", "Bo", "Total"]);
  await expect(table.getByRole("rowheader", { name: "Common" })).toBeVisible();
  await expect(page.getByLabel("As of")).toHaveValue("2026-11-29");

  await table.getByRole("button", { name: "Shares" }).press("Enter");
  await expect(
    table.getByRole("columnheader").filter({ hasText: "Shares" }),
  ).toHaveAttribute("aria-sort", "ascending");
  await expect(rows).toHaveText(["Ada", "Bo", "Charlie", "Total"]);
  await table.getByRole("button", { name: "Shares" }).press("Enter");
  await expect(rows).toHaveText(["Charlie", "Bo", "Ada", "Total"]);

  const nameWidth = table.getByRole("slider", { name: "Width of Name" });
  await expect(nameWidth).toHaveValue("180");
  await nameWidth.press("ArrowRight");
  await expect(nameWidth).toHaveValue("181");
  await expect(table.locator("thead")).toHaveCSS("position", "sticky");
  await expect(table.getByRole("rowheader", { name: "Ada" })).toHaveCSS(
    "position",
    "sticky",
  );

  await table.getByRole("checkbox", { name: "Select Ada" }).press("Space");
  const selectAll = table.getByRole("checkbox", { name: "Select all rows" });
  await expect(selectAll).toHaveAttribute("aria-checked", "mixed");
  await expect(selectAll.locator(".oc-mixed-icon")).toBeVisible();
  await expect(selectAll.locator(".oc-check-icon")).not.toBeVisible();
  await selectAll.press("Space");
  await expect(
    table.getByRole("checkbox", { name: "Select Bo" }),
  ).toBeChecked();
  await selectAll.press("Space");
  await expect(
    table.getByRole("checkbox", { name: "Select Ada" }),
  ).not.toBeChecked();
});

test("resizing the frozen column keeps other columns reachable at compact sizes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto("/?fixture=records");
  const region = page.getByRole("region", { name: "Ownership table" });
  const frozen = region.getByRole("slider", { name: "Width of Name" });
  await frozen.press("End");
  const maximum = await frozen.getAttribute("max");
  expect(Number(maximum)).toBeLessThan(180);
  await expect(frozen).toHaveValue(maximum!);

  await page.keyboard.press("Tab");
  const shares = region.getByRole("button", { name: "Shares" });
  await expect(shares).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(shares.locator("..")).toHaveAttribute("aria-sort", "ascending");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const last = region.getByRole("slider", { name: "Width of Ownership" });
  await expect(last).toBeFocused();
  await region.evaluate(
    (element) => (element.scrollLeft = element.scrollWidth),
  );
  await expect(last).toBeInViewport();
  await expect(
    last.evaluate((element) => {
      const { top, left, width, height } = element.getBoundingClientRect();
      return (
        document.elementFromPoint(left + width / 2, top + height / 2) ===
        element
      );
    }),
  ).resolves.toBe(true);
});

test("focused sort controls and slider endpoints stay visible when widening a column", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto("/?fixture=records");
  const region = page.getByRole("region", { name: "Ownership table" });
  const shares = region.getByRole("button", { name: "Shares" });
  const width = region.getByRole("slider", { name: "Width of Shares" });

  async function expectVisibleControl(control: Locator) {
    await expect(control).toBeFocused();
    await expect
      .poll(() =>
        control.evaluate((element) => {
          const { left, right, top, height } = element.getBoundingClientRect();
          // Both ends must be visible past the frozen cells and scrollport.
          return [left + 1, right - 1].every((x) =>
            element.contains(document.elementFromPoint(x, top + height / 2)),
          );
        }),
      )
      .toBe(true);
  }

  await region.getByRole("slider", { name: "Width of Name" }).press("End");
  await page.keyboard.press("Tab");
  await expectVisibleControl(shares);
  await page.keyboard.press("Tab");
  await expect(width).toBeFocused();
  await page.keyboard.press("End");
  await expect(width).toHaveValue("600");
  await expectVisibleControl(width);
  await page.keyboard.press("Shift+Tab");
  await expectVisibleControl(shares);
  await page.keyboard.press("Enter");
  await expect(shares.locator("..")).toHaveAttribute("aria-sort", "ascending");

  await page.keyboard.press("Tab");
  await expectVisibleControl(width);
  await page.keyboard.press("Tab");
  await expectVisibleControl(
    region.getByRole("slider", { name: "Width of Ownership" }),
  );
  await page.keyboard.press("Shift+Tab");
  await expectVisibleControl(width);
  await page.keyboard.press("Shift+Tab");
  await expectVisibleControl(shares);
});

test("records reflow at 320px with 200% text size", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?fixture=records");
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBe(320);
  const table = page.getByRole("region", { name: "Ownership table" });
  expect(
    await table.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    ),
  ).toBe(true);
  for (const control of [
    page.getByRole("link", { name: "Draft consent · Page 2" }).first(),
    page.getByText("Choose a PDF", { exact: true }),
    page.getByLabel("As of"),
    page.getByRole("region", { name: "Consent", exact: true }),
  ]) {
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
  }
  await page.getByLabel("As of").fill("2026-12-01");
  await expect(page.getByLabel("As of")).toHaveValue("2026-12-01");
});

test("records expose file selection, sources, thumbnails and search", async ({
  page,
}) => {
  await page.goto("/?fixture=records");
  await expect(page.getByText("Check the approval date.")).toBeVisible();
  await expect(page.getByRole("img", { name: "Test Signer" })).toHaveText("TS");
  await expect(page.getByRole("list", { name: "Timeline" })).toContainText(
    "Draft created",
  );
  await expect(page.getByText("Total shares", { exact: true })).toBeVisible();
  const fileInput = page.getByLabel("Choose a PDF");
  await fileInput.setInputFiles({
    name: "ignored.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("text"),
  });
  await expect(page.getByRole("alert")).toHaveText(
    "Choose a supported file type.",
  );
  const chooser = page.waitForEvent("filechooser");
  await fileInput.press("Enter");
  await expect(page.getByText("Choose a PDF", { exact: true })).toHaveCSS(
    "outline-style",
    "solid",
  );
  await (
    await chooser
  ).setFiles({
    name: "consent.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("test"),
  });
  await expect(page.getByLabel("Last result")).toHaveText("consent.pdf");
  const files = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(["test"], "dropped.pdf", { type: "application/pdf" }),
    );
    return transfer;
  });
  await page
    .locator(".oc-dropzone")
    .dispatchEvent("drop", { dataTransfer: files });
  await expect(page.getByLabel("Last result")).toHaveText("dropped.pdf");

  await expect(
    page
      .getByRole("navigation", { name: "Document pages" })
      .getByRole("button", { name: "Page 1" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Effective date December 31 Suggested" })
    .press("Enter");
  await expect(
    page.getByRole("region", { name: "Page 2", exact: true }).locator("mark"),
  ).toHaveText("December 31");
  await page.getByRole("searchbox", { name: "Search document" }).fill("board");
  const results = page.getByRole("navigation", { name: "Matching pages" });
  await expect(results.getByRole("button")).toHaveCount(1);
  await results.getByRole("button", { name: "Page 1" }).press("Enter");
  await expect(
    page.getByRole("region", { name: "Page 1", exact: true }).locator("mark"),
  ).toHaveText("board");
});

test("the viewer distinguishes suggested fields from confirmed fields", async ({
  page,
}) => {
  await page.goto("/?fixture=records");
  const fields = page.getByRole("complementary", { name: "Extracted fields" });
  const suggested = fields.getByRole("button", {
    name: "Effective date December 31 Suggested",
  });
  await expect(suggested).toHaveCSS("border-top-style", "dashed");
  await expect(suggested).not.toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
  const confirmed = fields.getByRole("button", {
    name: "Record type Consent of the board",
    exact: true,
  });
  await expect(confirmed).toHaveCSS("border-top-style", "solid");
});

for (const cardName of ["Send consent", "Missing signature"]) {
  test(`keyboard citation from ${cardName} opens the cited document field`, async ({
    page,
  }) => {
    await page.goto("/?fixture=records");
    const card = page.getByRole("article", { name: cardName });
    await card
      .getByRole("link", { name: "Draft consent · Page 2" })
      .press("Enter");
    await expect(page).toHaveURL(/fixture=consent&field=date#consent-source$/);
    const source = page.getByRole("region", { name: "Page 2", exact: true });
    await expect(source.locator("mark")).toHaveText("December 31");
    await expect(source).toBeInViewport();
    await expect(source).toBeFocused();
    await expect(
      page.getByRole("button", {
        name: "Effective date December 31 Suggested",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.goBack();
    await card
      .getByRole("link", { name: "Draft consent · Page 2" })
      .press("Enter");
    await expect(source.locator("mark")).toHaveText("December 31");
    await expect(source).toBeFocused();
  });
}

test("layout adapts and honors color and motion preferences", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/?fixture=layout");
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(23, 30, 41)",
  );
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page.getByText("No requests")).toBeVisible();

  const compactToggle = page.getByRole("button", {
    name: "Navigation",
    exact: true,
  });
  await compactToggle.press("Enter");
  const drawer = page.getByRole("dialog");
  await expect(drawer).toHaveCSS("animation-duration", "0s");
  await expect(drawer.getByRole("link", { name: "Counsel" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.keyboard.press("Tab");
  await expect(drawer.getByRole("link", { name: "Counsel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(drawer).toHaveCount(0);
  await expect(page).toHaveURL(/#counsel$/);
  await expect(
    page.getByRole("region", { name: "Counsel workspace" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("textbox", { name: "Filter requests" }),
  ).toBeFocused();
  await compactToggle.press("Enter");
  await page.keyboard.press("Escape");
  await expect(compactToggle).toBeFocused();

  await page.locator("html").evaluate((element) => {
    element.dataset.theme = "light";
  });
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(252, 253, 255)",
  );
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(compactToggle).toHaveCount(0);
  const toggle = page.getByRole("button", {
    name: "Lumen Labs, Inc. workspace sidebar",
  });
  await expect(
    page.getByRole("navigation", { name: "Workspace navigation" }),
  ).toBeVisible();
  await toggle.press("Enter");
  await expect(
    page.getByRole("navigation", { name: "Workspace navigation" }),
  ).toHaveCount(0);
  await toggle.press("Enter");

  await page.setViewportSize({ width: 1400, height: 900 });
  const mainBox = await page.getByRole("main").boundingBox();
  const panelBox = await page
    .getByRole("complementary", { name: "Workspace panels" })
    .boundingBox();
  expect(panelBox?.x).toBeGreaterThan(mainBox?.x ?? 0);
});

test("workspace drawer preserves Tab focus when close autofocus is delayed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install({ time: new Date("2026-12-01T10:00:00Z") });
  await page.goto("/?fixture=layout");
  await page
    .getByRole("button", { name: "Navigation", exact: true })
    .press("Enter");
  const drawer = page.getByRole("dialog", { name: "Lumen Labs, Inc." });
  await expect(drawer.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(drawer.getByRole("link", { name: "Counsel" })).toBeFocused();

  // Hold Radix's deferred close autofocus while the browser handles the fragment and Tab.
  await page.clock.pauseAt(new Date("2026-12-01T11:00:00Z"));
  await page.keyboard.press("Enter");
  await expect(drawer).toHaveCount(0);
  await expect(page).toHaveURL(/#counsel$/);
  await expect(
    page.getByRole("region", { name: "Counsel workspace" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  const filter = page.getByRole("textbox", { name: "Filter requests" });
  await expect(filter).toBeFocused();

  await page.clock.runFor(1);
  await expect(filter).toBeFocused();
});

for (const dismissal of ["Escape", "Close", "outside click"]) {
  test(`workspace drawer restores focus after resizing and dismissing with ${dismissal}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    if (dismissal === "Escape")
      await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/?fixture=layout");
    const navigation = page.getByRole("button", {
      name: "Navigation",
      exact: true,
    });
    await navigation.press("Enter");
    const drawer = page.getByRole("dialog", { name: "Lumen Labs, Inc." });
    const close = drawer.getByRole("button", { name: "Close" });
    await expect(close).toBeFocused();

    await page.setViewportSize({ width: 768, height: 720 });
    await expect(drawer).toBeVisible();
    if (dismissal === "Escape") {
      await expect(drawer).toHaveCSS("animation-duration", "0s");
      await page.keyboard.press("Escape");
    } else if (dismissal === "Close") {
      await page.keyboard.press("Enter");
    } else {
      await page.locator(".oc-scrim").click({ position: { x: 700, y: 600 } });
    }

    await expect(drawer).toHaveCount(0);
    await expect(navigation).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Lumen Labs, Inc. workspace sidebar" }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("link", { name: "Workspace", exact: true }),
    ).toBeFocused();
  });
}

test("workspace drawer navigation focuses its destination after resizing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?fixture=layout");
  await page
    .getByRole("button", { name: "Navigation", exact: true })
    .press("Enter");
  const drawer = page.getByRole("dialog", { name: "Lumen Labs, Inc." });
  await expect(drawer.getByRole("button", { name: "Close" })).toBeFocused();

  await page.setViewportSize({ width: 768, height: 720 });
  await page.keyboard.press("Tab");
  await expect(drawer.getByRole("link", { name: "Counsel" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(drawer).toHaveCount(0);
  await expect(page).toHaveURL(/#counsel$/);
  await expect(
    page.getByRole("region", { name: "Counsel workspace" }),
  ).toBeFocused();
});

test("the document viewer reflows inside the workspace at 200% text size", async ({
  page,
}) => {
  await page.goto("/?fixture=layout");
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  const main = page.getByRole("main");
  const viewer = main.getByRole("region", { name: "Consent", exact: true });
  const fields = viewer.getByRole("complementary", {
    name: "Extracted fields",
  });
  const documentPage = viewer.getByRole("region", { name: /^Page \d+$/ });
  const panels = page.getByRole("complementary", { name: "Workspace panels" });

  for (const width of [768, 1280, 2400]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBe(width);
    const mainBox = (await main.boundingBox())!;
    const pageBox = (await documentPage.boundingBox())!;
    const fieldsBox = (await fields.boundingBox())!;
    const panelsBox = (await panels.boundingBox())!;
    expect(fieldsBox.x + fieldsBox.width).toBeLessThanOrEqual(
      mainBox.x + mainBox.width,
    );
    if (width >= 1280) {
      expect(fieldsBox.x + fieldsBox.width).toBeLessThanOrEqual(panelsBox.x);
    }
    if (width === 2400) {
      expect(fieldsBox.y).toBe(pageBox.y);
      expect(fieldsBox.x).toBeGreaterThan(pageBox.x + pageBox.width);
    } else {
      expect(fieldsBox.x).toBe(pageBox.x);
      expect(fieldsBox.y).toBeGreaterThan(pageBox.y + pageBox.height);
    }
  }
});

test("simulator displays before and after ownership and rolls changed digits only", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?fixture=records");
  const simulator = page.getByRole("region", {
    name: "Ownership",
    exact: true,
  });
  await expect(simulator.getByRole("cell", { name: "25.00%" })).toHaveCount(2);
  await expect(simulator.locator("[data-rolling]")).toHaveCount(0);
  await page.getByRole("button", { name: "Apply scenario" }).press("Enter");
  await expect(simulator.getByRole("cell", { name: "26.00%" })).toBeVisible();
  await expect(simulator.locator("[data-rolling]")).toHaveText("6");
  await expect(simulator.locator("[data-rolling]")).toHaveCSS(
    "animation-duration",
    "0s",
  );
});
