import type { Page } from "@playwright/test";
import { expect, signIn, test } from "./auth.fixture";

const setupPath = "/equity/setup";

async function fillIssuer(page: Page, name: string) {
  const issuerName = page.getByLabel("Issuer legal name");
  await expect(issuerName).toBeVisible({ timeout: 15_000 });
  await issuerName.fill(name);
  await page.getByLabel("Formation date", { exact: true }).fill("2026-01-01");
  await page.getByLabel("Formation country code").fill("US");
  await page.getByLabel("Initial authorized shares").fill("9007199254741999");
}

async function fillClass(page: Page, prefix: string, amount: string) {
  await page.getByLabel("Record type").selectOption("class");
  await page.getByLabel("Class name").fill("Fictional Common");
  await page.getByLabel("Class type").selectOption("COMMON");
  await page.getByLabel("Security ID prefix").fill(prefix);
  await page.getByLabel("Initial authorized shares").fill(amount);
  await page.getByLabel("Votes per share").fill("1");
  await page.getByLabel("Seniority").fill("1");
}

async function preview(page: Page) {
  await page.getByRole("button", { name: "Preview proposal" }).press("Enter");
  const heading = page.getByRole("heading", { name: "Confirm setup proposal" });
  await expect(heading).toBeFocused({ timeout: 20_000 });
}

async function submit(page: Page) {
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  return submittedRequest(page);
}

async function submittedRequest(page: Page) {
  const status = page.getByRole("status").filter({
    hasText: "Proposal submitted for administrator review.",
  });
  await expect(status).toBeVisible({ timeout: 35_000 });
  const notice = await status.innerText();
  const request = notice.match(/Request ([a-f0-9-]+)\./u)?.[1];
  if (!request) throw new Error("The setup submission has no review request.");
  return request;
}

async function interceptFirstAcknowledgement(
  page: Page,
  replyAfterNavigation = false,
) {
  const attempt = {
    recorded: false,
    replied: false,
    submissions: 0,
    references: [] as { key: string; id: string | null }[],
  };
  await page.route("**/equity/setup", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    attempt.submissions += 1;
    if (attempt.submissions !== 1) {
      await route.continue();
      return;
    }

    try {
      attempt.references = await page.evaluate(() =>
        Object.keys(sessionStorage)
          .filter((key) => key.startsWith("opencharter.equity.setup:"))
          .map((key) => ({ key, id: sessionStorage.getItem(key) })),
      );
      const response = await route.fetch({ timeout: 45_000 });
      try {
        attempt.recorded = response.ok();
        if (replyAfterNavigation) {
          await page.waitForURL("**/equity");
          await route.fulfill({ response });
        } else {
          await route.abort();
        }
        attempt.replied = true;
      } finally {
        await response.dispose();
      }
    } catch (error) {
      if (!attempt.replied) await route.abort();
      throw error;
    }
  });
  return attempt;
}

async function unconfirmedSubmission(page: Page) {
  const notice = page.getByRole("alert").filter({
    hasText: "Submission unconfirmed.",
  });
  await expect(notice).toBeVisible({ timeout: 50_000 });
  const message = await notice.innerText();
  const submissionId = message.match(/Submission ([a-f0-9-]+)\./u)?.[1];
  if (!submissionId)
    throw new Error("The unconfirmed proposal has no submission ID.");
  return submissionId;
}

async function approve(admin: Page, requestId: string, revision: number) {
  await admin.goto("/equity/review");
  await admin
    .getByRole("button", { name: `Review request ${requestId}`, exact: true })
    .press("Enter");
  const choice = `Approve and post ledger revision ${revision}.`;
  await admin.getByRole("radio", { name: choice }).press("Space");
  await admin.getByRole("button", { name: "Confirm decision" }).press("Enter");
  await expect(
    admin.getByText(`Posting confirmed. Ledger revision ${revision}.`, {
      exact: true,
    }),
  ).toBeVisible({ timeout: 40_000 });
}

test("a member proposes an issuer and dependent records", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  test.setTimeout(180_000);
  const companyId = await createCompany("Fictional Native Setup Company");
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record", "equity"],
  });
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  const { query } = authEnvironment;

  await signIn(page, member);
  await page.goto(setupPath);
  await expect(page.getByLabel("Record type")).toHaveCount(0);
  await fillIssuer(page, "Fictional Lunar Terns");
  const subdivision = page.getByLabel("Formation subdivision code");
  await subdivision.fill("California");
  await page.getByRole("button", { name: "Preview proposal" }).press("Enter");
  await expect(subdivision).toBeFocused();
  await expect(subdivision).toHaveAttribute("aria-invalid", "true");
  await expect(subdivision).toHaveAccessibleDescription(
    "Enter one to three uppercase letters or digits.",
  );
  await subdivision.fill("CA");
  await preview(page);
  await expect(page.locator("pre")).toContainText(
    '"country_subdivision_of_formation": "CA"',
  );
  expect(
    query(`
      select count(*) from public.equity_proposals where company_id = '${companyId}';
    `),
  ).toBe("0");
  await page.getByRole("button", { name: "Edit record" }).press("Enter");
  await expect(page.getByLabel("Issuer legal name")).toHaveValue(
    "Fictional Lunar Terns",
  );
  await preview(page);
  const stale = await page.context().newPage();
  await stale.goto(setupPath);
  await fillIssuer(stale, "Fictional Stale Issuer");
  await preview(stale);
  const issuer = await submit(page);
  expect(
    query(`
      select count(*) from public.ocf_objects where company_id = '${companyId}';
    `),
  ).toBe("0");
  const url = new URL(page.url());
  expect(url.pathname + url.search).toBe(setupPath);
  await expect(
    page.getByRole("link", { name: "Review posting requests" }),
  ).toHaveCount(0);

  const browser = page.context().browser();
  if (!browser) throw new Error("The test browser is unavailable.");
  const adminContext = await browser.newContext({ baseURL: url.origin });
  let firstClass: string;
  let secondClass: string;
  try {
    const adminPage = await adminContext.newPage();
    await signIn(adminPage, admin);
    await approve(adminPage, issuer, 1);
    const stage = stale.getByRole("button", { name: "Submit for review" });
    await stage.press("Enter");
    const staleAlert = stale.getByRole("alert").filter({
      hasText: "The ledger or your Equity access changed",
    });
    await expect(staleAlert).toBeVisible();
    await stale.close();

    await page.reload();
    await fillClass(page, "C-1-", "9007199254740993.000");
    await page.getByLabel("Board approval date").fill("2026-01-01");
    await preview(page);
    await expect(page.getByText(/9007199254740993\.000/u)).toBeVisible();
    const stockClass = await submit(page);
    await approve(adminPage, stockClass, 2);
    firstClass = query(`
      select objects -> 0 ->> 'id' from public.equity_proposals
      where company_id = '${companyId}' and id = '${stockClass}';
    `);

    await page.reload();
    await fillClass(page, "C-2-", "1000");
    await preview(page);
    const duplicateName = await submit(page);
    await approve(adminPage, duplicateName, 3);
    secondClass = query(`
      select objects -> 0 ->> 'id' from public.equity_proposals
      where company_id = '${companyId}' and id = '${duplicateName}';
    `);
  } finally {
    await adminContext.close();
  }

  await page.reload();
  await page.getByLabel("Record type").selectOption("plan");
  await page.getByLabel("Plan name").fill("Fictional Employee Plan");
  await page.getByLabel("Initial share reserve").fill("100.000");
  await expect(
    page.getByLabel(`Fictional Common (${secondClass})`),
  ).toBeVisible();
  await page.getByLabel(`Fictional Common (${firstClass})`).check();
  await page.getByLabel("Board approval date").fill("2026-01-01");
  await preview(page);
  const exactSource = page.locator("pre");
  const planSource = JSON.parse(await exactSource.innerText());
  expect(planSource[0].stock_class_ids).toEqual([firstClass]);
  const plan = await submit(page);
  expect(
    query(`
      select objects -> 0 -> 'stock_class_ids' ->> 0 from public.equity_proposals
      where company_id = '${companyId}' and id = '${plan}';
    `),
  ).toBe(firstClass);

  await page.reload();
  await page.getByLabel("Record type").selectOption("valuation");
  const stock = page.getByLabel("Posted stock class");
  await stock.selectOption({ label: `Fictional Common (${secondClass})` });
  await page.getByLabel("Valuation effective date").fill("2026-01-02");
  await page.getByLabel("Price per share").fill("0.1234567890");
  await page.getByLabel("Currency code").fill("USD");
  await preview(page);
  const valuationSource = JSON.parse(await exactSource.innerText());
  expect(valuationSource[0].stock_class_id).toBe(secondClass);
  const valuation = await submit(page);
  expect(
    query(`
      select objects -> 0 ->> 'stock_class_id' from public.equity_proposals
      where company_id = '${companyId}' and id = '${valuation}';
    `),
  ).toBe(secondClass);

  await page.reload();
  await page.getByLabel("Record type").selectOption("class-authorization");
  await stock.selectOption({ label: `Fictional Common (${secondClass})` });
  const authorizationDate = page.getByLabel("Authorization effective date");
  await authorizationDate.fill("2025-12-31");
  await page.getByLabel("Replacement authorized shares").fill("1001");
  await page.getByRole("button", { name: "Preview proposal" }).press("Enter");
  await expect(authorizationDate).toHaveAccessibleDescription(
    /after issuer formation/u,
  );
  await authorizationDate.fill("2026-01-03");
  await preview(page);
  const adjustmentSource = JSON.parse(await exactSource.innerText());
  expect(adjustmentSource[0].stock_class_id).toBe(secondClass);
  const adjustment = await submit(page);
  expect(
    query(`
      select objects -> 0 ->> 'stock_class_id' from public.equity_proposals
      where company_id = '${companyId}' and id = '${adjustment}';
    `),
  ).toBe(secondClass);

  await page.reload();
  await page.getByLabel("Record type").selectOption("stock-vesting");
  await page.getByLabel("Terms name").fill("Fictional stock terms");
  await page.getByLabel("Description").fill("Vests over four installments");
  const allocation = page.getByLabel("Share allocation");
  await allocation.selectOption("CUMULATIVE_ROUND_DOWN");
  await page.getByLabel("Number of installments").fill("4");
  await page.getByLabel("Time between installments").fill("1");
  await page.getByLabel("Installment time unit").selectOption("DAYS");
  const cliff = page.getByLabel("Cliff installment number");
  await cliff.fill("5");
  await page.getByRole("button", { name: "Preview proposal" }).press("Enter");
  const vesting = page.getByRole("form", {
    name: "Restricted stock vesting terms (OCF v1)",
  });
  const cliffError =
    "The cliff installment cannot exceed the number of installments.";
  await expect(vesting.getByRole("alert")).toHaveText(cliffError);
  await expect(cliff).toHaveAccessibleDescription(cliffError);
  await expect(cliff).toHaveAttribute("aria-invalid", "true");
  await expect(cliff).toBeFocused();
  await expect(allocation).toHaveValue("CUMULATIVE_ROUND_DOWN");
  await expect(page.getByLabel("Installment time unit")).toHaveValue("DAYS");
  await cliff.fill("2");
  await preview(page);
  await expect(page.getByText(/vesting_conditions/u)).toBeVisible();
  await submit(page);

  await page.reload();
  await page.getByLabel("Record type").selectOption("option-vesting");
  await page.getByLabel("Template label").fill("Fictional option schedule");
  await page.getByLabel("Number of installments").fill("48");
  await page.getByLabel("Time between installments").fill("1");
  await page.getByLabel("Installment time unit").selectOption("MONTHS");
  const monthly = page.getByLabel("Monthly vesting day");
  await monthly.selectOption("LAST_DAY_OF_MONTH");
  await preview(page);
  await expect(page.getByText(/statements/u)).toBeVisible();
  await submit(page);

  expect(
    query(`
      select count(*) from public.ocf_objects where company_id = '${companyId}';
    `),
    "only the issuer and two classes have posted",
  ).toBe("3");
  expect(
    query(`
      select count(*) from public.equity_proposals where company_id = '${companyId}';
    `),
    "each submitted review has one request",
  ).toBe("8");
});

test("directory selections are scoped and versioned", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  test.setTimeout(100_000);
  const companyId = await createCompany("Fictional Profile Setup Company");
  const foreignCompany = await createCompany("Fictional Foreign Company");
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  const { query } = authEnvironment;
  query(`
    begin;
    set local request.jwt.claim.sub = '${admin.id}';
    insert into public.people
      (company_id, name, created_by, created_at, updated_at)
    values
      ('${companyId}', 'Fictional Local Person', '${admin.id}', now(), now()),
      ('${foreignCompany}', 'Fictional Foreign Person', '${admin.id}', now(), now());
    commit;
  `);

  await signIn(page, admin);
  await page.goto(setupPath);
  await fillIssuer(page, "Fictional Directory Issuer");
  await preview(page);
  const issuer = await submit(page);
  await approve(page, issuer, 1);
  await page.goto(setupPath);
  await page.getByLabel("Record type").selectOption("stakeholder");
  await page.getByLabel("Name source").selectOption("person");
  const profile = page.getByLabel("Directory profile");
  await page.getByRole("button", { name: "Load directory profiles" }).click();
  await expect(
    profile.getByRole("option", { name: "Fictional Local Person" }),
  ).toHaveCount(1);
  await expect(
    profile.getByRole("option", { name: "Fictional Foreign Person" }),
  ).toHaveCount(0);
  await profile.selectOption({ label: "Fictional Local Person" });
  await preview(page);
  query(`
    begin;
    set local request.jwt.claim.sub = '${admin.id}';
    update public.people set name = 'Fictional Renamed Person', updated_at = now()
    where company_id = '${companyId}';
    commit;
  `);
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  const staleAlert = page.getByRole("alert").filter({
    hasText: "profile changed or is unavailable",
  });
  await expect(staleAlert).toBeVisible();
  await page.getByRole("button", { name: "Reload setup" }).click();
  await page.getByLabel("Name source").selectOption("person");
  await page.getByRole("button", { name: "Load directory profiles" }).click();
  await profile.selectOption({ label: "Fictional Renamed Person" });
  await preview(page);
  await submit(page);
  expect(
    query(`
      select count(*) from public.equity_proposals where company_id = '${companyId}';
    `),
  ).toBe("2");
  expect(new URL(page.url()).search).toBe("");
});

test("setup retries a lost acknowledgement", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  test.setTimeout(100_000);
  const companyId = await createCompany("Fictional Setup Retry Company");
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  await signIn(page, admin);
  await page.goto(setupPath);
  await fillIssuer(page, "Fictional Retry Issuer");
  await preview(page);
  const exactSource = page.locator("pre");
  const originalSource = await exactSource.innerText();

  const attempt = await interceptFirstAcknowledgement(page);
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  const submissionId = await unconfirmedSubmission(page);
  expect(attempt.recorded).toBe(true);
  expect(attempt.submissions).toBe(1);
  await expect(
    page.getByText(/Proposal submitted for administrator review/u),
  ).toHaveCount(0);
  const reload = page.getByRole("button", { name: "Reload setup" });
  await expect(reload).toHaveCount(0);
  expect(await exactSource.innerText()).toBe(originalSource);

  const { query } = authEnvironment;
  const originalRequest = query(`
    select id from public.equity_proposals
    where company_id = '${companyId}' and submission_id = '${submissionId}';
  `);
  expect(originalRequest).toMatch(/^[a-f0-9-]{36}$/u);
  const retry = page.getByRole("button", { name: "Retry same submission" });
  await retry.press("Enter");
  expect(await submittedRequest(page)).toBe(originalRequest);
  expect(attempt.submissions).toBe(2);
  expect(
    query(`
      select count(*) from public.equity_proposals where company_id = '${companyId}';
    `),
  ).toBe("1");
  expect(new URL(page.url()).search).toBe("");
});

test("setup retains the reference when navigating during submission", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  test.setTimeout(100_000);
  const companyId = await createCompany("Fictional Pending Setup Company");
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  await signIn(page, member);
  await page.goto(setupPath);
  await fillIssuer(page, "Fictional Delayed Issuer");
  await preview(page);

  const attempt = await interceptFirstAcknowledgement(page, true);
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  await expect.poll(() => attempt.recorded, { timeout: 45_000 }).toBe(true);
  await expect(
    page.getByRole("status").filter({ hasText: "Submitting the proposal" }),
  ).toBeVisible();
  expect(attempt.replied).toBe(false);
  const submissionId = attempt.references[0]?.id;
  expect(submissionId).toMatch(/^[a-f0-9-]{36}$/u);

  // A document navigation can interrupt the pending server action.
  await page.goto("/equity");
  await expect.poll(() => attempt.replied).toBe(true);
  await page.goto(setupPath);
  await page.reload();
  const recovered = page.getByRole("region", {
    name: "Recover setup submission",
  });
  await expect(
    recovered.getByText(`Submission ${submissionId}.`, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Preview proposal" }),
  ).toHaveCount(0);
  expect(attempt.submissions).toBe(1);

  const { query } = authEnvironment;
  const requestId = query(`
    select id from public.equity_proposals where company_id = '${companyId}';
  `);
  expect(requestId).toMatch(/^[a-f0-9-]{36}$/u);
  await recovered
    .getByRole("button", { name: "Check submission status" })
    .press("Enter");
  const receipt = recovered.getByRole("status");
  await expect(receipt).toContainText(
    "The proposal is recorded and awaiting an administrator decision.",
  );
  await expect(receipt).toContainText(`Request ${requestId}.`);
});

test("setup recovers a lost acknowledgement after posting", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  test.setTimeout(150_000);
  const companyId = await createCompany("Fictional Setup Recovery Company");
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  await signIn(page, member);
  await page.goto(setupPath);
  await fillIssuer(page, "Fictional Recovery Issuer");
  await preview(page);

  const attempt = await interceptFirstAcknowledgement(page);
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  const submissionId = await unconfirmedSubmission(page);
  expect(attempt.recorded).toBe(true);
  expect(attempt.references).toEqual([
    {
      key: expect.stringMatching(/^opencharter\.equity\.setup:[a-f0-9]{64}$/u),
      id: submissionId,
    },
  ]);
  const { query } = authEnvironment;
  const requestId = query(`
    select id from public.equity_proposals
    where company_id = '${companyId}' and submission_id = '${submissionId}';
  `);
  expect(requestId).toMatch(/^[a-f0-9-]{36}$/u);

  await page.getByRole("link", { name: "Back to Equity" }).click();
  await page.waitForURL("**/equity");
  expect(attempt.submissions).toBe(1);
  await page.unroute("**/equity/setup");

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/sign-in");
  await signIn(page, admin);
  await page.goto(setupPath);
  const recovered = page.getByRole("region", {
    name: "Recover setup submission",
  });
  await expect(page.getByLabel("Issuer legal name")).toBeVisible();
  await expect(recovered).toHaveCount(0);
  await approve(page, requestId, 1);
  await page.reload();
  await expect(
    page.getByText("No pending posting requests at this revision."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/sign-in");
  await signIn(page, member);
  await page.goto(setupPath);
  const reference = recovered.getByText(`Submission ${submissionId}.`, {
    exact: true,
  });
  const previewButton = page.getByRole("button", { name: "Preview proposal" });
  const check = recovered.getByRole("button", {
    name: "Check submission status",
  });
  const proceed = recovered.getByRole("button", { name: "Continue to setup" });
  await expect(reference).toBeVisible();
  await expect(previewButton).toHaveCount(0);

  await page.route("**/equity/setup", async (route) => {
    if (route.request().method() === "POST") await route.abort();
    else await route.continue();
  });
  await check.press("Enter");
  await expect(recovered.getByRole("alert")).toContainText(
    "The submission is still unconfirmed.",
  );
  await expect(recovered.getByText(`Request ${requestId}.`)).toHaveCount(0);
  await expect(proceed).toHaveCount(0);
  await expect(previewButton).toHaveCount(0);
  await page.unroute("**/equity/setup");

  await page.reload();
  await expect(reference).toBeVisible();
  await check.press("Enter");
  const receipt = recovered.getByRole("status");
  await expect(receipt).toContainText("The proposal was approved and posted.");
  await expect(receipt).toContainText(`Request ${requestId}.`);
  await expect(receipt).toContainText("Prior ledger revision 0.");
  await expect(page.getByText("Fictional Recovery Issuer")).toHaveCount(0);
  await expect(previewButton).toHaveCount(0);
  await expect(proceed).toBeVisible();

  await proceed.press("Enter");
  await expect(page.getByLabel("Record type")).toBeVisible();
  await expect(recovered).toHaveCount(0);
  const url = new URL(page.url());
  expect(url.pathname + url.search).toBe(setupPath);
  expect(
    query(`
      select count(*) from public.equity_proposals where company_id = '${companyId}';
    `),
  ).toBe("1");
  expect(
    query(`
      select count(*) from public.equity_postings where company_id = '${companyId}';
    `),
  ).toBe("1");
});

function expectSetupWrites(
  query: (sql: string) => string,
  companyId: string,
  proposals: number,
) {
  const counts = query(`
    select json_build_array(
      (select count(*) from public.equity_proposals where company_id = '${companyId}'),
      (select count(*) from public.equity_decisions where company_id = '${companyId}'),
      (select count(*) from public.equity_postings where company_id = '${companyId}')
    );
  `);
  expect(JSON.parse(counts)).toEqual([proposals, 0, 0]);
}

test("setup keeps a lost request through a separate proposal", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  test.setTimeout(120_000);
  const companyId = await createCompany("Fictional Lost Setup Company");
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  const { query } = authEnvironment;
  await signIn(page, member);
  await page.goto(setupPath);
  await fillIssuer(page, "Fictional Undelivered Issuer");
  await preview(page);

  let undelivered = 0;
  await page.route("**/equity/setup", async (route) => {
    if (route.request().method() === "POST") {
      undelivered += 1;
      await route.abort();
    } else {
      await route.continue();
    }
  });
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  const original = await unconfirmedSubmission(page);
  await page.unroute("**/equity/setup");
  expect(undelivered).toBe(1);
  expectSetupWrites(query, companyId, 0);

  const recovery = page.getByRole("region", {
    name: "Recover setup submission",
  });
  const check = recovery.getByRole("button", {
    name: "Check submission status",
  });
  await page
    .getByRole("button", { name: "Start a blank proposal" })
    .press("Enter");
  const legalName = page.getByLabel("Issuer legal name");
  await expect(legalName).toBeFocused();
  await expect(legalName).toHaveValue("");
  await expect(page.getByLabel("Formation date", { exact: true })).toHaveValue(
    "",
  );
  await expect(
    page.getByRole("button", { name: "Retry same submission" }),
  ).toHaveCount(0);
  await expect(recovery.getByText(`Submission ${original}.`)).toBeVisible();
  await fillIssuer(page, "Fictional Independent Issuer");
  await check.press("Enter");
  await expect(recovery.getByRole("alert")).toContainText(
    "The submission is still unconfirmed.",
  );
  await expect(legalName).toHaveValue("Fictional Independent Issuer");
  expectSetupWrites(query, companyId, 0);

  await preview(page);
  await expect(page.locator("pre")).toContainText(
    "Fictional Independent Issuer",
  );
  const request = await submit(page);
  const replacement = query(`
    select submission_id from public.equity_proposals
    where company_id = '${companyId}' and id = '${request}';
  `);
  expect(replacement).toMatch(/^[a-f0-9-]{36}$/u);
  expect(replacement).not.toBe(original);
  await page.reload();
  await expect(recovery.getByText(`Submission ${original}.`)).toBeVisible();
  await expect(page.getByText(`Submission ${replacement}.`)).toHaveCount(0);
  await check.press("Enter");
  await expect(recovery.getByRole("alert")).toContainText(
    "The submission is still unconfirmed.",
  );
  expectSetupWrites(query, companyId, 1);
});

test("setup keeps separate references when the original grant changes", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  test.setTimeout(150_000);
  const companyId = await createCompany("Fictional Changed Grant Company");
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  const { query } = authEnvironment;
  await signIn(page, member);
  await page.goto(setupPath);
  await fillIssuer(page, "Fictional Original Grant Issuer");
  await preview(page);
  const firstAttempt = await interceptFirstAcknowledgement(page);
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  const first = await unconfirmedSubmission(page);
  expect(firstAttempt.submissions).toBe(1);
  expect(firstAttempt.recorded).toBe(true);
  await page.unroute("**/equity/setup");

  const recovery = page.getByRole("region", {
    name: "Recover setup submission",
  });
  const original = recovery.filter({ hasText: `Submission ${first}.` });
  const checkOriginal = original.getByRole("button", {
    name: "Check submission status",
  });
  await page.reload();
  await checkOriginal.press("Enter");
  await expect(original.getByRole("status")).toContainText(
    "The proposal is recorded and awaiting an administrator decision.",
  );
  query(`
    update public.memberships set workspace_scopes = '{record,equity}'
    where company_id = '${companyId}' and user_id = '${member.id}';
  `);
  await page.reload();
  await checkOriginal.press("Enter");
  await expect(original.getByRole("alert")).toContainText(
    "The submission is still unconfirmed.",
  );
  await expect(original.getByText(/Request /u)).toHaveCount(0);
  expectSetupWrites(query, companyId, 1);

  const blank = page.getByRole("button", { name: "Start a blank proposal" });
  await blank.press("Enter");
  await expect(page.getByLabel("Issuer legal name")).toHaveValue("");
  await fillIssuer(page, "Fictional Current Grant Issuer");
  await preview(page);
  const secondAttempt = await interceptFirstAcknowledgement(page);
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  const second = await unconfirmedSubmission(page);
  expect(second).not.toBe(first);
  expect(secondAttempt.recorded).toBe(true);
  expect(secondAttempt.submissions).toBe(1);
  expect(secondAttempt.references).toEqual([
    { key: firstAttempt.references[0]?.key, id: `${first}\n${second}` },
  ]);
  await page.unroute("**/equity/setup");
  await page.reload();
  const current = recovery.filter({ hasText: `Submission ${second}.` });
  await expect(original).toBeVisible();
  await current
    .getByRole("button", { name: "Check submission status" })
    .press("Enter");
  await expect(current.getByRole("status")).toContainText(
    "The proposal is recorded and awaiting an administrator decision.",
  );
  await blank.press("Enter");
  const legalName = page.getByLabel("Issuer legal name");
  await legalName.fill("Fictional Unsubmitted Draft");
  await current.getByRole("button", { name: "Clear reference" }).press("Enter");
  await expect(current).toHaveCount(0);
  await expect(original).toBeVisible();
  await expect(legalName).toHaveValue("Fictional Unsubmitted Draft");
  expectSetupWrites(query, companyId, 2);
});

test("setup enforces current proposal and directory access", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  test.setTimeout(120_000);
  const companyId = await createCompany("Fictional Setup Authority Company");
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  const proposer = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record", "equity"],
  });
  const equityOnly = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  const { query } = authEnvironment;
  const profileId = query(`
    begin;
    set local request.jwt.claim.sub = '${admin.id}';
    insert into public.people (company_id, name, created_by, created_at, updated_at)
    values ('${companyId}', 'Fictional Authority Profile', '${admin.id}', now(), now())
    returning id;
    commit;
  `);
  const updatedAt = query(`
    select to_json(updated_at) #>> '{}' from public.people
    where company_id = '${companyId}' and id = '${profileId}';
  `);

  await signIn(page, admin);
  await page.goto(setupPath);
  await fillIssuer(page, "Fictional Authority Issuer");
  await preview(page);
  await approve(page, await submit(page), 1);

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/sign-in");
  await signIn(page, proposer);
  await page.goto(setupPath);
  await page.getByLabel("Name source").selectOption("person");
  await page.getByRole("button", { name: "Load directory profiles" }).click();
  await page
    .getByLabel("Directory profile")
    .selectOption({ label: "Fictional Authority Profile" });
  await preview(page);
  query(`
    update public.memberships set workspace_scopes = '{record}'
    where company_id = '${companyId}' and user_id = '${proposer.id}';
  `);
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  const revoked = page.getByRole("alert").filter({
    hasText: "The ledger or your Equity access changed",
  });
  await expect(revoked).toBeVisible();
  expect(
    query(`
      select count(*) from public.equity_proposals where company_id = '${companyId}';
    `),
  ).toBe("1");

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/sign-in");
  await signIn(page, equityOnly);
  await page.goto(setupPath);
  const nameSource = page.getByLabel("Name source");
  const directoryOptions = nameSource.getByRole("option", {
    name: /directory/u,
  });
  await expect(directoryOptions).toHaveCount(0);
  await nameSource.selectOption("manual");
  await page.getByLabel("Stakeholder type").selectOption("INDIVIDUAL");
  await page.getByLabel("Legal name").fill("Fictional Manual Profile");
  const form = page.getByRole("form", { name: "Stakeholder" });
  await form.evaluate(
    (element, profile) => {
      element.addEventListener(
        "formdata",
        (event) => {
          if (!(event instanceof FormDataEvent)) return;
          event.formData.delete("name");
          event.formData.delete("holderKind");
          event.formData.set("source", "person");
          event.formData.set("profileId", profile.id);
          event.formData.set("profileVersion", profile.updatedAt);
        },
        { once: true },
      );
    },
    { id: profileId, updatedAt },
  );
  await page.getByRole("button", { name: "Preview proposal" }).press("Enter");
  await expect(nameSource).toHaveAccessibleDescription(
    "Record access is required to use a directory profile.",
  );
  const submitButton = page.getByRole("button", { name: "Submit for review" });
  await expect(submitButton).toHaveCount(0);
  expect(
    query(`
      select count(*) from public.equity_proposals where company_id = '${companyId}';
    `),
  ).toBe("1");
});

test("read-only and unscoped users cannot open setup forms", async ({
  page,
  createCompany,
  createUser,
}) => {
  const companyId = await createCompany("Fictional Setup Access Company");
  for (const role of ["finance", "member"] as const) {
    const user = await createUser({
      companyId,
      role,
      workspaceScopes: role === "finance" ? ["equity"] : ["record"],
    });
    await signIn(page, user);
    await page.goto(setupPath);
    const denial = page.getByText("Equity proposal access required");
    const preview = page.getByRole("button", { name: "Preview proposal" });
    const back = page.getByRole("link", { name: "Back to Equity" });
    await expect(denial).toBeVisible();
    await expect(preview).toHaveCount(0);
    await expect(back).toHaveCount(role === "finance" ? 1 : 0);
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL("**/sign-in");
  }
});
