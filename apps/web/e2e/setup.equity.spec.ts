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

async function preview(page: Page) {
  await page.getByRole("button", { name: "Preview proposal" }).press("Enter");
  const heading = page.getByRole("heading", { name: "Confirm setup proposal" });
  await expect(heading).toBeFocused({ timeout: 20_000 });
}

async function submit(page: Page) {
  await page.getByRole("button", { name: "Submit for review" }).press("Enter");
  const status = page.getByRole("status").filter({
    hasText: "Proposal submitted for administrator review.",
  });
  await expect(status).toBeVisible({ timeout: 35_000 });
  const notice = await status.innerText();
  const request = notice.match(/Request ([a-f0-9-]+)\./u)?.[1];
  if (!request) throw new Error("The setup submission has no review request.");
  return request;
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
  await preview(page);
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
    await page.getByLabel("Record type").selectOption("class");
    await page.getByLabel("Class name").fill("Fictional Common");
    await page.getByLabel("Class type").selectOption("COMMON");
    await page.getByLabel("Security ID prefix").fill("C-");
    await page
      .getByLabel("Initial authorized shares")
      .fill("9007199254740993.000");
    await page.getByLabel("Votes per share").fill("1");
    await page.getByLabel("Seniority").fill("1");
    await page.getByLabel("Board approval date").fill("2026-01-01");
    await preview(page);
    await expect(page.getByText(/9007199254740993\.000/u)).toBeVisible();
    const stockClass = await submit(page);
    await approve(adminPage, stockClass, 2);
  } finally {
    await adminContext.close();
  }

  await page.reload();
  await page.getByLabel("Record type").selectOption("plan");
  await page.getByLabel("Plan name").fill("Fictional Employee Plan");
  await page.getByLabel("Initial share reserve").fill("100.000");
  await page.getByLabel("Fictional Common").check();
  await page.getByLabel("Board approval date").fill("2026-01-01");
  await preview(page);
  await submit(page);

  await page.reload();
  await page.getByLabel("Record type").selectOption("valuation");
  const stock = page.getByLabel("Posted stock class");
  await stock.selectOption({ label: "Fictional Common" });
  await page.getByLabel("Valuation effective date").fill("2026-01-02");
  await page.getByLabel("Price per share").fill("0.1234567890");
  await page.getByLabel("Currency code").fill("USD");
  await preview(page);
  await submit(page);

  await page.reload();
  await page.getByLabel("Record type").selectOption("stock-vesting");
  await page.getByLabel("Terms name").fill("Fictional stock terms");
  await page.getByLabel("Description").fill("Vests over four installments");
  const allocation = page.getByLabel("Share allocation");
  await allocation.selectOption("CUMULATIVE_ROUND_DOWN");
  await page.getByLabel("Number of installments").fill("4");
  await page.getByLabel("Time between installments").fill("1");
  await page.getByLabel("Installment time unit").selectOption("DAYS");
  await page.getByLabel("Cliff installment number").fill("5");
  await page.getByRole("button", { name: "Preview proposal" }).press("Enter");
  const vesting = page.getByRole("form", {
    name: "Restricted stock vesting terms (OCF v1)",
  });
  await expect(vesting.getByRole("alert")).toContainText("Equity setup");
  await expect(allocation).toHaveValue("CUMULATIVE_ROUND_DOWN");
  await expect(page.getByLabel("Installment time unit")).toHaveValue("DAYS");
  await page.getByLabel("Cliff installment number").fill("2");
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
    "only the issuer and class have posted",
  ).toBe("2");
  expect(
    query(`
      select count(*) from public.equity_proposals where company_id = '${companyId}';
    `),
    "each submitted review has one request",
  ).toBe("6");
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
