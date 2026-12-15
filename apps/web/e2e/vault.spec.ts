import { randomUUID } from "node:crypto";
import type { WorkspaceScope } from "@opencharter/core";
import type { VaultFolder } from "../lib/vault/paths";
import { expect, signIn, test } from "./auth.fixture";

const escapedTitle = `<img src="/fictional" onerror="alert(1)">${"F".repeat(120)}`;
const maxLengthTag = "w".repeat(48);
const sharedTitle = "Fictional shared agreement";
const privilegedTitle = "Fictional privileged opinion";

function quote(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
}

function documentFixture({
  companyId,
  userId,
  scope,
  folder,
  title,
  privileged = false,
  versionCount = 1,
}: {
  companyId: string;
  userId: string;
  scope: WorkspaceScope;
  folder: VaultFolder;
  title: string;
  privileged?: boolean;
  versionCount?: number;
}) {
  const id = randomUUID();
  const versions = Array.from({ length: versionCount }, () => randomUUID());
  const sql = `
    insert into public.company_keys (company_id, wrapped_key) values (
      '${companyId}', jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
        'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
    ) on conflict (company_id) do nothing;
    insert into public.documents (id, company_id, title, folder, workspace_scope, privileged, created_by, created_at)
    values ('${id}', '${companyId}', ${quote(title)}, '${folder}', '${scope}', ${privileged}, '${userId}',
      '2026-12-11T00:00:00.123456Z');
    insert into public.document_versions (
      id, company_id, document_id, version_number, media_type, size_bytes,
      content_sha256, encrypted_payload, created_by
    ) values ${versions
      .map(
        (version, index) => `(
      '${version}', '${companyId}', '${id}', ${index + 1}, 'application/pdf', 0, repeat('0', 64),
      jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22)),
      '${userId}'
    )`,
      )
      .join(",")};
  `;
  return { id, versions, sql };
}

test("a Record catalog and its immutable versions page with a keyboard at compact width", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const [companyId, foreignCompany] = [
    await createCompany("Fictional Compact Vault Company"),
    await createCompany("Fictional Alternate Vault Company"),
  ].sort();
  const user = await createUser(
    { companyId, role: "member", workspaceScopes: ["record"] },
    { companyId: foreignCompany, role: "admin", workspaceScopes: [] },
  );
  const sample = {
    companyId,
    userId: user.id,
    scope: "record",
    folder: "formation",
  } as const;
  const document = documentFixture({
    ...sample,
    title: escapedTitle,
    versionCount: 22,
  });
  const other = documentFixture({
    ...sample,
    folder: "contracts",
    title: sharedTitle,
  });
  const foreign = documentFixture({
    ...sample,
    companyId: foreignCompany,
    title: "Fictional alternate draft",
  });
  const titles = Array.from(
    { length: 21 },
    (_, index) => `Fictional charter ${index + 1}`,
  );
  authEnvironment.query(`
    begin;
    ${document.sql}
    ${other.sql}
    ${foreign.sql}
    ${titles.map((title) => documentFixture({ ...sample, title }).sql).join("\n")}
    insert into public.document_tags (company_id, document_id, tag, tag_slot, created_by)
    values
      ('${companyId}', '${document.id}', 'board approved', 1, '${user.id}'),
      ('${companyId}', '${document.id}', ${quote(maxLengthTag)}, 2, '${user.id}');
    commit;
  `);

  const historyPath = `/vault/${document.id}`;
  const versionPath = `${historyPath}/versions/${document.versions[0]}`;
  await page.goto(versionPath);
  await expect(page).toHaveURL("/sign-in");
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, user);
  await page.goto("/record");
  await page.getByRole("button", { name: "Agent", exact: true }).press("Enter");
  await page.getByRole("link", { name: "Open vault" }).press("Enter");
  await expect(
    page.getByRole("heading", { name: "Agent activity" }),
  ).toBeVisible();
  const folders = page.getByRole("navigation", { name: "Folders" });
  const formation = folders.getByRole("link", { name: "Formation" });
  await formation.press("Enter");
  await expect(formation).toHaveAttribute("aria-current", "page");
  const sources = page.getByRole("list", { name: "Documents" });
  const visibleDocuments = sources.getByRole("link");
  await expect(visibleDocuments).toHaveCount(20);
  const firstPage = await visibleDocuments.allTextContents();
  await page.getByRole("link", { name: "Next page" }).press("Enter");
  await expect(visibleDocuments).toHaveCount(2);
  expect(
    [...firstPage, ...(await visibleDocuments.allTextContents())].sort(),
  ).toEqual([...titles, escapedTitle].sort());
  await expect(page.getByRole("link", { name: "First page" })).toHaveAttribute(
    "href",
    "/vault?folder=formation",
  );
  await expect(page.getByRole("link", { name: "Next page" })).toHaveCount(0);

  const titleLink = sources.getByRole("link", { name: escapedTitle });
  if (firstPage.includes(escapedTitle)) {
    await page.getByRole("link", { name: "First page" }).press("Enter");
  }
  const longTag = page.getByText(maxLengthTag, { exact: true });
  await expect(page.getByText("board approved")).toBeVisible();
  await expect(longTag).toBeVisible();
  expect(
    await page.evaluate(() => window.document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await expect(titleLink).toHaveAttribute("href", historyPath);
  await expect(page.locator('img[src="/fictional"]')).toHaveCount(0);
  await titleLink.press("Enter");
  await expect(page.getByRole("heading", { name: escapedTitle })).toBeVisible();
  await expect(longTag).toBeVisible();
  expect(
    await page.evaluate(() => window.document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  const history = page.getByRole("region", { name: "Version history" });
  await expect(
    history.getByRole("link", { name: "Version 22", exact: true }),
  ).toBeVisible();
  await expect(history.getByText("Current")).toBeVisible();
  await expect(history.getByRole("listitem")).toHaveCount(20);
  await page.getByRole("link", { name: "Next page" }).press("Enter");
  await expect(history.getByRole("listitem")).toHaveCount(2);
  const exact = history.getByRole("link", { name: "Version 1", exact: true });
  await expect(exact).toHaveAttribute("href", versionPath);
  await exact.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Version 1", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Historical", { exact: true })).toBeVisible();
  await expect(page.getByText("application/pdf")).toBeVisible();
  await expect(longTag).toBeVisible();
  expect(
    await page.evaluate(() => window.document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await page
    .getByRole("link", { name: "Back to version history" })
    .press("Enter");
  await expect(history).toBeVisible();

  for (const href of [
    `/vault/${other.id}/versions/${document.versions[0]}`,
    `/vault/${foreign.id}`,
    `/vault/${foreign.id}/versions/${foreign.versions[0]}`,
    `/legal/vault/${document.id}`,
  ]) {
    await page.goto(href);
    await expect(
      page.getByRole("heading", { name: "Page unavailable" }),
    ).toBeVisible();
    await expect(page.getByText(escapedTitle)).toHaveCount(0);
  }

  const malformedCursor = new URLSearchParams({
    after: `2026-12-11T00:00:00Z~${document.id}~abcdef`,
  });
  for (const href of [
    "/vault?folder=formation&folder=contracts",
    `/vault?${malformedCursor}`,
  ]) {
    await page.goto(href);
    await expect(
      page.getByRole("heading", { name: "Invalid vault URL" }),
    ).toBeVisible();
  }
  await page.goto("/vault?folder=tax");
  await expect(
    page.getByRole("heading", { name: "No documents" }),
  ).toBeVisible();

  await page.goto(versionPath);
  await expect(page.getByText("Historical", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/sign-in");
  const otherUser = await createUser({
    companyId: foreignCompany,
    role: "member",
    workspaceScopes: ["record"],
  });
  await signIn(page, otherUser);
  await page.goto(versionPath);
  await expect(
    page.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();
  await expect(page.getByText(escapedTitle)).toHaveCount(0);
});

test("Legal and Compliance entries show only the scope and privilege allowed by membership", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const companyId = await createCompany("Fictional Scoped Vault Company");
  const counsel = await createUser({
    companyId,
    role: "counsel",
    workspaceScopes: ["legal"],
  });
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["legal"],
  });
  const finance = await createUser({
    companyId,
    role: "finance",
    workspaceScopes: ["compliance"],
  });
  const base = {
    companyId,
    userId: counsel.id,
    scope: "legal",
    folder: "contracts",
  } as const;
  const shared = documentFixture({ ...base, title: sharedTitle });
  const privileged = documentFixture({
    ...base,
    title: privilegedTitle,
    privileged: true,
  });
  const compliance = documentFixture({
    ...base,
    scope: "compliance",
    folder: "tax",
    title: "Fictional fee receipt",
  });
  authEnvironment.query(
    `begin; ${shared.sql} ${privileged.sql} ${compliance.sql} commit;`,
  );

  const privateVersion = `/legal/vault/${privileged.id}/versions/${privileged.versions[0]}`;
  await signIn(page, counsel);
  await page.goto("/legal");
  await page
    .getByRole("link", { name: "Open vault", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Legal documents" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: sharedTitle })).toBeVisible();
  await expect(page.getByText("Privileged", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: privilegedTitle }).click();
  await expect(
    page.getByRole("link", { name: "Version 1", exact: true }),
  ).toHaveAttribute("href", privateVersion);
  await page.getByRole("link", { name: "Version 1", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: privilegedTitle }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/sign-in");

  await signIn(page, member);
  const listing = await page.goto("/legal/vault");
  await expect(page.getByRole("link", { name: sharedTitle })).toBeVisible();
  await expect(page.getByText(privilegedTitle)).toHaveCount(0);
  expect(await listing?.text()).not.toContain(privileged.id);
  for (const denied of [
    privateVersion,
    `/legal/vault/${privileged.id}`,
    "/vault",
    "/compliance/vault",
  ]) {
    await page.goto(denied);
    await expect(
      page.getByRole("heading", { name: "Page unavailable" }),
    ).toBeVisible();
    await expect(page.getByText(privilegedTitle)).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/sign-in");

  await signIn(page, finance);
  await page.goto("/compliance");
  await page
    .getByRole("link", { name: "Open vault", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Compliance documents" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Fictional fee receipt" }),
  ).toBeVisible();
  await expect(page.getByText(sharedTitle)).toHaveCount(0);
  await page.goto("/legal/vault");
  await expect(
    page.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();
});
