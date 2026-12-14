import { createHash, randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { pdf } from "../../worker/src/documents/conversion-fixtures";
import { expect, signIn, test } from "./auth.fixture";
import { addObligation } from "./obligation.fixture";
import { openFixtureWorker } from "./vault-worker.fixture";

type Version = { documentId: string; versionId: string };
const sharedTitle = "Fictional filing receipt";

async function chooseEvidence(page: Page, documentId: string) {
  await page
    .getByRole("button", { name: "Load evidence document choices" })
    .press("Enter");
  await page
    .getByRole("radio", {
      name: `${sharedTitle} · Document ${documentId}`,
      exact: true,
    })
    .press("Space");
  await page
    .getByRole("button", { name: "Load evidence version choices" })
    .press("Enter");
  const selected = page.getByLabel("Evidence version", { exact: true });
  await expect(
    selected.getByRole("option", { name: "Version 1", exact: true }),
  ).toHaveCount(1);
  await selected.press("ArrowDown");
  await expect(selected).not.toHaveValue("");
}

test("completing an obligation links the selected exact Compliance evidence across later uploads", async ({
  page,
  browser,
  baseURL,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const companyId = await createCompany("Fictional Evidence Company");
  const otherCompanyId = await createCompany(
    "Fictional Other Evidence Company",
  );
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  const outsider = await createUser({
    companyId: otherCompanyId,
    role: "admin",
    workspaceScopes: [],
  });
  const request = await openFixtureWorker(admin);
  async function upload(
    contents: string,
    title: string,
    workspaceScope: "compliance" | "record" | "legal",
    previous?: Version,
  ): Promise<Version> {
    const source = pdf([contents]);
    try {
      const target = {
        documentId: previous?.documentId ?? randomUUID(),
        versionId: randomUUID(),
      };
      const response = await request(companyId, "upload", {
        ...target,
        contentBase64: source.toString("base64"),
        ...(previous
          ? { mode: "append", expectedVersionId: previous.versionId }
          : {
              mode: "create",
              title,
              workspaceScope,
              folder: "compliance",
              privileged: workspaceScope === "legal",
            }),
      });
      await response.body?.cancel();
      expect(response.status).toBe(200);
      return target;
    } finally {
      source.fill(0);
    }
  }
  const first = await upload(
    "Fictional selected original",
    sharedTitle,
    "compliance",
  );
  const sameTitle = await upload(
    "Fictional other receipt",
    sharedTitle,
    "compliance",
  );
  const record = await upload(
    "Fictional unrelated original",
    "Fictional Record backup",
    "record",
  );
  await upload(
    "Fictional privileged original",
    "Fictional privileged backup",
    "legal",
  );

  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, admin);
  const title = "Fictional evidence deadline";
  const detail = await addObligation(page, title);
  const closeUrl = `${detail}?mode=close`;
  await page.getByRole("link", { name: "Complete obligation" }).press("Enter");
  const close = page.getByRole("button", { name: "Complete obligation" });
  await expect(close).toBeDisabled();
  await chooseEvidence(page, first.documentId);
  await expect(
    page.getByRole("radio", {
      name: `${sharedTitle} · Document ${sameTitle.documentId}`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("radio", { name: /Fictional (Record|privileged) backup/u }),
  ).toHaveCount(0);
  const evidencePath = `/compliance/vault/${first.documentId}/versions/${first.versionId}`;
  const evidenceLabel = `${sharedTitle} · Document ${first.documentId} · Version 1`;
  await expect(
    page.getByRole("link", {
      name: `${evidenceLabel} (opens in a new tab)`,
      exact: true,
    }),
  ).toHaveAttribute("href", evidencePath);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);

  const form = page.getByRole("form", { name: "Complete obligation" });
  const evidence = form.getByRole("group", { name: "Completion evidence" });
  const documentField = form.locator('input[name="documentId"]');
  const versionField = form.locator('input[name="versionId"]');
  await documentField.evaluate((element, id) => {
    (element as HTMLInputElement).value = id;
  }, record.documentId);
  await versionField.evaluate((element, id) => {
    (element as HTMLInputElement).value = id;
  }, record.versionId);
  await close.press("Enter");
  await expect(evidence).toBeFocused();
  await expect(evidence).toHaveAccessibleDescription(
    "Choose an available Compliance evidence version.",
  );
  await documentField.evaluate((element, id) => {
    (element as HTMLInputElement).value = id;
  }, first.documentId);
  await versionField.evaluate((element, id) => {
    (element as HTMLInputElement).value = id;
  }, sameTitle.versionId);
  await close.press("Enter");
  await expect(evidence).toBeFocused();
  await expect(evidence).toHaveAccessibleDescription(
    "Choose an available Compliance evidence version.",
  );
  expect(
    authEnvironment.query(
      `select status from public.obligations where company_id = '${companyId}';`,
    ),
  ).toBe("open");
  await versionField.evaluate((element, id) => {
    (element as HTMLInputElement).value = id;
  }, first.versionId);
  await close.press("Enter");
  await expect(page).toHaveURL(detail);
  await expect(
    page.getByRole("link", { name: evidenceLabel, exact: true }),
  ).toHaveAttribute("href", evidencePath);
  await expect(page.getByRole("link", { name: "Edit obligation" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("link", { name: "Complete obligation" }),
  ).toHaveCount(0);

  for (const path of [`${detail}?mode=edit`, closeUrl]) {
    await page.goto(path);
    await expect(page).toHaveURL(detail);
  }
  await upload("Fictional later receipt", sharedTitle, "compliance", first);
  await page.reload();
  await page
    .getByRole("link", { name: evidenceLabel, exact: true })
    .press("Enter");
  await expect(page).toHaveURL(evidencePath);
  await expect(
    page.getByRole("heading", { name: "Version 1", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Historical", { exact: true })).toBeVisible();
  const original = pdf(["Fictional selected original"]);
  const expectedDigest = createHash("sha256").update(original).digest("hex");
  original.fill(0);
  const matches = await page.evaluate(
    async ({ documentId, versionId, expectedDigest }) => {
      const response = await fetch("/api/vault/download", {
        method: "POST",
        body: new URLSearchParams({
          documentId,
          versionId,
          workspaceScope: "compliance",
        }),
        redirect: "error",
      });
      if (
        !response.ok ||
        response.headers.get("cache-control") !== "no-store"
      ) {
        await response.body?.cancel();
        return false;
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      bytes.fill(0);
      return (
        Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("") === expectedDigest
      );
    },
    { ...first, expectedDigest },
  );
  expect(matches).toBe(true);
  expect(
    authEnvironment.query(`
    select count(*) from public.audit_log
      where company_id = '${companyId}' and resource_id = '${first.documentId}'
        and action = 'vault.document.read' and created_by = '${admin.id}'
        and details ->> 'document_version_id' = '${first.versionId}'
        and details ->> 'purpose' = 'download';
  `),
  ).toBe("1");

  await page.goto("/compliance?status=completed");
  await expect(
    page.getByRole("link", { name: title, exact: true }),
  ).toHaveAttribute("href", detail);
  await page
    .getByRole("navigation", { name: "Obligation status" })
    .getByRole("link", { name: "Open" })
    .press("Enter");
  await expect(page.getByText("No matching obligations")).toBeVisible();
  const other = await browser.newPage({ baseURL });
  try {
    await signIn(other, outsider);
    for (const path of [detail, closeUrl, evidencePath]) {
      await other.goto(path);
      await expect(
        other.getByRole("heading", { name: "Page unavailable", exact: true }),
      ).toBeVisible();
      await expect(other.getByText(sharedTitle, { exact: true })).toHaveCount(
        0,
      );
    }
  } finally {
    await other.close();
  }
});
