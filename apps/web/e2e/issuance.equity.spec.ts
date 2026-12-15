import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import {
  expect,
  signIn,
  test as base,
  type AuthFixtureUser,
} from "./auth.fixture";
import { dashboardFixture } from "./equity-dashboard-fixture";

const issuancePath = "/equity/issuance";
const title = "Fictional agreement";
const issuanceOrigin = "http://127.0.0.1:3400";

const test = base.extend<{
  issuanceCompany: {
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
  issuanceCompany: async (
    { createCompany, createUser, authEnvironment },
    use,
  ) => {
    const companyId = await createCompany("Fictional Issuance Company");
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

async function commonFields(page: Page) {
  await page.getByLabel("Stakeholder", { exact: true }).selectOption({
    label: 'Fictional investor · "fictional-dashboard-holder-b"',
  });
  await page.getByLabel("Issuance date").fill("2020-02-29");
  await page.getByLabel("Instrument reference").fill("Fictional C-3");
  await page.getByLabel("Stock class", { exact: true }).selectOption({
    label: 'Fictional class · "fictional-dashboard-common"',
  });
  const shares = page.getByLabel("Whole shares");
  await shares.fill("2.0000000000");
  const valid = await shares.evaluate(
    (input) => input instanceof HTMLInputElement && input.validity.valid,
  );
  expect(valid).toBe(true);
  await page.getByLabel("Share price", { exact: true }).fill("1.2300000000");
  await page.getByLabel("Share price currency").fill("USD");
}

async function preview(page: Page) {
  const button = page.getByRole("button", { name: "Preview proposal" });
  await expect(button).toBeEnabled({ timeout: 25_000 });
  await button.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Confirm issuance proposal" }),
  ).toBeFocused({ timeout: 25_000 });
}

async function requestId(page: Page, prefix: string) {
  const result = page.getByRole("status").filter({ hasText: prefix });
  await expect(result).toBeVisible({ timeout: 40_000 });
  const id = (await result.innerText()).match(/Request ([a-f0-9-]+)\./u)?.[1];
  if (!id) throw new Error("The issuance has no review request.");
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

test("reviews and posts exact evidence by keyboard", async ({
  page,
  browser,
  issuanceCompany,
  authEnvironment,
}) => {
  const { companyId, member, admin, first, second, older, consent, newer } =
    issuanceCompany;
  await signIn(page, member);
  await page.goto(issuancePath);
  await commonFields(page);
  await page
    .getByLabel("Cost basis (optional)", { exact: true })
    .fill("0.0100000000");
  await page.getByLabel("Cost basis currency (optional)").fill("USD");
  await page.getByRole("checkbox", { name: "Founder stock" }).check();

  const instrument = page.getByLabel("Instrument", { exact: true });
  const evidenceConsent = page.getByLabel("Corporate consent", {
    exact: true,
  });
  await instrument.selectOption(first + "/" + older);
  await evidenceConsent.selectOption(second + "/" + consent);
  await expect(instrument).not.toHaveValue(first + "/" + newer);
  await page.getByRole("checkbox", { name: /Record this instrument/u }).check();
  await page.getByLabel("Financing name").fill("Fictional completed financing");
  await page.getByLabel("Financing date").fill("2020-03-01");
  await page.getByLabel("Additional posted instruments").selectOption({
    label: `C-1 · Fictional investor · 2020-01-02 · "${dashboardFixture.issuanceA.id}"`,
  });

  await preview(page);
  await expect(page.getByText(older, { exact: false })).toBeVisible();
  await expect(page.getByText(consent, { exact: false })).toBeVisible();
  const records: unknown = JSON.parse(await page.locator("pre").innerText());
  expect(records).toMatchObject([
    {
      stakeholder_id: dashboardFixture.holderB.id,
      share_price: { amount: "1.2300000000", currency: "USD" },
      cost_basis: { amount: "0.0100000000", currency: "USD" },
      issuance_type: "FOUNDERS_STOCK",
    },
    {
      object_type: "FINANCING",
      issuance_ids: [expect.any(String), dashboardFixture.issuanceA.id],
    },
  ]);
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  const request = await requestId(page, "Proposal submitted");
  await page.goto("/equity/review");
  await expect(page.getByText("Administrator access required")).toBeVisible();
  const postingCount = authEnvironment.query(`
    select count(*) from public.equity_postings where company_id = '${companyId}';
  `);
  expect(postingCount).toBe("1");

  const reviewer = await browser.newPage({ baseURL: issuanceOrigin });
  await signIn(reviewer, admin);
  await openReview(reviewer, request);
  const exactEvidence = reviewer.getByRole("region", {
    name: "Transaction evidence",
  });
  await expect(exactEvidence.getByText(older, { exact: true })).toBeVisible();
  await expect(exactEvidence.getByText(consent, { exact: true })).toBeVisible();
  await expect(exactEvidence.getByText(newer, { exact: true })).toHaveCount(0);
  await reviewer
    .getByRole("radio", { name: "Approve and post ledger revision 2." })
    .press("Space");
  await reviewer
    .getByRole("button", { name: "Confirm decision" })
    .press("Enter");
  await expect(
    reviewer.getByText("Posting confirmed. Ledger revision 2.", {
      exact: true,
    }),
  ).toBeVisible({ timeout: 40_000 });
  const matches = authEnvironment.query(`
    select count(*) from public.ocf_objects
    where company_id = '${companyId}' and ledger_revision = 2
      and payload -> 'share_price' ->> 'amount' = '1.2300000000';
  `);
  expect(matches).toBe("1");
  await reviewer.context().close();
});

test("recovers a SAFE after navigation and records rejection", async ({
  page,
  browser,
  issuanceCompany,
  authEnvironment,
}) => {
  const { companyId, member, admin } = issuanceCompany;
  await signIn(page, member);
  await page.goto(issuancePath);
  await page.getByLabel("Proposal type").selectOption("note");
  await page.getByLabel("Stakeholder").selectOption({
    label: 'Fictional investor · "fictional-dashboard-holder-b"',
  });
  await page.getByLabel("Issuance date").fill("2020-02-29");
  await page.getByLabel("Instrument reference").fill("Fictional note");
  await page.getByLabel("Principal amount").fill("200.0000000");
  await page.getByLabel("Currency (three uppercase letters)").fill("USD");
  await page.getByLabel("Seniority (1 is highest)").fill("1");
  await page.getByLabel("Conversion trigger").selectOption("AUTOMATIC_ON_DATE");
  await page.getByLabel("Trigger date").fill("2021-02-28");
  await page.getByLabel("Conversion target").selectOption("future");
  await page.getByLabel("Day count convention").selectOption("ACTUAL_365");
  await page.getByLabel("Interest payout").selectOption("DEFERRED");
  await page.getByLabel("Interest accrual period").selectOption("DAILY");
  await page.getByLabel("Interest compounding").selectOption("SIMPLE");
  await page.getByLabel("Number of interest rate periods").selectOption("1");
  await page.getByLabel("Interest rate (decimal fraction)").fill("0.0612500");
  await page.getByLabel("Accrual start date").fill("2020-02-29");
  await preview(page);
  const note: unknown = JSON.parse(await page.locator("pre").innerText());
  expect(note).toMatchObject([
    {
      convertible_type: "NOTE",
      investment_amount: { amount: "200.0000000", currency: "USD" },
      conversion_triggers: [
        {
          trigger_date: "2021-02-28",
          conversion_right: {
            conversion_mechanism: {
              interest_rates: [
                { rate: "0.0612500", accrual_start_date: "2020-02-29" },
              ],
            },
          },
        },
      ],
    },
  ]);
  await page.getByRole("button", { name: "Edit proposal" }).press("Enter");
  await page.getByLabel("Proposal type").selectOption("safe");
  await page.getByLabel("Stakeholder").selectOption({
    label: 'Fictional investor · "fictional-dashboard-holder-a"',
  });
  await page.getByLabel("Issuance date").fill("2020-02-29");
  await page.getByLabel("Instrument reference").fill("Fictional SAFE");
  await page.getByLabel("Investment amount").fill("100.1200000");
  await page.getByLabel("Currency (three uppercase letters)").fill("USD");
  await page.getByLabel("Seniority (1 is highest)").fill("2");
  await page
    .getByLabel("Conversion trigger")
    .selectOption("AUTOMATIC_ON_CONDITION");
  await page.getByLabel("Trigger condition").fill("Clause A\nClause B");
  await page.getByLabel("Conversion target").selectOption("future");
  await page.getByLabel("Most favored nation (MFN)").selectOption("no");
  await preview(page);
  await expect(page.getByText("Missing instrument evidence")).toBeVisible();
  await expect(
    page.getByText("Missing corporate consent evidence"),
  ).toBeVisible();
  const records: unknown = JSON.parse(await page.locator("pre").innerText());
  expect(records).toMatchObject([
    {
      convertible_type: "SAFE",
      investment_amount: { amount: "100.1200000", currency: "USD" },
      conversion_triggers: [{ trigger_condition: "Clause A\nClause B" }],
    },
  ]);

  let acknowledgements = 0;
  await page.route("**/equity/issuance", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    const result = await route.fetch({ timeout: 40_000 });
    await result.dispose();
    await route.abort();
    acknowledgements += 1;
  });
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  await expect(page.getByText(/Submission unconfirmed/u)).toBeVisible({
    timeout: 45_000,
  });
  const retry = page.getByRole("button", { name: "Retry same submission" });
  await retry.press("Enter");
  await expect.poll(() => acknowledgements, { timeout: 45_000 }).toBe(2);
  await expect(retry).toBeEnabled();
  await page.unroute("**/equity/issuance");
  await page
    .getByRole("button", { name: "Start a separate draft" })
    .press("Enter");
  await expect(page.getByLabel("Instrument reference")).toHaveValue("");
  await page.goto("/equity");
  await page.goto(issuancePath);
  await page
    .getByRole("button", { name: "Check submission status" })
    .press("Enter");
  const request = await requestId(page, "awaiting an administrator decision");

  const reviewer = await browser.newPage({ baseURL: issuanceOrigin });
  await signIn(reviewer, admin);
  await openReview(reviewer, request);
  await reviewer
    .getByRole("radio", { name: /Reject and close this request/u })
    .press("Space");
  await reviewer
    .getByRole("button", { name: "Confirm decision" })
    .press("Enter");
  await expect(
    reviewer.getByText("Rejection recorded.", { exact: true }),
  ).toBeVisible({ timeout: 25_000 });
  const decision = authEnvironment.query(`
    select count(*) = 2 and count(*) filter (where decision = 'reject') = 1
    from public.equity_decisions where company_id = '${companyId}';
  `);
  expect(decision).toBe("t");
  const proposals = authEnvironment.query(`
    select count(*) from public.equity_proposals where company_id = '${companyId}';
  `);
  expect(proposals).toBe("2");
  await reviewer.context().close();
});

test("denies out-of-scope proposers and unavailable evidence versions", async ({
  page,
  browser,
  createUser,
  issuanceCompany,
  authEnvironment,
}) => {
  const { companyId, member, first } = issuanceCompany;
  const outsider = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  await signIn(page, outsider);
  await page.goto(issuancePath);
  await expect(page.getByText("Equity proposal access required")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Preview proposal" }),
  ).toHaveCount(0);

  const proposer = await browser.newPage({ baseURL: issuanceOrigin });
  await signIn(proposer, member);
  await proposer.goto(issuancePath);
  await commonFields(proposer);
  const action = proposer.getByRole("button", { name: "Preview proposal" });
  await expect(action).toBeEnabled({ timeout: 25_000 });
  await action.evaluate((button, documentId) => {
    const form = button.closest("form");
    const value = form?.querySelector<HTMLInputElement>(
      'input[name="evidence"]',
    );
    if (!value) throw new Error("The evidence reference field is missing.");
    value.value = JSON.stringify({
      instrument: { documentId, versionId: crypto.randomUUID(), page: 0 },
      consent: null,
    });
    form?.requestSubmit();
  }, first);
  await expect(
    proposer.getByRole("alert").filter({
      hasText: "An evidence version is unavailable",
    }),
  ).toBeVisible({ timeout: 25_000 });
  await expect(
    proposer.getByRole("button", { name: "Submit for review" }),
  ).toHaveCount(0);
  authEnvironment.query(`
    update public.memberships set workspace_scopes = array['record']::text[]
    where company_id = '${companyId}' and user_id = '${member.id}';
  `);
  await action.press("Enter");
  await expect(
    proposer.getByRole("alert").filter({
      hasText: "The ledger or your Equity access changed",
    }),
  ).toBeVisible({ timeout: 25_000 });
  await proposer.context().close();
});

test("keeps a request lost before dispatch available after a separate submission", async ({
  page,
  issuanceCompany,
  authEnvironment,
}) => {
  const { member, companyId } = issuanceCompany;
  await signIn(page, member);
  await page.goto(issuancePath);
  await commonFields(page);
  await preview(page);
  let aborted = 0;
  await page.route("**/equity/issuance", async (route) => {
    if (route.request().method() === "POST") {
      aborted += 1;
      await route.abort();
    } else {
      await route.continue();
    }
  });
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  const uncertainty = page.getByText(/Submission unconfirmed\. Submission/u);
  await expect(uncertainty).toBeVisible({ timeout: 25_000 });
  const submission = (await uncertainty.innerText()).match(
    /Submission ([a-f0-9-]+)\./u,
  )?.[1];
  if (!submission) throw new Error("The original reference is missing.");
  expect(aborted).toBe(1);
  await page.unroute("**/equity/issuance");
  await page.reload();

  const recovery = page
    .getByRole("region", { name: "Recover issuance submission" })
    .filter({ hasText: submission });
  await expect(recovery.getByText(submission, { exact: false })).toBeVisible();
  await recovery
    .getByRole("button", { name: "Check submission status" })
    .press("Enter");
  await expect(recovery.getByRole("alert")).toContainText("still unconfirmed");
  await recovery
    .getByRole("button", { name: "Start a separate draft" })
    .press("Enter");
  await expect(page.getByLabel("Instrument reference")).toHaveValue("");
  await expect(recovery.getByText(submission, { exact: false })).toBeVisible();
  await commonFields(page);
  await page
    .getByLabel("Instrument reference")
    .fill("Fictional separate draft");
  await preview(page);
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  await requestId(page, "Proposal submitted");

  await page.reload();
  await expect(recovery.getByText(submission, { exact: false })).toBeVisible();
  await recovery
    .getByRole("button", { name: "Check submission status" })
    .press("Enter");
  await expect(recovery.getByRole("alert")).toContainText("still unconfirmed");
  const proposals = authEnvironment.query(`
    select count(*) = 2 and count(*) filter (where submission_id = '${submission}') = 0
    from public.equity_proposals where company_id = '${companyId}';
  `);
  expect(proposals).toBe("t");
});

test("blocks preview while the evidence catalog is pending or unavailable", async ({
  page,
  issuanceCompany,
}) => {
  await signIn(page, issuanceCompany.member);
  let failCatalog: () => void = () => {};
  const heldCatalog = new Promise<void>((resolve) => {
    failCatalog = resolve;
  });
  await page.route("**/equity/issuance", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    await heldCatalog;
    await route.abort();
  });
  await page.goto(issuancePath);
  await commonFields(page);

  const button = page.getByRole("button", { name: "Preview proposal" });
  await expect(page.getByText("Loading evidence choices…")).toBeVisible();
  await expect(button).toBeDisabled();
  failCatalog();
  await expect(
    page.getByRole("alert").filter({
      hasText: "Evidence choices are unavailable.",
    }),
  ).toBeVisible();
  await expect(button).toBeDisabled();
  await expect(
    page.getByRole("heading", { name: "Confirm issuance proposal" }),
  ).toHaveCount(0);

  await page.unroute("**/equity/issuance");
  await page.getByRole("button", { name: "Retry loading evidence" }).click();
  await preview(page);
  await expect(page.getByText("Missing instrument evidence")).toBeVisible();
  await expect(
    page.getByText("Missing corporate consent evidence"),
  ).toBeVisible();
});
