import type { Page, Route } from "@playwright/test";
import { z } from "zod";
import { pdf } from "../../worker/src/documents/conversion-fixtures";
import { expect, signIn, test } from "./auth.fixture";

async function upload(
  page: Page,
  source: Buffer,
  title?: string,
  privileged = false,
) {
  const label = title ? "Upload document" : "Upload new version";
  await page.getByRole("button", { name: label, exact: true }).press("Enter");
  const dialog = page.getByRole("dialog", { name: label });
  if (title) {
    await dialog.getByLabel("Title").fill(title);
    await dialog.getByLabel("Folder").selectOption("formation");
    if (privileged)
      await dialog.getByLabel("Privileged", { exact: true }).check();
  }
  await dialog.getByLabel("File", { exact: true }).setInputFiles({
    name: "Fictional original.pdf",
    mimeType: "application/pdf",
    buffer: source,
  });
  await dialog.getByRole("button", { name: label, exact: true }).press("Enter");
  await expect(dialog).toBeHidden();
  await expect(versionLink(page, title ? 1 : 2)).toBeVisible();
}

function versionLink(page: Page, version: number) {
  return page.getByRole("link", { name: `Version ${version}`, exact: true });
}

async function edit(page: Page) {
  await page.getByRole("button", { name: "Edit metadata" }).press("Enter");
  const editor = page.getByRole("dialog", { name: "Edit metadata" });
  await expect(editor).toBeVisible();
  return editor;
}

function versionId(path: string) {
  return z.guid().parse(path.split("/").at(-1));
}

test("keyboard metadata edits normalize and clear tags and reject stale revisions and heads", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const companyId = await createCompany("Fictional Metadata Company");
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  const title = "Fictional charter draft";
  const revised = "<em>Fictional charter final</em>";
  const editedTitle = `  ${revised}\n`;
  const source = pdf(["Fictional metadata original"]);
  const replacement = pdf(["Fictional metadata second version"]);
  const stalePage = await page.context().newPage();
  try {
    await signIn(page, member);
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/vault");
    await upload(page, source, title);
    const history = page.url();
    const documentId = versionId(history);
    const first = versionId(
      (await versionLink(page, 1).getAttribute("href")) ?? "",
    );
    await stalePage.goto(history);
    const staleRevision = await edit(stalePage);
    await staleRevision.getByLabel("Title").fill("Fictional concurrent title");

    const editor = await edit(page);
    const titleField = editor.getByLabel("Title", { exact: true });
    const folder = editor.getByLabel("Folder", { exact: true });
    const tags = editor.getByLabel("Tags", { exact: true });
    const save = editor.getByRole("button", { name: "Save changes" });
    await expect(titleField).toBeFocused();
    await titleField.press("Tab");
    await expect(folder).toBeFocused();
    await folder.press("Tab");
    await expect(tags).toBeFocused();
    await expect(editor.getByLabel("Workspace")).toHaveCount(0);
    await expect(editor.getByRole("checkbox")).toHaveCount(0);
    expect(
      await editor.evaluate(
        (dialog) => dialog.scrollWidth - dialog.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);

    await titleField.fill(editedTitle);
    await folder.selectOption("contracts");
    await tags.fill("SIGNED\n signed ");
    await save.press("Enter");
    await expect(editor.getByRole("alert")).toHaveText(/Use distinct tags/);
    await expect(tags).toBeFocused();
    await expect(tags).toHaveAttribute("aria-invalid", "true");
    await expect(tags).toHaveValue("SIGNED\n signed ");
    await tags.fill("SIGNED\n  Board   2026 ");
    await save.press("Enter");
    await expect(editor.getByRole("status")).toHaveText("Changes saved.");
    await editor.getByRole("button", { name: "Done" }).press("Enter");
    await expect(
      page.getByRole("button", { name: "Edit metadata" }),
    ).toBeFocused();
    await expect(
      page.getByRole("heading", { name: revised, exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Contracts", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("list", { name: "Tags" }).getByRole("listitem"),
    ).toHaveText(["board 2026", "signed"]);

    await staleRevision
      .getByRole("button", { name: "Save changes" })
      .press("Enter");
    await expect(staleRevision.getByRole("alert")).toHaveText(
      /metadata or current version changed/,
    );
    await expect(
      staleRevision.getByRole("button", { name: "Save changes" }),
    ).toHaveCount(0);
    await staleRevision
      .getByRole("button", { name: "Reload document" })
      .press("Enter");
    await expect(
      stalePage.getByRole("heading", { name: revised, exact: true }),
    ).toBeVisible();

    const clearing = await edit(page);
    await expect(clearing.getByLabel("Title", { exact: true })).toHaveValue(
      editedTitle,
    );
    await expect(clearing.getByLabel("Tags", { exact: true })).toHaveValue(
      "board 2026\nsigned",
    );
    await clearing.getByLabel("Tags", { exact: true }).fill("");
    await clearing.getByRole("button", { name: "Save changes" }).press("Enter");
    await expect(clearing.getByRole("status")).toHaveText("Changes saved.");
    await clearing.getByRole("button", { name: "Done" }).press("Enter");
    await expect(page.getByRole("list", { name: "Tags" })).toHaveCount(0);

    await stalePage.reload();
    const staleHead = await edit(stalePage);
    await staleHead
      .getByLabel("Title", { exact: true })
      .fill("Fictional stale head title");
    await upload(page, replacement);
    await staleHead
      .getByRole("button", { name: "Save changes" })
      .press("Enter");
    await expect(staleHead.getByRole("alert")).toHaveText(
      /metadata or current version changed/,
    );
    await expect(
      staleHead.getByRole("button", { name: "Save changes" }),
    ).toHaveCount(0);
    expect(
      authEnvironment.query(`
      select count(*) from public.events
      where company_id = '${companyId}' and created_by = '${member.id}'
        and kind = 'vault.document.metadata_edited' and workspace_scope = 'record' and not privileged
        and payload ->> 'record_id' = '${documentId}'
        and payload #>> '{source,document_version_id}' = '${first}';
    `),
    ).toBe("2");
    expect(
      authEnvironment.query(`
      select metadata_revision from public.documents
      where company_id = '${companyId}' and id = '${documentId}'
        and title = '  <em>Fictional charter final</em>' || chr(10);
    `),
    ).toBe("3");

    const unconfirmed = await edit(page);
    const committed = "Fictional title with an unconfirmed receipt";
    await unconfirmed.getByLabel("Title", { exact: true }).fill(committed);
    let dispatched = 0;
    const loseResponse = async (route: Route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      dispatched++;
      try {
        const response = await route.fetch({ maxRedirects: 0 });
        await response.dispose();
        await route.fulfill({ status: 503 });
      } catch {
        throw new Error("Could not replace the fictional save receipt.");
      }
    };
    await page.route(history, loseResponse);
    try {
      await unconfirmed
        .getByRole("button", { name: "Save changes" })
        .press("Enter");
      await expect(unconfirmed.getByRole("alert")).toHaveText(
        /save could not be confirmed/,
      );
      await unconfirmed
        .getByRole("button", { name: "Dismiss", exact: true })
        .press("Enter");
      const reopened = await edit(page);
      await expect(
        reopened.getByRole("button", { name: "Save changes" }),
      ).toHaveCount(0);
      await reopened
        .getByRole("button", { name: "Reload document" })
        .press("Enter");
      await expect(
        page.getByRole("heading", { name: committed, exact: true }),
      ).toBeVisible();
      expect(dispatched).toBe(1);
    } finally {
      await page.unroute(history, loseResponse);
    }
  } finally {
    source.fill(0);
    replacement.fill(0);
    await stalePage.close();
  }
});

async function readOriginal(page: Page, selected: string, expected?: Buffer) {
  const endpoint = "**/api/vault/download";
  const replies: { status: number; matches: boolean }[] = [];
  const intercept = async (route: Route) => {
    try {
      const response = await route.fetch({ maxRedirects: 0 });
      try {
        const status = response.status();
        const headers = response.headers();
        const body = await response.body();
        try {
          const matches =
            headers["cache-control"] === "no-store" &&
            headers["x-content-type-options"] === "nosniff" &&
            (expected
              ? body.equals(expected) &&
                headers["content-type"] === "application/octet-stream" &&
                headers["content-disposition"] ===
                  `attachment; filename="document-${selected}.bin"`
              : body.toString() === "The file is unavailable." &&
                headers["content-disposition"] === undefined);
          replies.push({ status, matches });
        } finally {
          body.fill(0);
        }
      } finally {
        await response.dispose();
      }
      // Keep original bytes out of Playwright's download directory.
      await route.fulfill({ status: 204 });
    } catch {
      throw new Error(
        "Could not verify the fictional original through the download form.",
      );
    }
  };
  await page.route(endpoint, intercept);
  try {
    await page
      .getByRole("button", { name: "Download original" })
      .press("Enter");
    await expect.poll(() => replies.length).toBe(1);
    expect(replies).toEqual([{ status: expected ? 200 : 404, matches: true }]);
  } finally {
    await page.unroute(endpoint, intercept);
  }
}

test("exact current and historical originals are audited and both controls recheck privilege", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const companyId = await createCompany(
    "Fictional Archived Agreements Company",
  );
  const counsel = await createUser({
    companyId,
    role: "counsel",
    workspaceScopes: ["legal"],
  });
  const title = "Fictional private draft <draft>/";
  const original = pdf(["Fictional earlier agreement"]);
  const replacement = pdf(["Fictional signed replacement agreement"]);
  const editorPage = await page.context().newPage();

  try {
    await signIn(page, counsel);
    await page.goto("/legal/vault");
    await upload(page, original, title, true);
    const history = page.url();
    const documentId = versionId(history);
    await upload(page, replacement);
    await versionLink(page, 2).press("Enter");
    await expect(
      page.getByRole("heading", { name: "Version 2", exact: true }),
    ).toBeVisible();
    const current = versionId(page.url());
    await readOriginal(page, current, replacement);
    await page
      .getByRole("link", { name: "Back to version history" })
      .press("Enter");
    await versionLink(page, 1).press("Enter");
    await expect(
      page.getByRole("heading", { name: "Version 1", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Historical", { exact: true })).toBeVisible();
    const historical = versionId(page.url());
    await readOriginal(page, historical, original);

    await editorPage.goto(history);
    const editor = await edit(editorPage);
    await expect(
      editorPage.getByText("Privileged", { exact: true }),
    ).toBeAttached();
    await editor
      .getByLabel("Title", { exact: true })
      .fill("Fictional revoked edit");
    authEnvironment.query(`
      update public.memberships set role = 'member'
      where company_id = '${companyId}' and user_id = '${counsel.id}';
    `);
    await editor.getByRole("button", { name: "Save changes" }).press("Enter");
    await expect(editor.getByRole("alert")).toHaveText(
      "This document is unavailable for editing.",
    );
    await expect(
      editor.getByRole("button", { name: "Save changes" }),
    ).toHaveCount(0);

    await readOriginal(page, historical);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Page unavailable" }),
    ).toBeVisible();
    await expect(page.getByText(title, { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Download original" }),
    ).toHaveCount(0);

    expect(
      authEnvironment
        .query(
          `
      select coalesce(jsonb_agg(details ->> 'document_version_id' order by details ->> 'document_version_id'), '[]')
      from public.audit_log
      where company_id = '${companyId}' and created_by = '${counsel.id}'
        and action = 'vault.document.read' and resource_type = 'document' and resource_id = '${documentId}'
        and details in (
          jsonb_build_object('purpose', 'download', 'document_version_id', '${current}'),
          jsonb_build_object('purpose', 'download', 'document_version_id', '${historical}')
        );
    `,
        )
        .replaceAll(" ", ""),
    ).toBe(JSON.stringify([current, historical].sort()));
    expect(
      authEnvironment.query(`
      select count(*) from public.audit_log
      where company_id = '${companyId}' and resource_id = '${documentId}' and action = 'vault.document.read';
    `),
    ).toBe("2");
  } finally {
    original.fill(0);
    replacement.fill(0);
    await editorPage.close();
  }
});
