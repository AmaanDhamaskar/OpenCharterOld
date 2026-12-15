import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EquityEvidencePicker } from "../components/equity/evidence-picker";

test("server markup preserves an existing selection and escapes its title", async ({
  page,
}) => {
  const existing = {
    documentId: "10000000-0000-4000-8000-000000000001",
    versionId: "10000000-0000-4000-8000-000000000002",
    page: 0,
    title: "Fictional <agreement>",
    versionNumber: 1,
  };
  await page.setContent(
    renderToStaticMarkup(
      createElement(EquityEvidencePicker, {
        choices: [],
        selected: { instrument: null, consent: existing },
        page: 1,
        nextPage: null,
        onSelectionChange: () => {},
        onPageChange: () => {},
      }),
    ),
  );

  const instrument = page.getByLabel("Instrument", { exact: true });
  const consent = page.getByLabel("Corporate consent", { exact: true });
  await expect(instrument).toHaveValue("");
  await expect(consent).toHaveValue(
    `${existing.documentId}/${existing.versionId}`,
  );
  await expect(consent.locator("option")).toHaveText([
    "None selected",
    `${existing.title} · Version 1 · ${existing.documentId}`,
  ]);
  await expect(page.locator("agreement")).toHaveCount(0);
});
