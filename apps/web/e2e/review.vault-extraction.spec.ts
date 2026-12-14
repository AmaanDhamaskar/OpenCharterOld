import type { Locator, Page } from "@playwright/test";
import { z } from "zod";
import {
  lumenAgreementExpectations,
  lumenPrivilegedMemoSearchMarker,
} from "../../worker/src/documents/lumen-agreement-fixture";
import { vaultPath, vaultReviewPath } from "../lib/vault/paths";
import { expect, signIn } from "./auth.fixture";
import {
  test,
  uploadAgreementWithBlankPage,
  uploadLumenAgreement,
  uploadLumenPrivilegedMemo,
} from "./extraction.fixture";

type Term = (typeof lumenAgreementExpectations)[1][number];

function proposal(page: Page, term: { value: string }) {
  return page.getByRole("article").filter({
    has: page.getByText(term.value, { exact: true }),
  });
}

async function verifySource(page: Page, card: Locator, term: Term) {
  const label = `Show source on page ${term.page}`;
  const sourceButton = card.getByRole("button", {
    name: new RegExp(`^${label} for .+$`, "u"),
  });
  await expect(sourceButton).toHaveText(label);
  await sourceButton.press("Enter");
  const region = page.getByRole("region", {
    name: `Page ${term.page}`,
    exact: true,
  });
  const mark = region.locator("mark");
  await expect(mark).toHaveCount(1);
  await expect(mark).toBeFocused();
  await expect(mark).toHaveText(term.quote);
  const { text, start, end } = await mark.evaluate((highlight) => {
    const start = highlight.previousSibling?.textContent?.length ?? 0;
    return {
      text: highlight.parentElement?.textContent ?? "",
      start,
      end: start + (highlight.textContent?.length ?? 0),
    };
  });
  let expectedStart = -1;
  for (let occurrence = 0; occurrence < term.occurrence; occurrence++) {
    expectedStart = text.indexOf(term.quote, expectedStart + 1);
    expect(expectedStart).toBeGreaterThanOrEqual(0);
  }
  expect(start).toBe(expectedStart);
  expect(end).toBe(expectedStart + term.quote.length);
  return text;
}

async function openConfirmation(card: Locator, action: "Accept" | "Dismiss") {
  await card.getByRole("button", { name: action, exact: true }).press("Enter");
  const confirmation = card.getByRole("group", {
    name: `${action} suggestion?`,
  });
  await expect(
    confirmation.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  return confirmation;
}

function holdResponse() {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { pending, release };
}

test("accepts every term on the signed agreement and reloads its exact recorded evidence", async ({
  page,
  createUser,
  authEnvironment,
  extraction,
}) => {
  const { companyId } = extraction;
  const reviewer = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  const target = await uploadLumenAgreement(reviewer, companyId);
  const { documentId, versionId } = target;
  const versionPath = vaultPath("record", target);
  const terms = lumenAgreementExpectations[1];
  await extraction.waitForExtraction(target);
  await signIn(page, reviewer);
  await page.setViewportSize({ width: 360, height: 740 });

  await page.goto(vaultPath("record", { documentId }));
  const version = page.getByRole("link", { name: "Version 1", exact: true });
  await expect(version).toHaveAttribute("href", versionPath);
  await version.focus();
  expect(
    authEnvironment.query(`
    select count(*) from public.audit_log
    where company_id = '${companyId}' and resource_id = '${documentId}'
      and details ->> 'purpose' = 'review';
  `),
  ).toBe("0");
  await version.press("Enter");
  await expect(
    page.getByRole("button", { name: "Download original" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Page 1", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(terms.length);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);

  await page
    .getByRole("button", { name: "Next page", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("region", { name: "Page 2", exact: true }),
  ).toContainText("Simulated signatures");
  await page
    .getByRole("button", { name: "Previous page", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("region", { name: "Page 1", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("searchbox", { name: "Search this page" })
    .fill("fictional local search");
  await expect(page.getByText("No matches on this page.")).toBeVisible();
  expect(page.url()).not.toContain("?");

  for (const term of terms) {
    const card = proposal(page, term);
    const text = await verifySource(page, card, term);
    if (term.field === "noticePeriod")
      expect(text).toContain("Delivery example");
    if (term.field === "executionDate")
      expect(text).toContain("/s/ Elin Raymere");
    const confirmation = await openConfirmation(card, "Accept");
    await confirmation
      .getByRole("button", { name: "Confirm acceptance" })
      .press("Enter");
    await expect(card.getByText("Accepted", { exact: true })).toBeFocused();
  }

  const reloaded = await page.reload();
  expect(reloaded?.headers()["cache-control"]).toContain("no-store");
  await expect(page.getByText("Accepted", { exact: true })).toHaveCount(
    terms.length,
  );
  for (const term of terms) {
    const card = proposal(page, term);
    await expect(card.locator("dd").last()).toHaveText(term.value);
    await expect(card).toContainText(`Reviewer ${reviewer.id}`);
    await expect(card.locator("time")).toHaveAttribute(
      "datetime",
      /T\d{2}:\d{2}:\d{2}/u,
    );
  }
  const decisionId = z.guid().parse(
    authEnvironment.query(`
    select id from public.document_term_decisions
    where company_id = '${companyId}' and document_id = '${documentId}'
      and document_version_id = '${versionId}' and proposal_index = 4;
  `),
  );
  expect(
    authEnvironment.query(`
    select
      (select count(*) from public.events
        where company_id = '${companyId}' and created_by = '${reviewer.id}'
          and kind = 'vault.document.term_decided' and payload #>> '{after,action}' = 'confirm'
          and payload #>> '{source,document_id}' = '${documentId}'
          and payload #>> '{source,document_version_id}' = '${versionId}'),
      (select count(*) from public.audit_log
        where company_id = '${companyId}' and created_by = '${reviewer.id}'
          and resource_id = '${documentId}' and action = 'vault.document.term_decided'
          and details ->> 'document_version_id' = '${versionId}'),
      (select count(distinct details ->> 'material') from public.audit_log
        where company_id = '${companyId}' and created_by = '${reviewer.id}'
          and resource_id = '${documentId}' and action = 'vault.document.read'
          and details ->> 'document_version_id' = '${versionId}' and details ->> 'purpose' = 'review');
  `),
  ).toBe(`${terms.length}|${terms.length}|3`);

  await page.goto(vaultReviewPath("record", target, 2));
  await expect(
    page.getByRole("region", { name: "Page 2", exact: true }),
  ).toBeVisible();
  await expect(page.locator("mark")).toHaveCount(0);
  await page.goto(vaultReviewPath("record", target, 2, decisionId));
  const mark = page
    .getByRole("region", { name: "Page 2", exact: true })
    .locator("mark");
  await expect(mark).toBeFocused();
  await expect(mark).toHaveText(terms[4].quote);
  expect(
    await mark.evaluate((node) => node.previousSibling?.textContent),
  ).toMatch(/Notice Period: $/u);
  await page.goto(vaultReviewPath("record", target, 1, decisionId));
  await expect(page.getByText("Decision source unavailable.")).toBeVisible();
  await expect(page.locator("mark")).toHaveCount(0);
  await page.goto(vaultReviewPath("record", target, 256));
  await expect(
    page.getByRole("region", { name: "Document review" }).getByRole("alert"),
  ).toHaveText("Review page unavailable.");
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("records exact corrections and dismissals, recovers a lost acknowledgement and rejects a stale head", async ({
  page,
  createUser,
  authEnvironment,
  extraction,
}) => {
  const { companyId } = extraction;
  const reviewer = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  const original = await uploadLumenAgreement(reviewer, companyId);
  await extraction.waitForExtraction(original);
  await signIn(page, reviewer);
  const term = lumenAgreementExpectations[1][0];
  const card = proposal(page, term);
  await page.goto(vaultPath("record", original));
  const version = page.getByRole("region", { name: "Version 1", exact: true });
  await expect(version.getByText("Current", { exact: true })).toBeVisible();
  const staleButton = card.getByRole("button", { name: "Accept", exact: true });
  const staleConfirmation = await openConfirmation(card, "Accept");

  const current = await uploadLumenAgreement(reviewer, companyId, 2, original);
  await staleConfirmation
    .getByRole("button", { name: "Confirm acceptance" })
    .press("Enter");
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "The version or decision changed." }),
  ).toBeFocused();
  await expect(
    page.getByText("This historical version is read-only."),
  ).toBeVisible();
  await expect(version.getByText("Historical", { exact: true })).toBeVisible();
  await expect(version.getByText("Current", { exact: true })).toHaveCount(0);
  await expect(staleButton).toHaveCount(0);

  await page.reload();
  await expect(version.getByText("Historical", { exact: true })).toBeVisible();
  await expect(
    page.getByText("This historical version is read-only."),
  ).toBeVisible();
  await expect(staleButton).toHaveCount(0);

  await extraction.waitForExtraction(current);
  const versionPath = vaultPath("record", current);
  await page.goto(versionPath);
  const correction = "  <b>Fictional correction</b>  ";
  await card
    .getByRole("button", { name: "Correct", exact: true })
    .press("Enter");
  const field = card.getByRole("textbox", { name: "Replacement value" });
  await expect(field).toBeFocused();
  expect(await field.evaluate((node) => node.closest("form"))).toBeNull();
  await field.fill("   ");
  const save = card.getByRole("button", { name: "Save correction" });
  await save.press("Enter");
  await expect(
    page.getByRole("region", { name: "Document review" }).getByRole("alert"),
  ).toHaveText("Check the replacement value and its format before saving.");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("   ");

  const invalidResponse = holdResponse();
  const matchingPath = (url: URL) => url.pathname === versionPath;
  await page.route(matchingPath, async (route) => {
    if (route.request().method() === "POST") await invalidResponse.pending;
    await route.continue();
  });
  const search = page.getByRole("searchbox", { name: "Search this page" });
  try {
    await save.press("Enter");
    await expect(save).toBeDisabled();
    await search.focus();
    await expect(search).toBeFocused();
  } finally {
    invalidResponse.release();
  }
  await expect(save).toBeEnabled();
  await expect(
    page.getByRole("region", { name: "Document review" }).getByRole("alert"),
  ).toHaveText("Check the replacement value and its format before saving.");
  await expect(search).toBeFocused();
  await page.unroute(matchingPath);
  await field.fill(correction);

  // Lose the first action response after the server has processed the POST.
  // The second POST may only read the recorded outcome.
  let posts = 0;
  await page.route(matchingPath, async (route) => {
    if (route.request().method() === "POST" && ++posts === 1) {
      const response = await route.fetch();
      await response.dispose();
      await route.abort();
    } else {
      await route.continue();
    }
  });
  await save.press("Enter");
  await expect(card.getByText("Corrected", { exact: true })).toBeFocused();
  await expect(
    page.getByText("Decision recorded.", { exact: true }),
  ).toBeVisible();
  expect(posts).toBe(2);
  expect(page.url()).toMatch(new RegExp(`${versionPath}$`, "u"));
  await page.unroute(matchingPath);
  const dismissed = proposal(page, lumenAgreementExpectations[2][3]);
  const dismissButton = dismissed.getByRole("button", {
    name: "Dismiss",
    exact: true,
  });
  const dismissal = await openConfirmation(dismissed, "Dismiss");
  await expect(dismissal).toContainText(
    "Close this suggestion without recording a reviewed value.",
  );
  await page.keyboard.press("Enter");
  await expect(dismissButton).toBeFocused();
  await expect(dismissal).toHaveCount(0);
  await openConfirmation(dismissed, "Dismiss");
  await page.keyboard.press("Tab");
  await expect(
    dismissal.getByRole("button", { name: "Confirm dismissal" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dismissed.getByText("Dismissed", { exact: true })).toBeFocused();

  await page.reload();
  expect(await card.locator("dd").last().textContent()).toBe(correction);
  await expect(card.locator("dd b")).toHaveCount(0);
  await expect(
    dismissed.getByText("Reviewed value", { exact: true }),
  ).toHaveCount(0);
  expect(
    authEnvironment.query(`
    select document_version_id, proposal_index, action, count(*)
    from public.document_term_decisions
    where company_id = '${companyId}' and document_id = '${original.documentId}'
    group by document_version_id, proposal_index, action order by proposal_index;
  `),
  ).toBe(`${current.versionId}|0|correct|1\n${current.versionId}|3|dismiss|1`);

  authEnvironment.query(`
    delete from public.memberships where company_id = '${companyId}' and user_id = '${reviewer.id}';
  `);
  const denied = await openConfirmation(
    proposal(page, lumenAgreementExpectations[2][2]),
    "Accept",
  );
  const deniedRead = holdResponse();
  let deniedPosts = 0;
  await page.route(matchingPath, async (route) => {
    if (route.request().method() === "POST" && ++deniedPosts === 2)
      await deniedRead.pending;
    await route.continue();
  });
  try {
    await denied
      .getByRole("button", { name: "Confirm acceptance" })
      .press("Enter");
    await expect.poll(() => deniedPosts).toBe(2);
    const denial = page.getByRole("alert").filter({
      hasText: "Your current access does not allow this decision.",
    });
    await expect(denial).toBeFocused();
    await search.focus();
    await expect(search).toBeFocused();
  } finally {
    deniedRead.release();
  }
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: /^Document review is unavailable\.$/u }),
  ).toBeFocused();
  await expect(page.getByRole("article")).toHaveCount(0);
  expect(
    authEnvironment.query(`
    select count(*) from public.document_term_decisions
    where company_id = '${companyId}' and document_id = '${original.documentId}';
  `),
  ).toBe("2");
});

test("keeps a same-reviewer stale tab conflict visible while refreshing the earlier decision", async ({
  page,
  context,
  createUser,
  authEnvironment,
  extraction,
}) => {
  const { companyId } = extraction;
  const reviewer = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  const target = await uploadLumenAgreement(reviewer, companyId);
  const path = vaultPath("record", target);
  const term = lumenAgreementExpectations[1][0];
  await extraction.waitForExtraction(target);
  await signIn(page, reviewer);
  const otherTab = await context.newPage();
  await page.goto(path);
  await otherTab.goto(path);
  const staleCard = proposal(page, term);
  const acceptButton = staleCard.getByRole("button", {
    name: "Accept",
    exact: true,
  });
  const staleConfirmation = await openConfirmation(staleCard, "Accept");
  await expect(staleConfirmation).toContainText(
    "Record the suggested value as the reviewed value and close this suggestion.",
  );
  await page.keyboard.press("Enter");
  await expect(acceptButton).toBeFocused();
  await expect(staleConfirmation).toHaveCount(0);
  await openConfirmation(staleCard, "Accept");
  const decisionCount = () =>
    authEnvironment.query(`
    select count(*) from public.document_term_decisions
    where company_id = '${companyId}' and document_version_id = '${target.versionId}';
  `);
  expect(decisionCount()).toBe("0");

  const otherCard = proposal(otherTab, term);
  const firstConfirmation = await openConfirmation(otherCard, "Accept");
  await firstConfirmation
    .getByRole("button", { name: "Confirm acceptance" })
    .press("Enter");
  await expect(otherCard.getByText("Accepted", { exact: true })).toBeFocused();

  await staleConfirmation
    .getByRole("button", { name: "Confirm acceptance" })
    .press("Enter");
  const conflict = page
    .getByRole("region", { name: "Document review" })
    .getByRole("alert");
  await expect(conflict).toHaveText("The version or decision changed.");
  await expect(conflict).toBeFocused();
  await expect(
    page.getByText("Decision recorded.", { exact: true }),
  ).toHaveCount(0);
  await expect(staleCard.getByText("Accepted", { exact: true })).toBeVisible();
  await expect(staleCard).toContainText(`Reviewer ${reviewer.id}`);
  await expect(staleConfirmation).toHaveCount(0);
  expect(decisionCount()).toBe("1");
});

for (const moveDuring of ["write", "read"] as const) {
  test(`preserves focus moved to page search during a delayed decision ${moveDuring}`, async ({
    page,
    createUser,
    extraction,
  }) => {
    const { companyId } = extraction;
    const reviewer = await createUser({
      companyId,
      role: "member",
      workspaceScopes: ["record"],
    });
    const target = await uploadLumenAgreement(reviewer, companyId);
    const path = vaultPath("record", target);
    await extraction.waitForExtraction(target);
    await signIn(page, reviewer);
    await page.goto(path);

    const write = holdResponse();
    const read = holdResponse();
    let posts = 0;
    await page.route(
      (url) => url.pathname === path,
      async (route) => {
        if (route.request().method() === "POST") {
          await (++posts === 1 ? write : read).pending;
        }
        await route.continue();
      },
    );
    const card = proposal(page, lumenAgreementExpectations[1][0]);
    const confirmation = await openConfirmation(card, "Accept");
    const confirm = confirmation.getByRole("button", {
      name: "Confirm acceptance",
    });
    const status = page
      .getByRole("region", { name: "Document review" })
      .locator(':scope > [role="status"]');
    const search = page.getByRole("searchbox", { name: "Search this page" });
    const accepted = card.getByText("Accepted", { exact: true });
    try {
      await confirm.press("Enter");
      await expect.poll(() => posts).toBe(1);
      await expect(status).toHaveText("Recording decision…");
      if (moveDuring === "write") await search.focus();
      write.release();
      await expect.poll(() => posts).toBe(2);
      await expect(accepted).toHaveCount(0);
      if (moveDuring === "read") {
        await expect(confirm).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Shift+Tab");
      }
      await expect(search).toBeFocused();
    } finally {
      write.release();
      read.release();
    }

    await expect(accepted).toBeVisible();
    await expect(status).toHaveText("Decision recorded.");
    await expect(search).toBeFocused();
  });
}

test("keeps Equity provenance readable after a write denial and requires renewed write authority", async ({
  page,
  createUser,
  authEnvironment,
  extraction,
}) => {
  const { companyId } = extraction;
  const reviewer = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  const target = await uploadAgreementWithBlankPage(
    reviewer,
    companyId,
    "equity",
  );
  await extraction.waitForExtraction(target);
  await signIn(page, reviewer);
  const path = vaultPath("equity", target);
  await page.goto(path);

  const recordedTerm = lumenAgreementExpectations[1][0];
  const recorded = proposal(page, recordedTerm);
  const confirmation = await openConfirmation(recorded, "Accept");
  await confirmation
    .getByRole("button", { name: "Confirm acceptance" })
    .press("Enter");
  await expect(recorded.getByText("Accepted", { exact: true })).toBeFocused();
  const suggestion = proposal(page, { value: "2026-03-14" });
  const stale = await openConfirmation(suggestion, "Accept");

  function setRole(role: "finance" | "member") {
    authEnvironment.query(`
      update public.memberships set role = '${role}'
      where company_id = '${companyId}' and user_id = '${reviewer.id}';
    `);
  }
  setRole("finance");
  const review = page.getByRole("region", { name: "Document review" });
  const refresh = review.getByRole("button", { name: "Refresh review" });
  const search = page.getByRole("searchbox", { name: "Search this page" });
  const deniedWrite = holdResponse();
  const matchingPath = (url: URL) => url.pathname === path;
  let posts = 0;
  await page.route(matchingPath, async (route) => {
    if (route.request().method() === "POST" && ++posts === 1)
      await deniedWrite.pending;
    await route.continue();
  });
  try {
    await stale
      .getByRole("button", { name: "Confirm acceptance" })
      .press("Enter");
    await expect.poll(() => posts).toBe(1);
    await search.focus();
    await expect(search).toBeFocused();
  } finally {
    deniedWrite.release();
  }
  const denial = review.getByRole("alert");
  await expect(denial).toHaveText(
    "Your current access does not allow this decision.",
  );
  await expect(refresh).toBeEnabled();
  await expect(search).toBeFocused();
  expect(posts).toBe(2);
  await page.unroute(matchingPath);
  await expect(stale).toHaveCount(0);
  const decisionControls = page.getByRole("button", {
    name: /^(Accept|Correct|Dismiss)$/u,
  });
  await expect(decisionControls).toHaveCount(0);
  await expect(suggestion).toBeVisible();
  await expect(recorded.getByText("Accepted", { exact: true })).toBeVisible();
  await expect(recorded).toContainText(`Reviewer ${reviewer.id}`);
  await verifySource(page, recorded, recordedTerm);
  await expect(decisionControls).toHaveCount(0);
  expect(
    authEnvironment.query(`
      select proposal_index from public.document_term_decisions
      where company_id = '${companyId}' and document_version_id = '${target.versionId}';
    `),
  ).toBe("0");

  setRole("member");
  await expect(decisionControls).toHaveCount(0);
  await refresh.press("Enter");
  await expect(
    suggestion.getByRole("button", { name: "Accept", exact: true }),
  ).toBeEnabled();
  await expect(stale).toHaveCount(0);
  await expect(page).toHaveURL(path);
});

test("recovers focus from a search field disabled by a blank page and preserves a usable focus move", async ({
  page,
  createUser,
  extraction,
}) => {
  const { companyId } = extraction;
  const reviewer = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  const target = await uploadAgreementWithBlankPage(
    reviewer,
    companyId,
    "record",
  );
  const path = vaultPath("record", target);
  await extraction.waitForExtraction(target);
  await signIn(page, reviewer);
  await page.goto(path);

  const firstRead = holdResponse();
  const secondRead = holdResponse();
  let reads = 0;
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().method() === "POST") {
        const pending = ++reads === 1 ? firstRead : secondRead;
        await pending.pending;
      }
      await route.continue();
    },
  );
  const next = page.getByRole("button", { name: "Next page" });
  const search = page.getByRole("searchbox", { name: "Search this page" });
  const refresh = page.getByRole("button", { name: "Refresh review" });
  const review = page.getByRole("region", { name: "Document review" });
  try {
    await next.press("Enter");
    await expect(refresh).toBeDisabled();
    await page.keyboard.press("Tab");
    await expect(search).toBeFocused();
  } finally {
    firstRead.release();
  }
  const blank = page.getByRole("region", { name: "Page 2", exact: true });
  await expect(blank).toHaveText("This page has no extracted text.");
  await expect(search).toBeDisabled();
  await expect(
    review.getByRole("heading", { name: "Document review" }),
  ).toBeFocused();

  try {
    await next.press("Enter");
    await expect(refresh).toBeDisabled();
    await page.keyboard.press("Tab");
    await expect(blank).toBeFocused();
  } finally {
    secondRead.release();
  }
  const third = page.getByRole("region", { name: "Page 3", exact: true });
  await expect(third).toContainText("Effective Date: March 14, 2026");
  await expect(third).toBeFocused();
  await expect(search).toBeEnabled();
  expect(reads).toBe(2);
});

test("highlights a delayed citation without taking focus from the page search", async ({
  page,
  createUser,
  extraction,
}) => {
  const { companyId } = extraction;
  const reviewer = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  const target = await uploadLumenAgreement(reviewer, companyId);
  const path = vaultReviewPath("record", target, 2);
  await extraction.waitForExtraction(target);
  await signIn(page, reviewer);
  await page.goto(path);

  const read = holdResponse();
  let readStarted = false;
  await page.route(
    (url) => url.pathname === vaultPath("record", target),
    async (route) => {
      if (route.request().method() === "POST") {
        readStarted = true;
        await read.pending;
      }
      await route.continue();
    },
  );
  const term = lumenAgreementExpectations[1][0];
  const card = proposal(page, term);
  const secondPage = page.getByRole("region", { name: "Page 2", exact: true });
  const search = page.getByRole("searchbox", { name: "Search this page" });
  const refresh = page.getByRole("button", { name: "Refresh review" });
  try {
    await card
      .getByRole("button", { name: /^Show source on page 1 for /u })
      .press("Enter");
    await expect.poll(() => readStarted).toBe(true);
    await expect(refresh).toBeDisabled();
    await page.keyboard.press("Shift+Tab");
    await expect(secondPage).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(search).toBeFocused();
  } finally {
    read.release();
  }
  const mark = page
    .getByRole("region", { name: "Page 1", exact: true })
    .locator("mark");
  await expect(mark).toHaveText(term.quote);
  await expect(refresh).toBeEnabled();
  await expect(search).toBeFocused();
  await verifySource(page, card, term);
});

test("keeps keyboard focus through refresh and recovers it when a page or citation read fails", async ({
  page,
  createUser,
  extraction,
}) => {
  const { companyId } = extraction;
  const reviewer = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  const target = await uploadLumenAgreement(reviewer, companyId);
  const path = vaultPath("record", target);
  await extraction.waitForExtraction(target);
  await signIn(page, reviewer);
  await page.goto(path);

  const review = page.getByRole("region", { name: "Document review" });
  const refresh = review.getByRole("button", { name: "Refresh review" });
  const readError = review.getByRole("alert");
  const firstPage = review.getByRole("region", { name: "Page 1", exact: true });
  const secondPage = review.getByRole("region", {
    name: "Page 2",
    exact: true,
  });
  const firstRead = holdResponse();
  let reads = 0;
  let failRead = false;
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().method() === "POST") {
        if (++reads === 1) await firstRead.pending;
        if (failRead) {
          await route.abort();
          return;
        }
      }
      await route.continue();
    },
  );

  try {
    await refresh.press("Enter");
    await expect(review.getByText("Loading review…")).toBeVisible();
    await expect(refresh).toBeFocused();
    await page.keyboard.press("Enter");
  } finally {
    firstRead.release();
  }
  await expect(refresh).toBeEnabled();
  await expect(refresh).toBeFocused();
  await expect(firstPage).toBeVisible();
  expect(reads).toBe(1);

  const nextPage = review.getByRole("button", { name: "Next page" });
  await nextPage.press("Enter");
  await expect(secondPage).toBeVisible();
  await expect(nextPage).toBeFocused();

  failRead = true;
  await review.getByRole("button", { name: "Previous page" }).press("Enter");
  await expect(readError).toHaveText(
    "Review could not be loaded. Try refreshing the review.",
  );
  await expect(readError).toBeFocused();
  await expect(secondPage).toHaveCount(0);
  const failedNavigationReads = reads;
  await refresh.press("Enter");
  await expect.poll(() => reads).toBe(failedNavigationReads + 1);
  await expect(refresh).toBeEnabled();
  await expect(readError).toBeVisible();
  await expect(refresh).toBeFocused();

  failRead = false;
  await refresh.press("Enter");
  await expect(firstPage).toBeVisible();
  await expect(refresh).toBeFocused();

  failRead = true;
  const term = lumenAgreementExpectations[1][4];
  const card = proposal(page, term);
  await card
    .getByRole("button", { name: /^Show source on page 2 for /u })
    .press("Enter");
  await expect(readError).toBeFocused();
  await expect(card).toHaveCount(0);

  failRead = false;
  await refresh.press("Enter");
  await expect(secondPage).toBeVisible();
  await expect(refresh).toBeFocused();
  await verifySource(page, card, term);
});

test("keeps foreign and privileged content out of exact review navigation", async ({
  page,
  browser,
  createCompany,
  createUser,
  authEnvironment,
  extraction,
}) => {
  const { companyId } = extraction;
  const counsel = await createUser({
    companyId,
    role: "counsel",
    workspaceScopes: ["legal"],
  });
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  const other = await createCompany("Fictional company outside review");
  const outsider = await createUser({
    companyId: other,
    role: "member",
    workspaceScopes: ["record"],
  });
  const memo = await uploadLumenPrivilegedMemo(counsel, companyId);
  const agreement = await uploadLumenAgreement(member, companyId);
  await extraction.waitForExtraction(agreement);

  const agreementPage = vaultReviewPath("record", agreement, 2);
  await page.goto(agreementPage);
  await expect(page).toHaveURL(/\/sign-in$/u);
  await signIn(page, outsider);
  await page.goto(agreementPage);
  await expect(
    page.getByRole("heading", { name: "Page unavailable", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);

  const legal = await browser.newContext();
  try {
    const legalPage = await legal.newPage();
    await signIn(legalPage, counsel);
    await legalPage.goto(vaultReviewPath("legal", memo, 1));
    await expect(
      legalPage.getByText(
        "Extracted review is unavailable for privileged documents.",
      ),
    ).toBeVisible();
    await expect(
      legalPage.getByRole("button", { name: "Download original" }),
    ).toBeVisible();
    await expect(
      legalPage.getByText(lumenPrivilegedMemoSearchMarker),
    ).toHaveCount(0);
    await expect(
      legalPage.getByRole("button", { name: "Refresh review" }),
    ).toHaveCount(0);
  } finally {
    await legal.close();
  }
  expect(
    authEnvironment.query(`
    select count(*) from public.audit_log
    where company_id = '${companyId}' and details ->> 'purpose' = 'review'
      and resource_id in ('${memo.documentId}', '${agreement.documentId}');
  `),
  ).toBe("0");
});

test("bounds queued review polling to the selected version and allows an explicit refresh", async ({
  page,
  createCompany,
  createUser,
}) => {
  const companyId = await createCompany("Fictional queued review company");
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  // The disposable worker only processes the separately configured extraction company.
  const target = await uploadLumenAgreement(member, companyId);
  const reviewPath = vaultPath("record", target);
  const reads: string[] = [];
  const sixthRead = holdResponse();
  const manualRead = holdResponse();
  await page.route(
    (url) => url.pathname.startsWith("/vault/"),
    async (route) => {
      if (route.request().method() === "POST") {
        reads.push(new URL(route.request().url()).pathname);
        if (reads.length === 6) await sixthRead.pending;
        if (reads.length === 7) await manualRead.pending;
      }
      await route.continue();
    },
  );
  await signIn(page, member);
  await page.clock.install();
  await page.goto(reviewPath);
  const status = page
    .getByRole("region", { name: "Document review" })
    .getByRole("status");
  await expect(status).toHaveText("Document processing is in progress.");
  const refresh = page.getByRole("button", { name: "Refresh review" });
  const prompt =
    "Processing is still in progress. Refresh the review to check again.";
  try {
    await expect.poll(() => reads.length, { timeout: 35_000 }).toBe(6);
    await expect(refresh).toBeDisabled();
    await expect(status).toHaveText("Loading review…");
    await expect(page.getByText(prompt)).toHaveCount(0);
  } finally {
    sixthRead.release();
  }
  await expect(status).toHaveText(prompt);
  await expect(refresh).toBeEnabled();
  expect(reads).toEqual(Array.from({ length: 6 }, () => reviewPath));
  await page.clock.fastForward(30_000);
  await expect(page.getByRole("article")).toHaveCount(0);
  expect(reads).toHaveLength(6);
  try {
    await refresh.press("Enter");
    await expect.poll(() => reads.length).toBe(7);
    await expect(status).toHaveText("Loading review…");
  } finally {
    manualRead.release();
  }
  await expect(refresh).toBeEnabled();
  await expect(status).toHaveText(prompt);
  await page.clock.fastForward(30_000);
  expect(reads).toEqual(Array.from({ length: 7 }, () => reviewPath));
});
