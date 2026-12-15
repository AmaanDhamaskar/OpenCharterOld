import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, signIn, test } from "./auth.fixture";

const importPath = "/equity/import";
const directory = "packages/equity/test/fixtures/lumen-labs-ocf";
const exactPrice = "0.0001000000";

function md5(bytes: Buffer) {
  return createHash("md5").update(bytes).digest("hex");
}

async function chooseFiles(page: Page, price = exactPrice) {
  const manifest = await readFile(join(directory, "manifest.json"), "utf8");
  const transactions = await readFile(join(directory, "transactions.json"));
  const precise = Buffer.from(
    transactions.toString().replace('"0.00010"', JSON.stringify(price)),
  );
  await page.getByLabel("Manifest JSON file").setInputFiles({
    name: "manifest.json",
    mimeType: "application/json",
    buffer: Buffer.from(manifest.replace(md5(transactions), md5(precise))),
  });
  await page.getByLabel("Sibling JSON files").setInputFiles(
    await Promise.all(
      (await readdir(directory))
        .filter((name) => name !== "manifest.json")
        .map(async (name) => ({
          name,
          mimeType: "application/json",
          buffer:
            name === "transactions.json"
              ? precise
              : await readFile(join(directory, name)),
        })),
    ),
  );
}

for (const decision of ["approve", "reject"] as const) {
  test(`an administrator can ${decision} the exact OCF import`, async ({
    page,
    createCompany,
    createUser,
    authEnvironment,
  }) => {
    test.setTimeout(90_000);
    const companyId = await createCompany("Fictional OCF Import Company");
    const member = await createUser({
      companyId,
      role: "member",
      workspaceScopes: ["equity"],
    });
    const admin = await createUser({
      companyId,
      role: "admin",
      workspaceScopes: [],
    });

    await signIn(page, member);
    await page.goto(importPath);
    await chooseFiles(page);
    const submit = page.getByRole("button", { name: "Submit for review" });
    await page.getByRole("button", { name: "Clear selection" }).click();
    await expect(page.getByLabel("Manifest JSON file")).toHaveValue("");
    await submit.click();
    await expect(
      page.getByText("Select one OCF manifest and its sibling JSON files."),
    ).toBeVisible();
    await chooseFiles(page, "0.00010000000");
    await submit.click();
    await expect(page.getByText(/Use an OCF v1\.2\.1 export/u)).toBeVisible();

    await chooseFiles(page);
    const acknowledgement = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/equity/import",
    );
    await submit.click();
    expect((await acknowledgement).status()).toBe(201);
    const pending = page.getByText(/Import pending administrator review/u);
    await expect(pending).toBeVisible({ timeout: 45_000 });
    const requestId = await pending.locator("span").textContent();
    if (!requestId || !/^[a-f0-9-]{36}$/u.test(requestId))
      throw new Error("The import request was missing its ID.");
    expect(
      authEnvironment.query(`
      select not exists (select 1 from public.ocf_objects where company_id = '${companyId}');
    `),
    ).toBe("t");

    await page.goto("/equity/review");
    await expect(page.getByText("Administrator access required")).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL("**/sign-in");
    await signIn(page, admin);
    await page.goto("/equity/review");
    await page
      .getByRole("button", { name: `Review request ${requestId}`, exact: true })
      .click();
    const review = page.getByRole("region", { name: "Posting review result" });
    await expect(
      review.getByRole("heading", { name: "Ledger consequences" }),
    ).toBeVisible();
    await review
      .getByText("TX_STOCK_ISSUANCE lumen-tx-issue-founder-a", { exact: true })
      .click();
    await expect(review.getByText(new RegExp(exactPrice, "u"))).toBeVisible();
    const choice =
      decision === "approve" ? /Approve and post/u : /Reject and close/u;
    await page.getByRole("radio", { name: choice }).check();
    await page.getByRole("button", { name: "Confirm decision" }).click();
    const outcome =
      decision === "approve"
        ? "Posting confirmed. Ledger revision 1."
        : "Rejection recorded.";
    await expect(page.getByText(outcome, { exact: true })).toBeVisible({
      timeout: 40_000,
    });

    expect(
      authEnvironment.query(`
      select count(*) from public.ocf_objects
      where company_id = '${companyId}' and source = 'external'
        and ocf_id = 'lumen-tx-issue-founder-a'
        and payload #>> '{share_price,amount}' = '${exactPrice}';
    `),
    ).toBe(decision === "approve" ? "1" : "0");
    if (decision === "approve") {
      await page.goto(importPath);
      await expect(
        page.getByText("OCF imports require an empty Equity ledger."),
      ).toBeVisible();
      await expect(submit).toHaveCount(0);
    }
  });
}

test("a read-only finance user cannot submit an OCF import", async ({
  page,
  createCompany,
  createUser,
}) => {
  const companyId = await createCompany("Fictional OCF Import Company");
  const finance = await createUser({
    companyId,
    role: "finance",
    workspaceScopes: ["equity"],
  });
  await signIn(page, finance);
  await page.goto(importPath);
  await expect(
    page.getByText("Your current access does not allow Equity imports."),
  ).toBeVisible();
  await expect(page.getByLabel("Manifest JSON file")).toHaveCount(0);
  const response = await page.evaluate(async () => {
    return (
      await fetch("/api/equity/import", {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Equity-Selection": "0".repeat(64),
          "X-Equity-Submission": crypto.randomUUID(),
        },
        body: "[]\n",
      })
    ).status;
  });
  expect(response).toBe(403);
});
