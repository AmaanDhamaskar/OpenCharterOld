import type { Page } from "@playwright/test";
import { expect } from "./auth.fixture";

export async function fillObligation(page: Page, title: string) {
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Due date", { exact: true }).fill("2040-01-30");
  await page
    .getByLabel("Rule reference", { exact: true })
    .fill("Fictional Rule A");
  await page
    .getByLabel("Source citation", { exact: true })
    .fill("<b>Fictional evidence register</b>");
  await page
    .getByLabel("Last reviewed date", { exact: true })
    .fill("2039-12-15");
}

export async function addObligation(page: Page, title: string) {
  await page.goto("/compliance/obligations/new");
  await fillObligation(page, title);
  await page.getByRole("button", { name: "Add obligation" }).press("Enter");
  await expect(
    page.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  return new URL(page.url()).pathname;
}
