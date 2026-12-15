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

async function chooseFiles(
  page: Page,
  { price = exactPrice, missingReference = false, compactNames = false } = {},
) {
  let manifest = await readFile(join(directory, "manifest.json"), "utf8");
  const transactions = await readFile(join(directory, "transactions.json"));
  let updated = transactions
    .toString()
    .replace('"0.00010"', JSON.stringify(price));
  if (missingReference) {
    updated = updated.replace(
      '"stakeholder_id": "lumen-holder-founder-a"',
      '"stakeholder_id": "synthetic-missing-holder"',
    );
  }
  const precise = Buffer.from(updated);
  const names = (await readdir(directory)).filter(
    (name) => name !== "manifest.json",
  );
  const siblings = await Promise.all(
    names.map(async (name, index) => ({
      name: compactNames ? index.toString(36) : name,
      mimeType: "application/json",
      buffer:
        name === "transactions.json"
          ? precise
          : await readFile(join(directory, name)),
    })),
  );
  if (compactNames) {
    for (const [index, name] of names.entries()) {
      manifest = manifest.replace(
        JSON.stringify(name),
        JSON.stringify(siblings[index].name),
      );
    }
  }
  await page.getByLabel("Manifest JSON file").setInputFiles({
    name: compactNames ? "ocf-manifest.json" : "manifest.json",
    mimeType: "application/json",
    buffer: Buffer.from(manifest.replace(md5(transactions), md5(precise))),
  });
  await page.getByLabel("Sibling JSON files").setInputFiles(siblings);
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
    await chooseFiles(page, { price: "0.00010000000" });
    await submit.click();
    await expect(page.getByText(/Use an OCF v1\.2\.1 export/u)).toBeVisible();

    await chooseFiles(page, { missingReference: true });
    const refused = page.waitForResponse("**/api/equity/import");
    await submit.click();
    expect((await refused).status()).toBe(422);
    await expect(
      page.getByText(/missing or incorrect ledger references/u),
    ).toBeVisible();
    await expect(page.getByText(/synthetic-missing-holder/u)).toHaveCount(0);
    expect(
      authEnvironment.query(`
        select count(*) from public.equity_proposals where company_id = '${companyId}';
      `),
    ).toBe("0");

    await chooseFiles(page, { compactNames: decision === "approve" });
    const acknowledgement = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/equity/import",
    );
    await submit.click();
    expect((await acknowledgement).status()).toBe(201);
    const recorded = page.getByText(/Import proposal recorded/u);
    await expect(recorded).toBeVisible({ timeout: 45_000 });
    const requestId = await recorded.locator("span").textContent();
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

const interruptions = [
  "cancel",
  "lost response",
  "lost response and rejection",
  "changed grant",
] as const;

for (const interruption of interruptions) {
  test(`reconcile an OCF upload after ${interruption}`, async ({
    page,
    createCompany,
    createUser,
    authEnvironment,
  }) => {
    test.setTimeout(90_000);
    const companyId = await createCompany("Fictional OCF Retry Company");
    const admin = await createUser({
      companyId,
      role: "admin",
      workspaceScopes: [],
    });
    await signIn(page, admin);
    await page.goto(importPath);
    await chooseFiles(page);

    // The real route and worker record the proposal before delivery is interrupted.
    let recordedStatus: number | undefined;
    let releaseResponse = () => {};
    const delivery = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    await page.route(
      "**/api/equity/import",
      async (route) => {
        try {
          const response = await route.fetch();
          recordedStatus = response.status();
          if (interruption === "cancel") await delivery;
        } finally {
          await route.abort().catch(() => {});
        }
      },
      { times: 1 },
    );
    await page.getByRole("button", { name: "Submit for review" }).click();
    const uncertain = page.getByText(/Import outcome unconfirmed/u);
    try {
      await expect.poll(() => recordedStatus, { timeout: 45_000 }).toBe(201);
      if (interruption === "cancel") {
        await page.getByRole("button", { name: "Cancel upload" }).click();
        await expect(uncertain).toBeVisible();
      }
    } finally {
      releaseResponse();
    }
    await expect(uncertain).toBeVisible();
    const submission = page.getByText(/^Submission [a-f0-9-]{36}$/u);
    const submissionId = await submission.locator("span").textContent();
    if (!submissionId || !/^[a-f0-9-]{36}$/u.test(submissionId))
      throw new Error("The interrupted import was missing its submission ID.");

    await page.getByRole("link", { name: "Open posting review" }).click();
    const row = page.getByRole("listitem").filter({ hasText: submissionId });
    await expect(row).toHaveCount(1);
    const requestId = await row
      .getByText(/^Request [a-f0-9-]{36}$/u)
      .locator("span")
      .textContent();
    if (!requestId || !/^[a-f0-9-]{36}$/u.test(requestId))
      throw new Error("The review queue was missing the request ID.");

    if (interruption === "lost response and rejection") {
      await row
        .getByRole("button", { name: `Review request ${requestId}` })
        .click();
      await page.getByRole("radio", { name: /Reject and close/u }).check();
      await page.getByRole("button", { name: "Confirm decision" }).click();
      await expect(
        page.getByText("Rejection recorded.", { exact: true }),
      ).toBeVisible({ timeout: 40_000 });
      await page.reload();
      await expect(
        page.getByText("No pending posting requests at this revision."),
      ).toBeVisible();
    }

    await page.goto(importPath);
    if (interruption === "changed grant") {
      authEnvironment.query(`
        update public.memberships set updated_at = updated_at
        where company_id = '${companyId}' and user_id = '${admin.id}';
      `);
    }
    await page.reload();
    await expect(submission).toHaveText(`Submission ${submissionId}`);
    const retry = page.getByRole("button", { name: "Retry exact submission" });
    if (interruption === "changed grant") {
      await expect(retry).toBeDisabled();
      await expect(
        page.getByText(/original Equity access and ledger revision/u),
      ).toBeVisible();
    } else {
      const uploaded: string[] = [];
      page.on("request", (request) => {
        if (new URL(request.url()).pathname === "/api/equity/import") {
          uploaded.push(request.headers()["x-equity-submission"]);
        }
      });
      await chooseFiles(page, { price: "0.0002000000" });
      await retry.click();
      await expect(
        page.getByText(/Select the original manifest and unchanged files/u),
      ).toBeVisible();
      expect(uploaded).toEqual([]);

      await chooseFiles(page);
      await retry.click();
      const confirmed = page.getByText(/Import proposal recorded/u);
      await expect(confirmed).toHaveText(
        `Import proposal recorded. Request ${requestId}.`,
        { timeout: 45_000 },
      );
      expect(uploaded).toEqual([submissionId]);
    }

    expect(
      authEnvironment.query(`
        select count(*) from public.equity_proposals where company_id = '${companyId}';
      `),
    ).toBe("1");
  });
}
