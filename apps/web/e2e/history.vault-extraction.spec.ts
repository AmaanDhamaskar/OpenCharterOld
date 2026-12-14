import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { z } from "zod";
import { lumenAgreementExpectations } from "../../worker/src/documents/lumen-agreement-fixture";
import { vaultPath, vaultReviewPath } from "../lib/vault/paths";
import { expect, signIn } from "./auth.fixture";
import {
  test,
  uploadLumenAgreement,
  uploadLumenPrivilegedMemo,
} from "./extraction.fixture";
import { addObligation } from "./obligation.fixture";

const unavailable = { name: "Page unavailable", exact: true } as const;

function selectChange(page: Page, eventId: string) {
  return page
    .getByRole("list", { name: "Recorded changes" })
    .locator(`button[name="eventId"][value="${eventId}"]`);
}

async function setCutoff(page: Page, cutoff: string) {
  await page.getByLabel("Cutoff (UTC)", { exact: true }).fill(cutoff);
  await page.getByRole("button", { name: "Apply cutoff" }).press("Enter");
}

test("identical appointment changes identify each affected record in the timeline and snapshot", async ({
  page,
  createCompany,
  createUser,
}) => {
  const companyId = await createCompany(
    "Fictional Appointment Timeline Company",
  );
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  const people = ["Fictional Director Ash", "Fictional Director Rowan"];
  const title = "Fictional Director";
  const endedOn = "2026-02-28";
  await signIn(page, member);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/record/directory");
  for (const person of people) {
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(person);
    await page.getByRole("button", { name: "Add person" }).press("Enter");
    await expect(
      page.getByRole("link", { name: `Rename ${person}` }),
    ).toBeVisible();
  }
  await page.getByRole("link", { name: "Leadership history" }).press("Enter");
  const appointmentIds = new Map<string, string>();
  for (const person of people) {
    await page.getByRole("link", { name: "Add appointment" }).press("Enter");
    await page
      .getByLabel("Person", { exact: true })
      .selectOption({ label: person });
    await page.getByLabel("Role type").selectOption("director");
    await page.getByLabel("Title", { exact: true }).fill(title);
    await page.getByLabel("Start date").fill("2026-01-01");
    await page.getByRole("button", { name: "Add appointment" }).press("Enter");
    await expect(
      page.getByText("Appointment added.", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Back to appointments" })
      .press("Enter");

    const appointment = page.getByRole("listitem").filter({
      has: page.getByRole("link", { name: person, exact: true }),
    });
    const end = appointment.getByRole("link", {
      name: `End term for ${title}`,
    });
    const href = await end.getAttribute("href");
    const id = z
      .guid()
      .parse(new URL(href!, page.url()).searchParams.get("id"));
    appointmentIds.set(person, id);
    await end.press("Enter");
    await page.getByLabel("End date").fill(endedOn);
    await page.getByRole("button", { name: "End appointment" }).press("Enter");
    await expect(
      page.getByText("Appointment end date saved.", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Back to appointments" })
      .press("Enter");
  }

  await page.goto("/record/timeline");
  const changes = page.getByRole("list", { name: "Recorded changes" });
  const selection = page.getByRole("region", {
    name: "Appointment updated",
    exact: true,
  });
  const heading = selection.getByRole("heading", {
    name: "Appointment updated",
    exact: true,
  });
  const snapshot = page.getByRole("region", { name: "Record at cutoff" });
  for (const [person, id] of appointmentIds) {
    const recordId = `Record ID ${id}`;
    const button = page.getByRole("button", {
      name: new RegExp(
        `^View change for Appointment updated, record ID ${id},`,
        "u",
      ),
    });
    const row = changes.getByRole("listitem").filter({ has: button });
    await expect(row.getByText(recordId, { exact: true })).toBeVisible();
    await button.press("Enter");
    await expect(heading).toBeFocused();
    await expect(heading).toHaveAccessibleDescription(recordId);
    await expect(selection.getByText(recordId, { exact: true })).toBeVisible();
    await expect(selection.getByText("None", { exact: true })).toBeVisible();
    await expect(
      selection.getByText("28 Feb 2026", { exact: true }),
    ).toHaveAttribute("datetime", endedOn);

    const record = snapshot.locator("details").filter({
      has: page.getByText(recordId, { exact: true }),
    });
    await record.locator("summary").press("Enter");
    await expect(record.getByText(person, { exact: true })).toBeVisible();
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
});

test("a selected recorded correction opens its audited citation on the original version", async ({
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
  await extraction.waitForExtraction(target);
  await signIn(page, reviewer);
  await page.setViewportSize({ width: 360, height: 740 });

  const proposalIndex = 4;
  const term = lumenAgreementExpectations[1][proposalIndex];
  const correction = "<b>Fictional private correction</b>";
  await page.goto(vaultPath("record", target));
  const card = page
    .getByRole("article")
    .filter({ has: page.getByText(term.value, { exact: true }) });
  await card
    .getByRole("button", { name: "Correct", exact: true })
    .press("Enter");
  await card
    .getByRole("textbox", { name: "Replacement value" })
    .fill(correction);
  await card.getByRole("button", { name: "Save correction" }).press("Enter");
  await expect(card.getByText("Corrected", { exact: true })).toBeVisible();

  const [decisionId, decisionEventId] = z.tuple([z.guid(), z.guid()]).parse(
    authEnvironment
      .query(
        `
      select decision.id, event.id
      from public.document_term_decisions decision
      join public.events event on event.company_id = decision.company_id
        and event.kind = 'vault.document.term_decided'
        and event.payload ->> 'record_id' = decision.id::text
      where decision.company_id = '${companyId}' and decision.document_id = '${target.documentId}'
        and decision.document_version_id = '${target.versionId}' and decision.proposal_index = ${proposalIndex};
    `,
      )
      .split("|"),
  );
  const citationPath = vaultReviewPath("record", target, term.page, decisionId);
  const current = await uploadLumenAgreement(reviewer, companyId, 2, target);
  const appendedEventId = z.guid().parse(
    authEnvironment.query(`
    select id from public.events
    where company_id = '${companyId}' and kind = 'vault.document.version_appended'
      and payload #>> '{source,document_version_id}' = '${current.versionId}';
  `),
  );
  const reviewReads = () =>
    Number(
      authEnvironment.query(`
      select count(*) from public.audit_log
      where company_id = '${companyId}' and resource_id = '${target.documentId}'
        and details ->> 'document_version_id' = '${target.versionId}'
        and details ->> 'purpose' = 'review';
    `),
    );
  const beforeSelection = reviewReads();

  await page.goto("/record");
  await page
    .getByRole("link", { name: "Open timeline", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Company record timeline" }),
  ).toBeVisible();
  await setCutoff(page, "2000-01-01");
  await expect(page.getByText("No changes at this cutoff.")).toBeVisible();
  await page.getByRole("link", { name: "Reset to now" }).press("Enter");
  const selectDecision = selectChange(page, decisionEventId);
  await expect(selectDecision).toBeVisible();
  await selectDecision.focus();
  expect(reviewReads()).toBe(beforeSelection);
  await expect(
    page.getByRole("link", { name: /Open decision source/u }),
  ).toHaveCount(0);
  await expect(page.getByText(correction, { exact: true })).toHaveCount(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);

  await selectChange(page, appendedEventId).press("Enter");
  const versionChange = page.getByRole("region", {
    name: "Document version added",
  });
  await expect(
    versionChange.getByRole("link", { name: "Open source version" }),
  ).toHaveAttribute("href", vaultPath("record", current));
  await expect(
    versionChange.getByRole("link", {
      name: `Open version ${target.versionId}`,
    }),
  ).toHaveAttribute("href", vaultPath("record", target));
  expect(reviewReads()).toBe(beforeSelection);

  await selectDecision.press("Enter");
  const selection = page.getByRole("region", {
    name: "Term review decision recorded",
  });
  await expect(
    selection.getByRole("heading", { name: "Term review decision recorded" }),
  ).toBeFocused();
  await expect(selection).toContainText(reviewer.id);
  await expect(selection).toContainText("Pending review");
  await expect(selection).toContainText("Corrected by reviewer");
  await expect(selection).toContainText(target.versionId);
  await expect(page.getByText(correction, { exact: true })).toHaveCount(0);
  await expect(page.getByText(term.quote, { exact: true })).toHaveCount(0);
  const citation = selection.getByRole("link", {
    name: `Open decision source on page ${term.page}`,
  });
  await expect(citation).toHaveAttribute("href", citationPath);
  const afterSelection = reviewReads();
  expect(afterSelection).toBeGreaterThan(beforeSelection);
  await citation.focus();
  expect(reviewReads()).toBe(afterSelection);

  await citation.press("Enter");
  await expect(page).toHaveURL(citationPath);
  const mark = page
    .getByRole("region", { name: `Page ${term.page}`, exact: true })
    .locator("mark");
  await expect(mark).toBeFocused();
  await expect(mark).toHaveText(term.quote);
  await expect(
    page.getByText("This historical version is read-only."),
  ).toBeVisible();

  const beforeDenial = reviewReads();
  authEnvironment.query(`
    update public.memberships set workspace_scopes = array['legal']::text[]
    where company_id = '${companyId}' and user_id = '${reviewer.id}';
  `);
  await page.goto(citationPath);
  await expect(page.getByRole("heading", unavailable)).toBeVisible();
  await expect(page.locator("mark")).toHaveCount(0);
  expect(reviewReads()).toBe(beforeDenial);
});

test("Compliance reconstructs at the recorded UTC boundary and rechecks access on selection", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const companyId = await createCompany(
    "Fictional Compliance Timeline Company",
  );
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["compliance"],
  });
  const documentId = randomUUID();
  const versionId = randomUUID();
  const retainedEventId = randomUUID();
  // Keep a synthetic historical receipt without an available vault source.
  authEnvironment.query(`
    with receipt as (
      select now() as recorded_at, jsonb_build_object(
        'document_id', '${documentId}', 'document_version_id', '${versionId}'
      ) as source
    )
    insert into public.events (id, company_id, workspace_scope, kind, privileged, created_by, created_at, payload)
    select '${retainedEventId}', '${companyId}', 'compliance', 'vault.document.created', false, '${member.id}', recorded_at,
      jsonb_build_object(
        'record_type', 'document', 'record_id', '${documentId}', 'before', null, 'source', source,
        'after', jsonb_build_object(
          'title', 'Fictional retained document receipt', 'folder', 'compliance',
          'workspace_scope', 'compliance', 'privileged', false,
          'latest_version', source || jsonb_build_object(
            'company_id', '${companyId}', 'version_number', 1, 'media_type', 'application/pdf',
            'size_bytes', 42, 'created_at', recorded_at, 'created_by', '${member.id}'
          )
        )
      )
    from receipt;
  `);
  await signIn(page, member);
  const originalTitle = "Fictional original deadline";
  const revisedTitle = "Fictional revised deadline";
  await addObligation(page, originalTitle);
  await page.getByRole("link", { name: "Edit obligation" }).press("Enter");
  await page.getByLabel("Title", { exact: true }).fill(revisedTitle);
  await page
    .getByRole("button", { name: "Save obligation", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: revisedTitle, exact: true }),
  ).toBeVisible();

  const format = 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"';
  const [updateEventId, preceding, exact] = authEnvironment
    .query(
      `
    select id, to_char((created_at - interval '1 microsecond') at time zone 'UTC', '${format}'),
           to_char(created_at at time zone 'UTC', '${format}')
    from public.events
    where company_id = '${companyId}' and kind = 'compliance.obligation.updated';
  `,
    )
    .split("|");
  await page.goto("/compliance");
  await page
    .getByRole("link", { name: "Open timeline", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Compliance timeline" }),
  ).toBeVisible();
  await setCutoff(page, preceding);
  await expect(
    page.locator("summary").getByText(originalTitle, { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(revisedTitle, { exact: true })).toHaveCount(0);
  const selectUpdate = selectChange(page, z.guid().parse(updateEventId));
  await expect(selectUpdate).toHaveCount(0);
  await setCutoff(page, exact);
  await expect(
    page.locator("summary").getByText(revisedTitle, { exact: true }),
  ).toBeVisible();
  await selectChange(page, retainedEventId).press("Enter");
  const missingSource = page.getByRole("region", { name: "Document added" });
  await expect(
    missingSource.getByText(
      `Recorded version ${versionId} · Source unavailable`,
    ),
  ).toBeVisible();
  await expect(missingSource.getByRole("link")).toHaveCount(0);
  await selectUpdate.press("Enter");
  const selected = page.getByRole("region", {
    name: "Manual obligation updated",
  });
  await expect(
    selected.getByText(originalTitle, { exact: true }),
  ).toBeVisible();
  await expect(selected.getByText(revisedTitle, { exact: true })).toBeVisible();
  await expect(
    selected.getByText("No source recorded for this change."),
  ).toBeVisible();
  await expect(selected.locator("time")).toHaveAttribute("datetime", exact);
  await expect(selected.getByRole("link")).toHaveCount(0);

  authEnvironment.query(`
    update public.memberships set workspace_scopes = array['equity']::text[]
    where company_id = '${companyId}' and user_id = '${member.id}';
  `);
  await selectUpdate.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Change details unavailable" }),
  ).toBeVisible();
  await expect(selected).toHaveCount(0);
});

test("only authorized Legal users can opt in to privileged events", async ({
  page,
  browser,
  baseURL,
  createUser,
  authEnvironment,
  extraction,
}) => {
  const { companyId } = extraction;
  const [counsel, member] = await Promise.all([
    createUser({ companyId, role: "counsel", workspaceScopes: ["legal"] }),
    createUser({ companyId, role: "member", workspaceScopes: ["legal"] }),
  ]);
  const target = await uploadLumenPrivilegedMemo(counsel, companyId);
  const memoTitle = "Fictional Lumen Labs privileged memo";
  const memoEventId = z.guid().parse(
    authEnvironment.query(`
    select id from public.events
    where company_id = '${companyId}' and kind = 'vault.document.created'
      and payload #>> '{source,document_version_id}' = '${target.versionId}';
  `),
  );
  const memo = page
    .getByRole("region", { name: "Record at cutoff" })
    .locator("details")
    .filter({ has: page.getByText(target.versionId, { exact: true }) })
    .locator(":scope > summary")
    .filter({ hasText: memoTitle });
  await signIn(page, counsel);
  await page.goto("/legal");
  await page
    .getByRole("link", { name: "Open timeline", exact: true })
    .press("Enter");
  const optIn = page.getByRole("checkbox", {
    name: "Include privileged events",
  });
  await expect(optIn).not.toBeChecked();
  await expect(memo).toHaveCount(0);
  await expect(selectChange(page, memoEventId)).toHaveCount(0);
  await optIn.press("Space");
  await page.getByRole("button", { name: "Apply cutoff" }).press("Enter");
  await expect(memo).toBeVisible();
  await expect(optIn).toBeChecked();
  await selectChange(page, memoEventId).press("Enter");
  const selected = page.getByRole("region", { name: "Document added" });
  await expect(
    selected.getByRole("link", { name: "Open source version" }),
  ).toHaveAttribute("href", vaultPath("legal", target));
  await page.getByRole("link", { name: "Reset to now" }).press("Enter");
  await expect(optIn).not.toBeChecked();
  await expect(memo).toHaveCount(0);

  const denied = await browser.newPage({ baseURL });
  try {
    await signIn(denied, member);
    await denied.goto("/legal/timeline");
    await expect(
      denied.getByRole("checkbox", { name: "Include privileged events" }),
    ).toHaveCount(0);
    await expect(
      denied.getByText(target.versionId, { exact: true }),
    ).toHaveCount(0);
    await denied.goto("/legal/timeline?privileged=1");
    await expect(denied.getByRole("heading", unavailable)).toBeVisible();
    await expect(
      denied.getByText(target.versionId, { exact: true }),
    ).toHaveCount(0);
  } finally {
    await denied.close();
  }
});
