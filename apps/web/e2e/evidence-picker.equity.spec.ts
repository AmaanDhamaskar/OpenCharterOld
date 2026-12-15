import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EquityEvidencePicker } from "../components/equity/evidence-picker";
import type { EquityEvidenceChoice } from "../lib/equity/evidence-picker-contract";

const original = {
  documentId: "10000000-0000-4000-8000-000000000001",
  versionId: "10000000-0000-4000-8000-000000000002",
  page: 0,
  title: "Fictional <agreement>",
  versionNumber: 1,
};
const sameTitle = {
  ...original,
  documentId: "10000000-0000-4000-8000-000000000003",
  versionId: "10000000-0000-4000-8000-000000000004",
};
const laterPage = {
  ...sameTitle,
  versionId: "10000000-0000-4000-8000-000000000005",
  versionNumber: 2,
  page: 1,
};

function key(choice: EquityEvidenceChoice) {
  return `${choice.documentId}/${choice.versionId}`;
}

function component(
  choices: EquityEvidenceChoice[],
  instrument: EquityEvidenceChoice | null,
  page: number,
  nextPage: number | null,
) {
  return renderToStaticMarkup(
    createElement(EquityEvidencePicker, {
      choices,
      selected: { instrument, consent: null },
      page,
      nextPage,
      onSelectionChange: () => {},
      onPageChange: () => {},
    }),
  );
}

test("keyboard choices distinguish titles and clear either kind", async ({
  page,
}) => {
  await page.setContent(component([original, sameTitle], null, 0, 1));
  const instrument = page.getByLabel("Instrument", { exact: true });
  const consent = page.getByLabel("Corporate consent", { exact: true });

  await expect(instrument).toHaveValue("");
  await expect(consent).toHaveValue("");
  await expect(instrument.locator("option")).toHaveText([
    "None selected",
    `Fictional <agreement> · Version 1 · ${original.documentId}`,
    `Fictional <agreement> · Version 1 · ${sameTitle.documentId}`,
  ]);

  await page.keyboard.press("Tab");
  await expect(instrument).toBeFocused();
  await instrument.press("ArrowDown");
  await expect(instrument).toHaveValue(key(original));
  await expect(consent).toHaveValue("");

  await page.keyboard.press("Tab");
  await expect(consent).toBeFocused();
  await consent.press("ArrowDown");
  await consent.press("ArrowDown");
  await expect(consent).toHaveValue(key(sameTitle));
  await instrument.press("Home");
  await expect(instrument).toHaveValue("");
  await expect(consent).toHaveValue(key(sameTitle));
  await consent.press("Home");
  await expect(consent).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Previous versions" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Next versions" }),
  ).toBeEnabled();
  await expect(page.getByRole("link")).toHaveCount(0);
  expect(page.url()).toBe("about:blank");
});

test("another page retains the selected version", async ({ page }) => {
  await page.setContent(component([laterPage], original, 1, null));
  const instrument = page.getByLabel("Instrument", { exact: true });
  await expect(instrument).toHaveValue(key(original));
  await expect(instrument.locator("option")).toHaveText([
    "None selected",
    `Fictional <agreement> · Version 1 · ${original.documentId}`,
    `Fictional <agreement> · Version 2 · ${laterPage.documentId}`,
  ]);
  await expect(page.getByRole("status")).toHaveText("Page 2");
  await expect(
    page.getByRole("button", { name: "Previous versions" }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Next versions" }),
  ).toBeDisabled();
});
