import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { z } from "zod";
import { pdf, xlsx } from "../../worker/src/documents/conversion-fixtures";
import {
  createLumenAgreementPdf,
  createLumenPrivilegedMemoPdf,
  lumenAgreementExpectations,
  lumenAgreementFilenames,
  lumenAgreementSearchPhrase,
  lumenPrivilegedMemoFilename,
  lumenPrivilegedMemoSearchMarker,
} from "../../worker/src/documents/lumen-agreement-fixture";
import { vaultPath, vaultReviewPath } from "../lib/vault/paths";
import { expect, signIn } from "./auth.fixture";
import { test, uploadAgreementWithBlankPage } from "./extraction.fixture";
import { addObligation } from "./obligation.fixture";

type Version = { documentId: string; versionId: string };
type Term = (typeof lumenAgreementExpectations)[1][number];
const versionPath = /\/([0-9a-f-]+)\/versions\/([0-9a-f-]+)$/u;
const unavailable = { name: "Page unavailable", exact: true } as const;

async function selectUpload(
  page: Page,
  button: "Upload document" | "Upload new version",
  name: string,
  mimeType: string,
  buffer: Buffer,
) {
  try {
    await page.getByRole("button", { name: button, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: button });
    await dialog.getByLabel("File", { exact: true }).setInputFiles({
      name,
      mimeType,
      buffer,
    });
    return dialog;
  } finally {
    buffer.fill(0);
  }
}

async function savedVersion(page: Page, dialog: Locator, number: 1 | 2) {
  await expect(dialog).toBeHidden();
  const link = page
    .getByRole("region", { name: "Version history" })
    .getByRole("link", { name: `Version ${number}`, exact: true });
  const path = await link.getAttribute("href");
  const [documentId, versionId] = z
    .tuple([z.uuidv4(), z.uuidv4()])
    .parse(path?.match(versionPath)?.slice(1));
  return { documentId, versionId };
}

async function uploadDocument(
  page: Page,
  scope: "record" | "legal" | "compliance",
  title: string,
  filename: string,
  source: Buffer,
) {
  await page.goto(vaultPath(scope));
  const dialog = await selectUpload(
    page,
    "Upload document",
    filename,
    "application/pdf",
    source,
  );
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByLabel("Folder").selectOption("contracts");
  if (scope === "legal")
    await dialog.getByRole("checkbox", { name: "Privileged" }).check();
  await dialog.getByRole("button", { name: "Upload document" }).click();
  const target = await savedVersion(page, dialog, 1);
  await expect(
    page.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(
    vaultPath(scope, { documentId: target.documentId }),
  );
  return target;
}

function proposal(page: Page, term: Term) {
  return page.getByRole("article").filter({
    has: page.getByText(term.value, { exact: true }),
  });
}

async function expectQuote(page: Page, target: Version, term: Term) {
  await expect
    .poll(() => new URL(page.url()).pathname)
    .toBe(vaultPath("record", target));
  const mark = page
    .getByRole("region", { name: `Page ${term.page}`, exact: true })
    .locator("mark");
  await expect(mark).toBeFocused();
  await expect(mark).toHaveText(term.quote);
  const { before, quote } = await mark.evaluate((highlight) => ({
    before: highlight.previousSibling?.textContent ?? "",
    quote: highlight.textContent,
  }));
  expect(quote).toBe(term.quote);
  expect((before + term.quote).split(term.quote)).toHaveLength(
    term.occurrence + 1,
  );
  if (term.occurrence === 2) expect(before).toMatch(/Notice Period: $/u);
}

async function scanSearch(
  page: Page,
  query: string,
  memo: Version,
  memoTitle: string,
) {
  const searchbox = page.getByRole("searchbox", { name: "Search terms" });
  const more = page.getByRole("button", { name: "Search more documents" });
  const status = page.getByRole("status");
  const matches = page.getByRole("list", { name: "Document matches" });
  let windows = 0;

  await searchbox.fill(query);
  let action = searchbox;
  for (;;) {
    const response = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/vault/search",
    );
    await action.press("Enter");
    expect((await response).status()).toBe(200);
    await expect(status).toHaveText(
      /More documents remain\.|Search complete\.|No matching documents\./u,
    );
    windows++;
    await expect(matches.getByText(memoTitle, { exact: false })).toHaveCount(0);
    await expect(matches.locator(`a[href*="${memo.documentId}"]`)).toHaveCount(
      0,
    );
    await expect(
      matches.getByText(lumenPrivilegedMemoSearchMarker, { exact: false }),
    ).toHaveCount(0);
    if (!(await more.isVisible())) return { windows, matches };
    action = more;
  }
}

test("walks the signed Lumen Labs agreement from upload to reviewed evidence and a historical cutoff", async ({
  page,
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
  await signIn(page, admin);
  const title = `Lumen Labs calibration agreement ${randomUUID()}`;
  const target = await uploadDocument(
    page,
    "record",
    title,
    lumenAgreementFilenames[1],
    createLumenAgreementPdf(1),
  );
  await extraction.waitForExtraction({ companyId, ...target });

  const terms = lumenAgreementExpectations[1];
  const notice = terms[4];
  const correction = "45 calendar days after written notice";
  await page.getByRole("link", { name: "Version 1", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(terms.length);
  await expect(page.getByText("Reviewed value", { exact: true })).toHaveCount(
    0,
  );

  await test.step("Record explicit decisions and verify each exact source after reload", async () => {
    for (const term of terms) {
      const card = proposal(page, term);
      if (term === notice) {
        await card
          .getByRole("button", { name: "Correct", exact: true })
          .click();
        await card
          .getByRole("textbox", { name: "Replacement value" })
          .fill(correction);
        await card
          .getByRole("button", { name: "Save correction", exact: true })
          .click();
        await expect(
          card.getByText("Corrected", { exact: true }),
        ).toBeVisible();
      } else {
        await card.getByRole("button", { name: "Accept", exact: true }).click();
        await card.getByRole("button", { name: "Confirm acceptance" }).click();
        await expect(card.getByText("Accepted", { exact: true })).toBeVisible();
      }
    }
    await page.reload();
    for (const term of terms) {
      const card = proposal(page, term);
      await expect(card.locator("dd")).toHaveText([
        term.value,
        term === notice ? correction : term.value,
      ]);
      await expect(card).toContainText(`Reviewer ${admin.id}`);
      await card
        .getByRole("button", { name: `Show source on page ${term.page}` })
        .click();
      await expectQuote(page, target, term);
    }
  });

  const [decisionId, eventId, cutoff] = z
    .tuple([z.uuidv4(), z.uuidv4(), z.iso.datetime({ precision: 6 })])
    .parse(
      authEnvironment
        .query(
          `
      select d.id, e.id, to_char((max(e.created_at) over ()) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      from public.document_term_decisions d
      join public.events e on e.company_id = d.company_id
        and e.kind = 'vault.document.term_decided'
        and e.payload ->> 'record_id' = d.id::text
      where d.company_id = '${companyId}' and d.document_id = '${target.documentId}'
        and d.document_version_id = '${target.versionId}'
      order by (d.action = 'correct') desc limit 1;
    `,
        )
        .split("|"),
    );
  await page.goto(vaultPath("record", { documentId: target.documentId }));
  const append = await selectUpload(
    page,
    "Upload new version",
    lumenAgreementFilenames[2],
    "application/pdf",
    createLumenAgreementPdf(2),
  );
  await append.getByRole("button", { name: "Upload new version" }).click();
  const head = await savedVersion(page, append, 2);
  expect(head.documentId).toBe(target.documentId);
  expect(head.versionId).not.toBe(target.versionId);

  await test.step("Open the recorded correction at the pre-append cutoff", async () => {
    await page.goto("/record/timeline");
    await page.getByLabel("Cutoff (UTC)", { exact: true }).fill(cutoff);
    await page.getByRole("button", { name: "Apply cutoff" }).click();
    await expect(page).toHaveURL(
      (url) => url.searchParams.get("cutoff") === cutoff,
    );
    const snapshot = page.getByRole("region", { name: "Record at cutoff" });
    const document = snapshot.locator("details").filter({
      has: page.getByText(title, { exact: true }),
    });
    await document.locator(":scope > summary").click();
    await expect(
      document.locator("summary", { hasText: "Version 2" }),
    ).toHaveCount(0);
    await document.locator("summary", { hasText: "Version 1" }).click();
    await expect(
      document
        .getByRole("list", { name: "Recorded decisions" })
        .getByRole("listitem"),
    ).toHaveCount(terms.length);
    await page
      .getByRole("list", { name: "Recorded changes" })
      .locator(`button[name="eventId"][value="${eventId}"]`)
      .click();
    const selected = page.getByRole("region", {
      name: "Term review decision recorded",
    });
    await expect(selected).toContainText("Pending review");
    await expect(selected).toContainText("Corrected by reviewer");
    const link = selected.getByRole("link", {
      name: `Open decision source on page ${notice.page}`,
    });
    const citation = vaultReviewPath("record", target, notice.page, decisionId);
    await expect(link).toHaveAttribute("href", citation);
    await link.click();
    await expect(page).toHaveURL(citation);
    await expectQuote(page, target, notice);
    await expect(
      proposal(page, notice).getByText(correction, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("This historical version is read-only."),
    ).toBeVisible();
  });

  await test.step("Complete a fictional obligation with exact Compliance evidence", async () => {
    const receiptTitle = `Lumen Labs calibration receipt ${randomUUID()}`;
    const evidence = await uploadDocument(
      page,
      "compliance",
      receiptTitle,
      "calibration-receipt.pdf",
      pdf(["Fictional calibration delivery accepted"]),
    );
    const obligation = await addObligation(
      page,
      `Review Lumen Labs delivery ${randomUUID()}`,
    );
    await page.getByRole("link", { name: "Complete obligation" }).click();
    await page
      .getByRole("button", { name: "Load evidence document choices" })
      .click();
    await page
      .getByRole("radio", {
        name: `${receiptTitle} · Document ${evidence.documentId}`,
        exact: true,
      })
      .check();
    await page
      .getByRole("button", { name: "Load evidence version choices" })
      .click();
    await page
      .getByLabel("Evidence version")
      .selectOption({ label: "Version 1" });
    await page.getByRole("button", { name: "Complete obligation" }).click();
    await expect(page).toHaveURL(obligation);
    const link = page.getByRole("link", {
      name: `${receiptTitle} · Document ${evidence.documentId} · Version 1`,
      exact: true,
    });
    await expect(link).toHaveAttribute(
      "href",
      vaultPath("compliance", evidence),
    );
    await link.click();
    await expect(page).toHaveURL(vaultPath("compliance", evidence));
    await expect(
      page.getByRole("heading", { name: "Version 1", exact: true }),
    ).toBeVisible();
  });
});

test("keeps the fictional Legal memo private in the vault and across real search windows", async ({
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
  const memoTitle = `Lumen Labs private Legal memo ${randomUUID()}`;
  await signIn(page, counsel);
  const memo = await uploadDocument(
    page,
    "legal",
    memoTitle,
    lumenPrivilegedMemoFilename,
    createLumenPrivilegedMemoPdf(),
  );
  const memoHistory = vaultPath("legal", { documentId: memo.documentId });
  await expect(page.getByText("Privileged", { exact: true })).toBeVisible();
  await page.context().clearCookies();

  await signIn(page, admin);
  await page.goto(memoHistory);
  await expect(
    page.getByRole("heading", { name: memoTitle, exact: true }),
  ).toBeVisible();
  const publicTitle = `Lumen Labs public search example ${randomUUID()}`;
  const agreement = await uploadDocument(
    page,
    "record",
    publicTitle,
    lumenAgreementFilenames[1],
    createLumenAgreementPdf(1),
  );
  // The worker searches two public documents per window. Ensure a real continuation even when this spec runs alone.
  const record = await uploadAgreementWithBlankPage(admin, companyId, "record");
  const equity = await uploadAgreementWithBlankPage(admin, companyId, "equity");
  for (const target of [{ companyId, ...agreement }, record, equity])
    await extraction.waitForExtraction(target);

  await page.getByRole("link", { name: "Search documents" }).click();
  await expect(page).toHaveURL("/search");
  const overlapping = await scanSearch(
    page,
    lumenAgreementSearchPhrase,
    memo,
    memoTitle,
  );
  expect(overlapping.windows).toBeGreaterThan(1);
  await expect(
    overlapping.matches.getByRole("link", {
      name: `${publicTitle} · Page 1`,
      exact: true,
    }),
  ).toHaveAttribute("href", vaultReviewPath("record", agreement, 1));
  const marker = await scanSearch(
    page,
    lumenPrivilegedMemoSearchMarker,
    memo,
    memoTitle,
  );
  expect(marker.windows).toBeGreaterThan(1);
  await expect(
    page.getByText("No matching documents.", { exact: true }),
  ).toBeVisible();
  await expect(marker.matches).toHaveCount(0);

  for (const assignment of [
    { role: "member", workspaceScopes: ["legal"] },
    { role: "finance", workspaceScopes: ["compliance"] },
    { role: "advisor", workspaceScopes: ["fundraising"] },
  ] as const) {
    const user = await createUser({
      companyId,
      role: assignment.role,
      workspaceScopes: [...assignment.workspaceScopes],
    });
    const scoped = await browser.newPage();
    try {
      await signIn(scoped, user);
      await scoped.goto("/legal/vault?folder=contracts");
      await expect(
        scoped.getByRole("link", { name: memoTitle, exact: true }),
      ).toHaveCount(0);
      await scoped.goto(memoHistory);
      await expect(scoped.getByRole("heading", unavailable)).toBeVisible();
    } finally {
      await scoped.close();
    }
  }

  expect(
    authEnvironment.query(`
    select
      (select count(*) from public.document_extraction_jobs
        where company_id = '${companyId}' and document_id = '${memo.documentId}'
          and document_version_id = '${memo.versionId}'),
      (select count(*) from public.audit_log
        where company_id = '${companyId}' and resource_id = '${memo.documentId}'
          and details ->> 'purpose' = 'search');
  `),
  ).toBe("0|0");
});

test("shows a real extraction failure and rejects unsupported spreadsheet content", async ({
  page,
  createUser,
  authEnvironment,
  extraction,
}) => {
  const { companyId } = extraction;
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  await signIn(page, member);

  // The PDF container passes inspection. The unknown operator fails text conversion.
  const failure = await uploadDocument(
    page,
    "record",
    `Lumen Labs unreadable PDF ${randomUUID()}`,
    "unreadable.pdf",
    pdf([""], { pageStream: "BT /F1 5 Tf fictionalOperator ET" }),
  );
  await expect
    .poll(
      () =>
        authEnvironment.query(`
    select status, last_error_code, attempt from public.document_extraction_jobs
    where company_id = '${companyId}' and document_id = '${failure.documentId}'
      and document_version_id = '${failure.versionId}';
  `),
      { timeout: 50_000 },
    )
    .toBe("failed|invalid_source|1");
  await page.getByRole("link", { name: "Version 1", exact: true }).click();
  await expect(
    page.getByText(
      "Document processing failed. The original is available above.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Download original" }),
  ).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);

  await page.goto("/vault?folder=contracts");
  const upload = await selectUpload(
    page,
    "Upload document",
    "fictional-schedule.xlsx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    xlsx(),
  );
  const title = `Lumen Labs unsupported spreadsheet ${randomUUID()}`;
  await upload.getByLabel("Title", { exact: true }).fill(title);
  const rejected = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/vault/upload",
  );
  await upload.getByRole("button", { name: "Upload document" }).click();
  expect((await rejected).status()).toBe(415);
  await expect(upload.getByRole("alert")).toHaveText(
    "Choose a supported PDF, DOCX or PPTX file.",
  );
  await upload.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.reload();
  await expect(
    page.getByRole("link", { name: title, exact: true }),
  ).toHaveCount(0);
});
