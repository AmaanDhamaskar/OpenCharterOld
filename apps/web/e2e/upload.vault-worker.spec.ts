import { createHash, randomUUID } from "node:crypto";
import type { Locator, Page, Route } from "@playwright/test";
import { pdf } from "../../worker/src/documents/conversion-fixtures";
import { expect, signIn, test } from "./auth.fixture";

async function choosePdf(dialog: Locator, text: string) {
  const source = pdf([text]);
  try {
    await dialog.getByLabel("File", { exact: true }).setInputFiles({
      name: "Local filename only.pdf",
      mimeType: "application/pdf",
      buffer: source,
    });
  } finally {
    source.fill(0);
  }
}

async function openUpload(page: Page, label: string) {
  const trigger = page.getByRole("button", { name: label, exact: true });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: label });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function fetchFixtureUpload(route: Route) {
  try {
    return await route.fetch({ maxRedirects: 0 });
  } catch {
    // Playwright request errors can contain headers from the disposable session.
    throw new Error("Could not forward the fictional vault upload.");
  }
}

test("Record uploads validate, retry a lost receipt and preserve historical versions", async ({
  page,
  createCompany,
  createUser,
}) => {
  const companyId = await createCompany("Fictional Interactive Vault");
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  const title = "Fictional charter";
  const sent: { digest: string; hasLocalFilename: boolean }[] = [];
  const receipts: number[] = [];

  await signIn(page, member);
  await page.context().addInitScript(() => {
    // Older target browsers have AbortController but lack AbortSignal.any().
    Reflect.deleteProperty(AbortSignal, "any");
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/vault?folder=formation");
  await page.route("**/api/vault/upload", async (route) => {
    const body = route.request().postDataBuffer();
    if (!body) throw new Error("Expected a synthetic vault upload body.");
    sent.push({
      digest: createHash("sha256").update(body).digest("hex"),
      hasLocalFilename: body.includes("Local filename only"),
    });
    // Commit through the real endpoint, then replace its first receipt with a 503.
    const response = await fetchFixtureUpload(route);
    try {
      receipts.push(response.status());
      if (receipts.length === 1) {
        await route.fulfill({ status: 503, json: { code: "unavailable" } });
      } else {
        await route.fulfill({ response });
      }
    } finally {
      await response.dispose();
    }
  });

  const upload = await openUpload(page, "Upload document");
  const submit = upload.getByRole("button", { name: "Upload document" });
  const titleInput = upload.getByRole("textbox", { name: "Title" });
  const fileInput = upload.getByLabel("File", { exact: true });
  await expect(titleInput).toBeFocused();
  await expect(upload.getByLabel("Workspace")).toHaveValue("record");
  await expect(upload.getByLabel("Folder")).toHaveValue("formation");
  await expect(
    upload.getByRole("checkbox", { name: "Privileged" }),
  ).toHaveCount(0);
  await submit.press("Enter");
  await expect(upload.getByRole("alert")).toHaveText(/Enter a title/);
  await expect(titleInput).toBeFocused();
  await titleInput.fill(title);
  await submit.press("Enter");
  await expect(upload.getByRole("alert")).toHaveText(/Choose a nonempty file/);
  const oversized = Buffer.alloc(8 * 1024 * 1024 + 1);
  await fileInput.setInputFiles({
    name: "Fictional oversized file.pdf",
    mimeType: "application/pdf",
    buffer: oversized,
  });
  oversized.fill(0);
  await submit.press("Enter");
  await expect(upload.getByRole("alert")).toHaveText(/no larger than 8 MiB/);
  expect(sent).toHaveLength(0);
  expect(
    await upload.evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth),
  ).toBeLessThanOrEqual(1);

  await choosePdf(upload, "Fictional original");
  await fileInput.evaluate((input) => {
    const { readAsArrayBuffer } = FileReader.prototype;
    const { arrayBuffer } = Blob.prototype;
    Blob.prototype.arrayBuffer = function () {
      input.setAttribute("data-test-read", "pending");
      return new Promise<ArrayBuffer>(() => {});
    };
    FileReader.prototype.readAsArrayBuffer = function () {
      input.setAttribute("data-test-read", "pending");
      this.abort = function () {
        FileReader.prototype.readAsArrayBuffer = readAsArrayBuffer;
        Blob.prototype.arrayBuffer = arrayBuffer;
        input.setAttribute("data-test-read", "aborted");
        this.dispatchEvent(new ProgressEvent("abort"));
      };
    };
  });
  await submit.press("Enter");
  await expect(fileInput).toHaveAttribute("data-test-read", "pending");
  await expect(fileInput).toBeDisabled();
  await upload.getByRole("button", { name: "Stop waiting" }).press("Enter");
  await expect(upload.getByRole("alert")).toHaveText(/Upload stopped/);
  await expect(fileInput).toHaveAttribute("data-test-read", "aborted");
  await expect(fileInput).toBeEnabled();
  await expect(titleInput).toBeEnabled();
  expect(sent).toHaveLength(0);

  await submit.press("Enter");
  const retry = upload.getByRole("button", { name: "Retry upload" });
  await expect(upload.getByRole("alert")).toHaveText(/may have finished/);
  await expect(titleInput).toBeDisabled();
  await expect(fileInput).toBeDisabled();
  await retry.press("Escape");
  await expect(upload).toBeVisible();
  await retry.press("Enter");
  const history = page.getByRole("region", { name: "Version history" });
  const versionOne = history.getByRole("link", {
    name: "Version 1",
    exact: true,
  });
  await expect(versionOne).toBeVisible();
  expect(receipts).toEqual([200, 200]);
  expect(sent).toHaveLength(2);
  expect(sent[0]).toEqual(sent[1]);
  expect(sent[0].hasLocalFilename).toBe(false);
  const originalVersion = await versionOne.getAttribute("href");
  if (!originalVersion) throw new Error("Expected an exact version link.");
  const historyUrl = page.url();

  await page.getByRole("link", { name: "Back to vault" }).click();
  const folders = page.getByRole("navigation", { name: "Folders" });
  await folders.getByRole("link", { name: "Contracts" }).click();
  await expect(
    page.getByRole("heading", { name: "No documents" }),
  ).toBeVisible();
  await folders.getByRole("link", { name: "Formation" }).click();
  const documents = page.getByRole("list", { name: "Documents" });
  await expect(documents.getByRole("listitem")).toHaveCount(1);
  await documents.getByRole("link", { name: title }).click();
  await expect(page).toHaveURL(historyUrl);
  await page.unroute("**/api/vault/upload");

  const stalePage = await page.context().newPage();
  try {
    await stalePage.goto(historyUrl);
    const stale = await openUpload(stalePage, "Upload new version");
    await expect(stale).toHaveAccessibleDescription(/after version 1/);
    await choosePdf(stale, "Fictional stale version");

    const append = await openUpload(page, "Upload new version");
    await expect(append.getByLabel("File", { exact: true })).toBeFocused();
    await expect(append.getByLabel("Workspace")).toHaveCount(0);
    await choosePdf(append, "Fictional second version");
    await append
      .getByRole("button", { name: "Upload new version" })
      .press("Enter");
    await expect(append).toHaveCount(0);
    await expect(
      history.getByRole("listitem").filter({ hasText: "Version 2" }),
    ).toContainText("Current");
    await expect(versionOne).toHaveAttribute("href", originalVersion);

    await stale.getByRole("button", { name: "Upload new version" }).click();
    await expect(stale.getByRole("alert")).toHaveText(
      /conflicts with the current version/,
    );
    await expect(
      stale.getByRole("button", { name: "Retry upload" }),
    ).toHaveCount(0);
    await stale.getByRole("button", { name: "Cancel" }).click();
    const conflicted = await openUpload(stalePage, "Upload new version");
    await expect(conflicted.getByLabel("File", { exact: true })).toHaveCount(0);
    await conflicted.getByRole("button", { name: "Reload document" }).click();
    const staleHistory = stalePage.getByRole("region", {
      name: "Version history",
    });
    await expect(staleHistory.getByRole("listitem")).toHaveCount(2);
    const reloaded = await openUpload(stalePage, "Upload new version");
    await expect(reloaded).toHaveAccessibleDescription(/after version 2/);
    await reloaded.getByRole("button", { name: "Cancel" }).press("Enter");
    await expect(
      stalePage.getByRole("button", { name: "Upload new version" }),
    ).toBeFocused();

    await versionOne.press("Enter");
    await expect(page).toHaveURL(new URL(originalVersion, historyUrl).href);
    await expect(page.getByText("Historical", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Upload new version" }),
    ).toHaveCount(0);
  } finally {
    await stalePage.close();
  }
});

test("Legal uploads expose authorized scopes and keep privileged versions restricted", async ({
  page,
  createCompany,
  createUser,
}) => {
  const companyId = await createCompany("Fictional Interactive Legal Vault");
  const counsel = await createUser({
    companyId,
    role: "counsel",
    workspaceScopes: ["legal", "equity", "governance"],
  });
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["legal"],
  });
  const title = "Fictional privileged memorandum";
  await signIn(page, counsel);
  await page.goto("/equity/vault");
  await expect(
    page.getByRole("button", { name: "Upload document" }),
  ).toHaveCount(0);
  await page.goto("/record/directory");
  await expect(
    page.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();
  await page.goto("/legal");
  await page.getByRole("link", { name: "Open vault" }).press("Enter");
  await expect(
    page.getByRole("heading", { name: "Legal documents" }),
  ).toBeVisible();
  await page.goto("/governance/vault");
  const create = await openUpload(page, "Upload document");
  const scope = create.getByLabel("Workspace");
  const privilege = create.getByRole("checkbox", { name: "Privileged" });
  await expect(scope.getByRole("option")).toHaveText(["Legal", "Governance"]);
  await expect(scope).toHaveValue("governance");
  await expect(privilege).toHaveCount(0);
  await scope.selectOption("legal");
  await privilege.press("Space");
  await expect(privilege).toBeChecked();
  await scope.selectOption("governance");
  await expect(privilege).toHaveCount(0);
  await scope.selectOption("legal");
  await expect(privilege).not.toBeChecked();
  await privilege.check();
  await create.getByLabel("Title").fill(title);
  await create.getByLabel("Folder").selectOption("contracts");
  await choosePdf(create, "Fictional private draft");
  await create.getByRole("button", { name: "Upload document" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByText("Privileged", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/legal\/vault\/[0-9a-f-]+$/u);
  const privateHistory = page.url();
  const append = await openUpload(page, "Upload new version");
  await expect(append.getByText("Legal · Privileged")).toBeVisible();
  await expect(append.getByRole("checkbox")).toHaveCount(0);
  await choosePdf(append, "Fictional private revision");
  let releaseResponse = () => {};
  const holdResponse = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  let committedStatus: number | undefined;
  await page.route("**/api/vault/upload", async (route) => {
    if (committedStatus !== undefined) {
      await route.continue();
      return;
    }
    const response = await fetchFixtureUpload(route);
    committedStatus = response.status();
    await response.dispose();
    await holdResponse;
    await route.abort().catch(() => {});
  });
  try {
    await append.getByRole("button", { name: "Upload new version" }).click();
    await expect(append.getByRole("status")).toHaveText("Uploading file.");
    await expect.poll(() => committedStatus).toBe(200);
    await append.getByRole("button", { name: "Stop waiting" }).press("Enter");
    await expect(
      append.getByRole("button", { name: "Retry upload" }),
    ).toBeVisible();
  } finally {
    releaseResponse();
  }
  await append.getByRole("button", { name: "Retry upload" }).click();
  const newest = page.getByRole("link", { name: "Version 2", exact: true });
  await expect(newest).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Version history" }).getByRole("listitem"),
  ).toHaveCount(2);
  await page.unroute("**/api/vault/upload");
  const privateVersion = await newest.getAttribute("href");
  if (!privateVersion) throw new Error("Expected a scoped exact version link.");

  await page.getByRole("button", { name: "Sign out" }).click();
  await signIn(page, member);
  await page.goto("/legal/vault?folder=contracts");
  await expect(
    page.getByRole("heading", { name: "No documents" }),
  ).toBeVisible();
  await expect(page.getByText(title)).toHaveCount(0);
  const generalUpload = await openUpload(page, "Upload document");
  await expect(
    generalUpload.getByRole("checkbox", { name: "Privileged" }),
  ).toHaveCount(0);
  await generalUpload.getByRole("button", { name: "Cancel" }).click();
  for (const target of [privateHistory, privateVersion, "/record/directory"]) {
    await page.goto(target);
    await expect(
      page.getByRole("heading", { name: "Page unavailable" }),
    ).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);
  }

  const source = pdf(["Fictional unauthorized private upload"]);
  try {
    const status = await page.evaluate(
      async (input) => {
        const response = await fetch("/api/vault/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        await response.body?.cancel();
        return response.status;
      },
      {
        mode: "create",
        expectedCompanyId: companyId,
        expectedUserId: member.id,
        documentId: randomUUID(),
        versionId: randomUUID(),
        workspaceScope: "legal",
        folder: "contracts",
        title: "Fictional unauthorized material",
        privileged: true,
        contentBase64: source.toString("base64"),
      },
    );
    expect(status).toBe(403);
  } finally {
    source.fill(0);
  }
});
