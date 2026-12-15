import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import {
  expect,
  signIn,
  test as base,
  type AuthFixtureUser,
} from "./auth.fixture";
import { dashboardFixture } from "./equity-dashboard-fixture";

const changesPath = "/equity/changes";
const title = "Fictional agreement";
const origin = "http://127.0.0.1:3400";

const test = base.extend<{
  changesCompany: {
    companyId: string;
    member: AuthFixtureUser;
    admin: AuthFixtureUser;
    first: string;
    second: string;
    older: string;
    newer: string;
    consent: string;
  };
}>({
  changesCompany: async (
    { createCompany, createUser, authEnvironment },
    use,
  ) => {
    const companyId = await createCompany("Fictional Changes Company");
    const admin = await createUser({
      companyId,
      role: "admin",
      workspaceScopes: [],
    });
    const member = await createUser({
      companyId,
      role: "member",
      workspaceScopes: ["equity"],
    });
    const first = randomUUID();
    const second = randomUUID();
    const older = randomUUID();
    const newer = randomUUID();
    const consent = randomUUID();
    const objects = dashboardFixture.objects;
    authEnvironment.query(`
      insert into public.company_keys (company_id, wrapped_key) values (
        '${companyId}', jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
          'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
      );
      insert into public.documents (id, company_id, title, folder, workspace_scope, privileged, created_by)
      values
        ('${first}', '${companyId}', '${title}', 'formation', 'equity', false, '${admin.id}'),
        ('${second}', '${companyId}', '${title}', 'formation', 'equity', false, '${admin.id}');
      insert into public.document_versions (
        id, company_id, document_id, version_number, media_type, size_bytes,
        content_sha256, encrypted_payload, created_by
      )
      select id, '${companyId}', doc, version_number, 'application/pdf', 0, repeat('0', 64),
        jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22)),
        '${admin.id}'
      from (values
        ('${older}'::uuid, '${first}'::uuid, 1),
        ('${newer}'::uuid, '${first}'::uuid, 2),
        ('${consent}'::uuid, '${second}'::uuid, 1)
      ) as fixture(id, doc, version_number);
      do $$
      declare
        grant_row public.memberships;
        proposal jsonb;
        decision jsonb;
        batch jsonb := '${JSON.stringify(objects)}'::jsonb;
      begin
        select * into strict grant_row from public.memberships
        where company_id = '${companyId}' and user_id = '${admin.id}';
        perform set_config('request.jwt.claims',
          jsonb_build_object('sub', grant_row.user_id, 'role', 'authenticated', 'is_anonymous', false)::text, true);
        set local role service_role;
        proposal := public.record_equity_proposal(
          grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
          '${randomUUID()}', 'post_native', 0, batch, '[]', null
        );
        set local role authenticated;
        decision := public.record_equity_decision(
          grant_row.company_id, (proposal ->> 'request_id')::uuid,
          proposal ->> 'review_sha256', 'approve', grant_row.id, grant_row.updated_at
        );
        set local role service_role;
        perform public.commit_equity_posting(
          grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
          (proposal ->> 'request_id')::uuid, (decision ->> 'decision_id')::uuid,
          0, 'post_native', proposal ->> 'review_sha256', proposal ->> 'batch_sha256', batch
        );
        reset role;
      end;
      $$;
    `);
    await use({
      companyId,
      member,
      admin,
      first,
      second,
      older,
      newer,
      consent,
    });
  },
});

async function change(
  page: Page,
  kind: "transfer" | "cancellation",
  certificate: string,
  quantity: string,
) {
  await page.getByLabel("Change type").selectOption(kind);
  await page
    .getByLabel("Source security")
    .selectOption(JSON.stringify(certificate));
  await page.getByLabel("Effective date").fill("2020-03-01");
  await page.getByLabel("Quantity", { exact: true }).fill(quantity);
  if (kind === "cancellation")
    await page.getByLabel("Recorded reason").fill("Recorded retirement.");
}

async function lot(
  page: Page,
  role: "Resulting stock" | "Balance stock",
  suffix: string,
  holder: string,
  quantity: string,
) {
  const group = page.getByRole("group", { name: role, exact: true });
  const issuance = group.getByLabel("Issuance object ID");
  await issuance.fill("fictional-object-" + suffix);
  const security = group.getByLabel("Security ID");
  await security.fill("fictional-security-" + suffix);
  const certificate = group.getByLabel("Certificate ID");
  await certificate.fill("Fictional certificate " + suffix);
  await group.getByLabel("Share quantity").fill(quantity);
  await group.getByLabel("Price per share").fill("1.2500000000");
  await group.getByLabel("Currency (three-letter code)").fill("USD");
  const slot = role === "Resulting stock" ? "result" : "balance";
  const holderField = `stock.${slot}.stakeholder_id`;
  const classField = `stock.${slot}.stock_class_id`;
  const holderSelect = group.locator(`select[name="${holderField}"]`);
  const classSelect = group.locator(`select[name="${classField}"]`);
  const common = JSON.stringify("fictional-dashboard-common");
  await holderSelect.selectOption(JSON.stringify(holder));
  await classSelect.selectOption(common);
}

async function preview(page: Page) {
  const button = page.getByRole("button", { name: "Preview proposal" });
  await expect(button).toBeEnabled({ timeout: 25_000 });
  await button.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Confirm change proposal" }),
  ).toBeFocused({ timeout: 25_000 });
}

async function requestId(page: Page, prefix: string) {
  const result = page.getByRole("status").filter({ hasText: prefix });
  await expect(result).toBeVisible({ timeout: 40_000 });
  const id = (await result.innerText()).match(/Request ([a-f0-9-]+)\./u)?.[1];
  if (!id) throw new Error("The change has no review request.");
  return id;
}

async function openReview(page: Page, request: string) {
  await page.goto("/equity/review");
  await page
    .getByRole("button", { name: `Review request ${request}` })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Exact posting request" }),
  ).toBeVisible({ timeout: 20_000 });
}

test.describe.configure({ timeout: 120_000 });

test("posts exact stock results and rejects a separate change", async ({
  page,
  browser,
  changesCompany,
  authEnvironment,
}) => {
  const { companyId, member, admin, first, second, older, newer, consent } =
    changesCompany;
  const { issuanceA, issuanceB, holderA, holderB } = dashboardFixture;
  await signIn(page, member);
  await page.goto(changesPath);
  await change(page, "transfer", issuanceA.id, "61");
  await lot(page, "Resulting stock", "result", holderB.id, "10.000");
  await page.getByLabel("Enter a retained stock balance").check();
  await lot(page, "Balance stock", "balance", holderA.id, "50.000");

  const previewButton = page.getByRole("button", { name: "Preview proposal" });
  await expect(previewButton).toBeEnabled({ timeout: 25_000 });
  await previewButton.press("Enter");
  const changeForm = page.getByRole("form", { name: "Equity change" });
  await expect(changeForm.getByRole("alert")).toContainText(
    "cannot be replayed",
    { timeout: 25_000 },
  );
  await page.getByLabel("Quantity", { exact: true }).fill("10.000");
  await page
    .getByLabel("Instrument", { exact: true })
    .selectOption(first + "/" + older);
  await page
    .getByLabel("Corporate consent", { exact: true })
    .selectOption(second + "/" + consent);
  await page.getByLabel(/Apply change evidence/u).check();
  await page
    .getByRole("button", { name: "Add issuance evidence" })
    .press("Enter");
  const balanceEvidence = page.getByRole("group", {
    name: "Issuance evidence 1",
  });
  await balanceEvidence
    .getByLabel("Related issuance object ID")
    .selectOption(JSON.stringify("fictional-object-balance"));
  await balanceEvidence
    .getByLabel("Instrument", { exact: true })
    .selectOption(first + "/" + newer);
  await preview(page);
  await expect(page.getByText(older, { exact: false })).toHaveCount(2);
  await expect(page.getByText(newer, { exact: false })).toHaveCount(1);
  const exact = page.getByText("Exact OCF records", { exact: true });
  const source = exact.locator("..").locator("pre");
  const records: unknown = JSON.parse(await source.innerText());
  expect(records).toMatchObject([
    {
      object_type: "TX_STOCK_TRANSFER",
      security_id: issuanceA.security_id,
      resulting_security_ids: ["fictional-security-result"],
      balance_security_id: "fictional-security-balance",
    },
    { stakeholder_id: holderB.id, quantity: "10.000" },
    { stakeholder_id: holderA.id, quantity: "50.000" },
  ]);
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  const request = await requestId(page, "Proposal submitted");

  const stale = await browser.newPage({ baseURL: origin });
  await signIn(stale, member);
  await stale.goto(changesPath);
  await change(stale, "cancellation", issuanceB.id, "20");
  await preview(stale);

  const reviewer = await browser.newPage({ baseURL: origin });
  await signIn(reviewer, admin);
  await openReview(reviewer, request);
  const evidence = reviewer.getByRole("region", {
    name: "Transaction evidence",
  });
  await expect(evidence.getByText(older, { exact: true })).toHaveCount(2);
  await expect(evidence.getByText(newer, { exact: true })).toHaveCount(1);
  await expect(evidence.getByText(consent, { exact: true })).toHaveCount(2);

  function counts() {
    return authEnvironment.query(`
      select count(*) from public.equity_postings where company_id = '${companyId}';
    `);
  }
  expect(counts()).toBe("1");
  await reviewer
    .getByRole("radio", { name: "Approve and post ledger revision 2." })
    .press("Space");
  await reviewer
    .getByRole("button", { name: "Confirm decision" })
    .press("Enter");
  const posted = reviewer.getByText("Posting confirmed. Ledger revision 2.", {
    exact: true,
  });
  await expect(posted).toBeVisible({ timeout: 40_000 });
  expect(counts()).toBe("2");

  const staleSubmit = stale.getByRole("button", { name: "Submit for review" });
  await staleSubmit.press("Enter");
  const staleFeedback = stale.getByRole("alert").filter({
    hasText: "The ledger or your Equity access changed",
  });
  await expect(staleFeedback).toContainText(
    "The ledger or your Equity access changed",
    { timeout: 25_000 },
  );
  await stale.context().close();

  // Same effective date, independent source, newly checked revision.
  await page.goto(changesPath);
  await change(page, "cancellation", issuanceB.id, "20");
  await preview(page);
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  await openReview(reviewer, await requestId(page, "Proposal submitted"));
  await reviewer.getByRole("radio", { name: /Reject/u }).press("Space");
  await reviewer
    .getByRole("button", { name: "Confirm decision" })
    .press("Enter");
  const rejected = reviewer.getByText("Rejection recorded.", { exact: true });
  await expect(rejected).toBeVisible({ timeout: 25_000 });
  expect(counts()).toBe("2");
  await reviewer.context().close();
});

test("links evidence to issuance IDs that differ by a line break", async ({
  page,
  changesCompany,
}) => {
  const { member, first, older, newer } = changesCompany;
  const { issuanceA, holderB } = dashboardFixture;
  const plainId = "fictional-advanced-issuance";
  const lineBreakId = "fictional-advanced-\nissuance";
  const date = "2020-03-01";
  await signIn(page, member);
  await page.goto(changesPath);
  await change(page, "transfer", issuanceA.id, "10");
  await page.getByLabel("Enter advanced OCF issuance records").check();
  await page
    .getByLabel("Advanced OCF issuance records", { exact: true })
    .fill(
      JSON.stringify({
        results: [
          {
            ...issuanceA,
            id: plainId,
            security_id: "fictional-advanced-security-a",
            custom_id: "C-3",
            stakeholder_id: holderB.id,
            date,
            quantity: "4",
          },
          {
            ...issuanceA,
            id: lineBreakId,
            security_id: "fictional-advanced-security-b",
            custom_id: "C-4",
            stakeholder_id: holderB.id,
            date,
            quantity: "6",
          },
        ],
        balance: {
          ...issuanceA,
          id: "fictional-advanced-balance",
          security_id: "fictional-advanced-security-c",
          custom_id: "C-5",
          date,
          quantity: "50",
        },
      }),
    );

  const add = page.getByRole("button", { name: "Add issuance evidence" });
  for (const [index, id, version] of [
    [1, plainId, older],
    [2, lineBreakId, newer],
  ] as const) {
    await add.press("Enter");
    const group = page.getByRole("group", {
      name: "Issuance evidence " + index,
    });
    await group.getByLabel("Related issuance object ID").selectOption({
      label: JSON.stringify(id) + " · Resulting issuance",
    });
    await group
      .getByLabel("Instrument", { exact: true })
      .selectOption(first + "/" + version);
  }

  await preview(page);
  const evidence = page.getByRole("region", { name: "Transaction evidence" });
  const plain = evidence
    .locator("dl")
    .filter({ hasText: JSON.stringify(plainId) });
  const escaped = evidence
    .locator("dl")
    .filter({ hasText: JSON.stringify(lineBreakId) });
  await expect(plain).toContainText(older);
  await expect(escaped).toContainText(newer);
  const source = page
    .getByText("Exact OCF records", { exact: true })
    .locator("..")
    .locator("pre");
  const records: unknown = JSON.parse(await source.innerText());
  expect(records).toMatchObject([{}, { id: plainId }, { id: lineBreakId }, {}]);
});

test("retries evidence reads and denies a withdrawn grant", async ({
  page,
  changesCompany,
  authEnvironment,
}) => {
  const { member, companyId, first, older } = changesCompany;
  await signIn(page, member);
  await page.route("**/equity/changes", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await page.goto(changesPath);
  await change(page, "cancellation", dashboardFixture.issuanceB.id, "20");
  const unavailable = page.getByText("Evidence choices are unavailable.");
  await expect(unavailable).toBeVisible();
  const button = page.getByRole("button", { name: "Preview proposal" });
  await expect(button).toBeDisabled();
  await page.unroute("**/equity/changes");
  await page
    .getByRole("button", { name: "Retry loading evidence" })
    .press("Enter");
  await expect(button).toBeEnabled({ timeout: 25_000 });
  const instrument = page.getByLabel("Instrument", { exact: true });
  await instrument.selectOption(first + "/" + older);
  await change(page, "cancellation", dashboardFixture.issuanceA.id, "60");
  await expect(instrument).toHaveValue("");
  authEnvironment.query(`
    update public.memberships set workspace_scopes = array['record']::text[]
    where company_id = '${companyId}' and user_id = '${member.id}';
  `);
  await button.press("Enter");
  const affectedForm = page.getByRole("form", { name: "Equity change" });
  await expect(affectedForm.getByRole("alert")).toContainText(
    "The ledger or your Equity access changed",
    { timeout: 25_000 },
  );
  await page.reload();
  const denied = page.getByText("Equity proposal access required");
  await expect(denied).toBeVisible();
});

test("keeps an unconfirmed reference after a separate draft", async ({
  page,
  changesCompany,
  authEnvironment,
}) => {
  const { member, companyId } = changesCompany;
  await signIn(page, member);
  await page.goto(changesPath);
  await change(page, "cancellation", dashboardFixture.issuanceB.id, "20");
  await preview(page);
  await page.route("**/equity/changes", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  const uncertainty = page.getByText(/Submission unconfirmed\. Submission/u);
  await expect(uncertainty).toBeVisible({ timeout: 25_000 });
  await page.unroute("**/equity/changes");
  await page.reload();
  const recovery = page.getByRole("region", {
    name: "Recover change submission",
  });
  await recovery
    .getByRole("button", { name: "Check submission status" })
    .press("Enter");
  const recoveryMessage = recovery.getByRole("alert");
  await expect(recoveryMessage).toContainText("still unconfirmed");
  await recovery
    .getByRole("button", { name: "Start a separate draft" })
    .press("Enter");
  await expect(recovery).toBeVisible();
  await change(page, "cancellation", dashboardFixture.issuanceB.id, "20");
  await preview(page);
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  await requestId(page, "Proposal submitted");
  await page.reload();
  await expect(recovery).toBeVisible();
  const proposals = authEnvironment.query(`
    select count(*) from public.equity_proposals where company_id = '${companyId}';
  `);
  expect(proposals).toBe("2");
});
