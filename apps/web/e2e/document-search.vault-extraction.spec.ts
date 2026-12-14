import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { pdf } from "../../worker/src/documents/conversion-fixtures";
import {
  lumenAgreementSearchPhrase,
  lumenPrivilegedMemoSearchMarker,
} from "../../worker/src/documents/lumen-agreement-fixture";
import { expect, signIn } from "./auth.fixture";
import {
  test,
  uploadLumenAgreement,
  uploadLumenPrivilegedMemo,
} from "./extraction.fixture";
import { openFixtureWorker } from "./vault-worker.fixture";
import { vaultPath, vaultReviewPath } from "../lib/vault/paths";

const searchEndpoint = "/api/vault/search";
const terms = (page: Page) =>
  page.getByRole("searchbox", { name: "Search terms" });
const status = (page: Page) => page.getByRole("status");
const more = (page: Page) =>
  page.getByRole("button", { name: "Search more documents" });
const matches = (page: Page) =>
  page.getByRole("list", { name: "Document matches" });
const isSearchResponse = (response: { url(): string }) =>
  new URL(response.url()).pathname === searchEndpoint;

async function submit(page: Page, query: string) {
  await terms(page).fill(query);
  await terms(page).press("Enter");
}

async function finishSearch(page: Page, query: string) {
  const first = page.waitForResponse(isSearchResponse);
  await submit(page, query);
  expect((await first).status()).toBe(200);
  await expect(status(page)).toHaveText(
    /More documents remain\.|Search complete\.|No matching documents\./u,
  );
  while (await more(page).isVisible()) {
    const next = page.waitForResponse(isSearchResponse);
    await more(page).press("Enter");
    expect((await next).status()).toBe(200);
    await expect(status(page)).toHaveText(
      /More documents remain\.|Search complete\.|No matching documents\./u,
    );
  }
}

test("searches real extracted text, excludes a same-term privileged memo even for an administrator and opens the cited page with the keyboard", async ({
  page,
  browser,
  createUser,
  authEnvironment,
  extraction,
}) => {
  const { companyId } = extraction;
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  const counsel = await createUser({
    companyId,
    role: "counsel",
    workspaceScopes: ["legal"],
  });
  const original = await uploadLumenAgreement(admin, companyId);
  const head = await uploadLumenAgreement(admin, companyId, 2, original);
  const memo = await uploadLumenPrivilegedMemo(counsel, companyId);
  await extraction.waitForExtraction(head);

  await signIn(page, admin);
  await page.goto("/vault");
  await page.getByRole("link", { name: "Search vault" }).press("Enter");
  await expect(page).toHaveURL("/search");
  const privilegedTitle = "Fictional Lumen Labs privileged memo";
  const firstPage = vaultReviewPath("record", head, 1);
  const requestedPaths: string[] = [];
  page.on("request", (request) => {
    requestedPaths.push(new URL(request.url()).pathname);
  });
  await finishSearch(page, lumenAgreementSearchPhrase);
  await expect(matches(page).locator(`a[href="${firstPage}"]`)).toBeVisible();
  await expect(
    matches(page).locator(`a[href="${firstPage}"]`).locator(".."),
  ).toContainText("Indigo Lantern Calibration Co.");
  await expect(matches(page)).not.toContainText(privilegedTitle);
  await expect(
    matches(page).locator(`a[href*="${original.versionId}"]`),
  ).toHaveCount(0);
  await expect(
    matches(page).locator(`a[href*="${memo.documentId}"]`),
  ).toHaveCount(0);
  await expect(page).toHaveURL("/search");

  await finishSearch(page, lumenPrivilegedMemoSearchMarker);
  await expect(status(page)).toHaveText("No matching documents.");
  await expect(matches(page)).toHaveCount(0);
  await expect(more(page)).toHaveCount(0);

  await finishSearch(page, "Delaware");
  const citedPage = vaultReviewPath("record", head, 2);
  const result = matches(page).locator(`a[href="${citedPage}"]`);
  await expect(result).toContainText("Page 2");
  await expect(result.locator("..")).toContainText("Delaware");
  expect(requestedPaths).not.toContain(vaultPath("record", head));
  await result.press("Enter");
  await expect(page).toHaveURL(citedPage);
  await expect(
    page.getByRole("region", { name: "Page 2", exact: true }),
  ).toContainText("Governing Law: Delaware");

  const scoped = await browser.newPage();
  try {
    await signIn(scoped, counsel);
    await scoped.getByRole("link", { name: "Search documents" }).press("Enter");
    await expect(scoped).toHaveURL("/search");
    await finishSearch(scoped, lumenAgreementSearchPhrase);
    await expect(status(scoped)).toHaveText("No matching documents.");
    await expect(matches(scoped)).toHaveCount(0);
  } finally {
    await scoped.close();
  }
  expect(
    authEnvironment.query(`
    select count(*) from public.audit_log where company_id = '${companyId}'
      and details ->> 'purpose' = 'search' and resource_id = '${memo.documentId}';
  `),
  ).toBe("0");
});

test("finds a semantic-only paraphrase in worker-extracted text", async ({
  page,
  createUser,
  extraction,
}) => {
  const { companyId } = extraction;
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  const documentId = randomUUID();
  const versionId = randomUUID();
  const target = { companyId, documentId, versionId };
  const title = "Fictional conversion limits";
  const content = "This note sets the conversion price ceiling.";
  const source = pdf([content]);
  try {
    const upload = await openFixtureWorker(member);
    const receipt = await upload(companyId, "upload", {
      mode: "create",
      documentId,
      versionId,
      contentBase64: source.toString("base64"),
      title,
      folder: "equity",
      workspaceScope: "equity",
      privileged: false,
    });
    await receipt.body?.cancel();
    expect(receipt.status).toBe(200);
  } finally {
    source.fill(0);
  }
  await extraction.waitForExtraction(target);
  await signIn(page, member);
  await page.goto("/search");
  await finishSearch(page, "valuation cap");
  await expect(matches(page)).toContainText(content);
  await expect(
    matches(page).getByRole("link", { name: `${title} · Page 1` }),
  ).toHaveAttribute("href", vaultReviewPath("equity", target, 1));
});

test("announces loading, keeps an empty continuation and ranks results across loaded windows", async ({
  page,
  createCompany,
  createUser,
}) => {
  const companyId = await createCompany("Fictional ranked-window test company");
  const user = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  await signIn(page, user);
  await page.goto("/search");

  const query = "fictional calibration";
  const cursor = randomUUID();
  const secondCursor = randomUUID();
  const later = "<b>Later result</b>";
  const earlier = "Earlier result";
  const snippet = "<b>Escaped snippet</b>";
  function hit(title: string, score: number) {
    const source = {
      documentId: randomUUID(),
      versionId: randomUUID(),
      page: 2,
      start: 0,
      end: snippet.length,
    };
    return {
      title,
      score,
      snippet,
      snippetStart: 0,
      source,
      href: vaultPath("record", source),
    };
  }
  const windows = [
    { nextAfterDocumentId: cursor, results: [] },
    { nextAfterDocumentId: secondCursor, results: [hit(earlier, 0.5)] },
    { nextAfterDocumentId: null, results: [hit(later, 1)] },
  ];
  const sent: {
    path: string;
    method: string;
    query: string;
    cursor: string | null;
  }[] = [];
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**${searchEndpoint}*`, async (route) => {
    const request = route.request();
    const input = request.postDataJSON() as {
      query: string;
      afterDocumentId: string | null;
    };
    sent.push({
      path: new URL(request.url()).search,
      method: request.method(),
      query: input.query,
      cursor: input.afterDocumentId,
    });
    if (sent.length === 1) await held;
    await route.fulfill({ json: windows[sent.length - 1] });
  });

  try {
    await submit(page, query);
    await expect(status(page)).toHaveText("Searching documents…");
    await expect(
      page.getByRole("button", { name: "Search", exact: true }),
    ).toBeDisabled();
  } finally {
    release();
  }
  await expect(status(page)).toHaveText(
    "No matches so far. More documents remain.",
  );
  await more(page).press("Enter");
  await expect(status(page)).toHaveText(
    "1 match so far. More documents remain.",
  );
  await expect(more(page)).toBeFocused();
  await more(page).press("Enter");
  await expect(status(page)).toHaveText("2 matches. Search complete.");
  await expect(status(page)).toBeFocused();
  await expect(matches(page).getByRole("link")).toHaveText([
    `${later} · Page 2`,
    `${earlier} · Page 2`,
  ]);
  await expect(matches(page).getByText(snippet, { exact: true })).toHaveCount(
    2,
  );
  await expect(matches(page).locator("b")).toHaveCount(0);
  await expect(more(page)).toHaveCount(0);
  expect(sent).toEqual(
    [null, cursor, secondCursor].map((cursor) => ({
      path: "",
      method: "POST",
      query,
      cursor,
    })),
  );
  await expect(page).toHaveURL("/search");
});

test("shows invalid input and live access denial separately, and protects the native POST fallback", async ({
  page,
  browser,
  context,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const companyId = await createCompany("Fictional denied-search test company");
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  await page.goto("/search");
  await expect(page).toHaveURL("/sign-in");
  await signIn(page, member);
  await page.goto("/search");

  let response = page.waitForResponse(isSearchResponse);
  await submit(page, "??!");
  const invalid = await response;
  expect(invalid.status()).toBe(400);
  expect(invalid.headers()["cache-control"]).toBe("no-store");
  await expect(
    page.getByRole("alert").filter({
      hasText: "Enter a search with at least one word",
    }),
  ).toBeVisible();
  await expect(terms(page)).toHaveAttribute("aria-invalid", "true");

  const native = await browser.newContext({
    javaScriptEnabled: false,
    storageState: await context.storageState(),
  });
  try {
    const unhydrated = await native.newPage();
    await unhydrated.goto("/search");
    const fallback = unhydrated.waitForRequest(
      (request) => new URL(request.url()).pathname === searchEndpoint,
    );
    await submit(unhydrated, "private fictional phrase");
    const request = await fallback;
    expect(request.method()).toBe("POST");
    expect(new URL(request.url()).search).toBe("");
    await expect(
      unhydrated.getByText("Search requires JavaScript."),
    ).toBeVisible();
    await unhydrated
      .getByRole("link", { name: "Return to search" })
      .press("Enter");
    await expect(unhydrated).toHaveURL("/search");
  } finally {
    await native.close();
  }

  authEnvironment.query(`
    delete from public.memberships where company_id = '${companyId}' and user_id = '${member.id}';
  `);
  response = page.waitForResponse(isSearchResponse);
  await submit(page, "private fictional phrase");
  expect((await response).status()).toBe(403);
  await expect(
    page.getByRole("alert").filter({
      hasText: "Your current access does not allow this search.",
    }),
  ).toBeVisible();
  await expect(matches(page)).toHaveCount(0);
});
