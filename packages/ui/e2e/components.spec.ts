import { expect, test } from "@playwright/test";

test("form controls work by keyboard and submit actual values", async ({
  page,
}) => {
  await page.goto("/?fixture=controls");
  await page.getByRole("textbox", { name: "Title" }).fill("Consent");
  await page.getByRole("textbox", { name: "Notes" }).fill("Draft");
  await page.getByLabel("Date", { exact: true }).fill("2026-12-01");

  const select = page.getByRole("combobox", { name: "Workspace role" });
  await select.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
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

test("menu, tooltip, popover and toast are available to keyboard users", async ({
  page,
}) => {
  await page.goto("/?fixture=overlays");
  await page.getByRole("button", { name: "Actions" }).press("Enter");
  await expect(
    page.getByRole("menuitem", { name: "Save draft Ctrl S" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Result")).toHaveText("Draft saved");
  await page.getByRole("button", { name: "Add", exact: true }).focus();
  await expect(page.getByRole("tooltip")).toHaveText("Add record A");
  await page
    .getByRole("button", { name: "Source", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Source information" }),
  ).toContainText("Draft consent");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Show notification" }).press("Enter");
  await expect(page.getByText("Record saved", { exact: true })).toBeVisible();
  await page.keyboard.press("F8");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const close = page.getByRole("button", { name: "Dismiss notification" });
  await expect(close).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Record saved", { exact: true })).toHaveCount(0);
});

test("approval requires a deliberate confirmation and waits for the server", async ({
  page,
}) => {
  await page.goto("/?fixture=records");
  const card = page.getByRole("article", { name: "Send consent" });
  await expect(card).toContainText("Board secretary");
  await expect(
    card.getByRole("link", { name: "Draft consent · Page 2" }),
  ).toHaveAttribute("href", "#page-2");
  const approve = card.getByRole("button", { name: "Approve" });
  await approve.press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Confirm approval" });
  await expect(dialog).toHaveAccessibleDescription(
    /Send consent for signature.*Draft consent.*Board secretary/,
  );
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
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
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Approve action" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    dialog.getByRole("button", { name: "Approve action" }),
  ).toBeDisabled();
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

test("records expose file selection, sources, thumbnails and search", async ({
  page,
}) => {
  await page.goto("/?fixture=records");
  await expect(page.getByText("Suggested")).toBeVisible();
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
  await fileInput.setInputFiles({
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
    .getByRole("button", { name: "Effective date December 31" })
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

test("a viewer opened from a citation can start at the cited source", async ({
  page,
}) => {
  await page.goto("/?fixture=records&field=date");
  await expect(
    page.getByRole("region", { name: "Page 2", exact: true }).locator("mark"),
  ).toHaveText("December 31");
  await expect(
    page.getByRole("button", { name: "Effective date December 31" }),
  ).toHaveAttribute("aria-pressed", "true");
});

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
  await page.keyboard.press("Escape");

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
