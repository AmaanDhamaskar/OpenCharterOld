import { expect, test } from "@playwright/test";

const fixtureUrl = "/evidence-picker.html";
const originalDocument = "10000000-0000-4000-8000-000000000001";
const otherDocument = "10000000-0000-4000-8000-000000000003";
const original = `${originalDocument}/10000000-0000-4000-8000-000000000002`;
const otherFirst = `${otherDocument}/10000000-0000-4000-8000-000000000004`;
const otherSecond = `${otherDocument}/10000000-0000-4000-8000-000000000005`;

test.beforeEach(async ({ page }) => {
  await page.goto(fixtureUrl);
  await expect(
    page.getByRole("group", { name: "Transaction evidence" }),
  ).toBeVisible();
});

test("keyboard choices update each controlled field independently", async ({
  page,
}) => {
  const instrument = page.getByLabel("Instrument", { exact: true });
  const consent = page.getByLabel("Corporate consent", { exact: true });
  const selectedInstrument = page.getByLabel("Selected instrument version");
  const selectedConsent = page.getByLabel("Selected consent version");

  await expect(selectedInstrument).toHaveText("None");
  await expect(selectedConsent).toHaveText("None");
  await expect(instrument.locator("option")).toHaveText([
    "None selected",
    `Fictional <agreement> · Version 1 · ${originalDocument}`,
    `Fictional <agreement> · Version 1 · ${otherDocument}`,
  ]);

  await page.keyboard.press("Tab");
  await expect(instrument).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(selectedInstrument).toHaveText(original);
  await expect(selectedConsent).toHaveText("None");

  await page.keyboard.press("Tab");
  await expect(consent).toBeFocused();
  await page.keyboard.press("End");
  await expect(selectedConsent).toHaveText(otherFirst);

  await instrument.press("Home");
  await expect(instrument).toHaveValue("");
  await expect(selectedInstrument).toHaveText("None");
  await expect(selectedConsent).toHaveText(otherFirst);

  await instrument.press("ArrowDown");
  await consent.press("Home");
  await expect(consent).toHaveValue("");
  await expect(selectedConsent).toHaveText("None");
  await expect(selectedInstrument).toHaveText(original);
  await expect(page).toHaveURL(fixtureUrl);
});

test("keyboard paging preserves chosen versions until explicitly changed", async ({
  page,
}) => {
  const picker = page.getByRole("group", { name: "Transaction evidence" });
  const instrument = picker.getByLabel("Instrument", { exact: true });
  const consent = picker.getByLabel("Corporate consent", { exact: true });
  const selectedInstrument = page.getByLabel("Selected instrument version");
  const selectedConsent = page.getByLabel("Selected consent version");
  const previous = picker.getByRole("button", { name: "Previous versions" });
  const next = picker.getByRole("button", { name: "Next versions" });

  await expect(previous).toBeDisabled();
  await instrument.press("ArrowDown");
  await consent.press("End");
  await expect(selectedInstrument).toHaveText(original);
  await expect(selectedConsent).toHaveText(otherFirst);

  await next.press("Enter");
  await expect(picker.getByRole("status")).toHaveText("Page 2");
  await expect(next).toBeDisabled();
  await expect(instrument).toHaveValue(original);
  await expect(consent).toHaveValue(otherFirst);
  await expect(selectedInstrument).toHaveText(original);
  await expect(selectedConsent).toHaveText(otherFirst);
  await expect(consent.locator("option")).toHaveText([
    "None selected",
    `Fictional <agreement> · Version 1 · ${otherDocument}`,
    `Fictional <agreement> · Version 2 · ${otherDocument}`,
  ]);

  await consent.press("End");
  await expect(selectedConsent).toHaveText(otherSecond);

  await previous.press("Enter");
  await expect(picker.getByRole("status")).toHaveText("Page 1");
  await expect(previous).toBeDisabled();
  await expect(next).toBeEnabled();
  await expect(instrument).toHaveValue(original);
  await expect(consent).toHaveValue(otherSecond);
  await expect(selectedInstrument).toHaveText(original);
  await expect(selectedConsent).toHaveText(otherSecond);
  await expect(page).toHaveURL(fixtureUrl);
});
