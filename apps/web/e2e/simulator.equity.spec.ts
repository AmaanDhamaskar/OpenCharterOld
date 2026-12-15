import { randomUUID } from "node:crypto";
import { expect, signIn, test } from "./auth.fixture";
import { dashboardFixture } from "./equity-dashboard-fixture";

test("edits the published SAFE scenario at compact width", async ({
  page,
  createCompany,
  createUser,
}) => {
  test.setTimeout(90_000);
  const companyId = await createCompany("Fictional Simulator Demo");
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, member);
  await page.goto("/equity");
  await page.getByRole("link", { name: "Open simulator" }).press("Enter");
  await page
    .getByRole("link", { name: "Published Series A SAFE example (fictional)" })
    .press("Enter");

  const confirm = page.getByRole("button", {
    name: "Confirm inputs and simulate",
  });
  const result = page.getByRole("region", {
    name: "Hypothetical simulation results",
  });
  await expect(result).toHaveCount(0);
  await confirm.press("Enter");
  const ownership = result.getByRole("table", { name: "Ownership by holder" });
  const closing = ownership.getByRole("row", { name: /Fully diluted total/ });
  await expect(closing.getByRole("cell", { name: "17946273" })).toBeVisible();
  await expect(
    result.getByText("3000000/2691941 USD", { exact: true }),
  ).toBeVisible();
  const conversions = result.getByRole("table", { name: "SAFE conversions" });
  for (const [id, shares] of [
    ["safe-a", "588235"],
    ["safe-b", "1176470"],
  ]) {
    await expect(
      conversions
        .getByRole("row")
        .filter({ has: page.getByRole("rowheader", { name: id, exact: true }) })
        .getByRole("cell", { name: shares, exact: true }),
    ).toBeVisible();
  }
  const scrollArea = result.getByRole("region", {
    name: "Ownership by holder",
  });
  await scrollArea.focus();
  await expect(scrollArea).toBeFocused();
  await scrollArea.press("ArrowRight");
  await expect
    .poll(() => scrollArea.evaluate((node) => node.scrollLeft))
    .toBeGreaterThan(0);
  const animations = await result.evaluate(
    (node) => node.getAnimations({ subtree: true }).length,
  );
  expect(animations).toBe(0);

  await page.getByLabel("Round size", { exact: true }).fill("5500000");
  await expect(result).toHaveCount(0);
  await confirm.press("Enter");
  await expect(closing.getByRole("cell", { name: "18394930" })).toBeVisible();
  await expect(page.getByLabel("Round size", { exact: true })).toHaveValue(
    "5500000",
  );

  await page.getByLabel("Round size", { exact: true }).fill("5000000");
  await page.getByText("Optional exit terms", { exact: true }).press("Enter");
  await page.getByLabel("Exit proceeds", { exact: true }).fill("10000000");
  await confirm.press("Enter");
  await expect(
    result
      .getByRole("table", { name: "Exit payouts by class" })
      .getByText("4000000.79 USD", { exact: true }),
  ).toBeVisible();
});

test("keeps the dated ledger immutable and rechecks access", async ({
  page,
  authEnvironment,
  browser,
  createCompany,
  createUser,
}) => {
  test.setTimeout(90_000);
  const companyId = await createCompany("Fictional Simulator Ledger");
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
  const finance = await createUser({
    companyId,
    role: "finance",
    workspaceScopes: ["equity"],
  });
  authEnvironment.query(`
    do $$
    declare
      grant_row public.memberships;
      proposal jsonb;
      decision jsonb;
      batch jsonb := '${JSON.stringify(dashboardFixture.objects)}'::jsonb;
    begin
      select * into strict grant_row from public.memberships
      where company_id = '${companyId}' and user_id = '${admin.id}';
      perform set_config('request.jwt.claims',
        jsonb_build_object('sub', grant_row.user_id, 'role', 'authenticated', 'is_anonymous', false)::text, true);
      set local role service_role;
      proposal := public.record_equity_proposal(
        grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
        '${randomUUID()}', 'post_native', 0, batch, '[]'::jsonb, null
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
  const ledger = () =>
    authEnvironment.query(`
      select concat(
        (select md5(jsonb_agg(to_jsonb(o) order by o.id)::text)
          from public.ocf_objects o where company_id = '${companyId}'),
        (select count(*) from public.equity_postings where company_id = '${companyId}'),
        (select count(*) from public.scenarios where company_id = '${companyId}')
      );
    `);
  const initial = ledger();

  const viewer = await browser.newPage();
  await signIn(viewer, finance);
  await viewer.goto("/equity");
  const simulatorLink = viewer.getByRole("link", { name: "Open simulator" });
  await expect(simulatorLink).toHaveCount(0);
  await viewer.goto("/equity/simulator");
  const denied = viewer.getByRole("heading", { name: "Page unavailable" });
  await expect(denied).toBeVisible();
  await viewer.close();

  await signIn(page, member);
  await page.goto("/equity?asOf=2020-01-02");
  await page.getByRole("link", { name: "Open simulator" }).click();
  await expect(page).toHaveURL(/\/equity\/simulator\?asOf=2020-01-02$/);
  await page.getByLabel("Round size", { exact: true }).fill("10");
  await page.getByLabel("Valuation", { exact: true }).fill("60");
  const remainder = page.getByLabel("Remainder buyer holder ID (optional)");
  await remainder.fill("new-buyer");
  const confirm = page.getByRole("button", {
    name: "Confirm inputs and simulate",
  });
  await confirm.click();
  const result = page.getByRole("region", {
    name: "Hypothetical simulation results",
  });
  await expect(result.getByText("2020-01-02", { exact: true })).toBeVisible();
  await expect(result.getByText(/Ledger revision 1/)).toBeVisible();
  const totals = result
    .getByRole("table", { name: "Ownership by class" })
    .getByRole("row", { name: /Fully diluted total/ });
  await expect(
    totals.getByRole("cell", { name: "60", exact: true }),
  ).toBeVisible();
  await expect(
    totals.getByRole("cell", { name: "70", exact: true }),
  ).toBeVisible();
  expect(ledger()).toBe(initial);

  await page.getByLabel("Valuation basis").selectOption("post-money");
  await page.getByLabel("Valuation", { exact: true }).fill("5");
  await confirm.click();
  const notice = page.getByRole("alert");
  await expect(
    notice.filter({ hasText: "The scenario terms do not reconcile." }),
  ).toBeVisible();
  await expect(result).toHaveCount(0);
  expect(ledger()).toBe(initial);

  await page.getByLabel("Valuation", { exact: true }).fill("70");
  authEnvironment.query(`
    update public.memberships set workspace_scopes = '{record}'
    where company_id = '${companyId}' and user_id = '${member.id}';
  `);
  await confirm.click();
  await expect(
    notice.filter({
      hasText: /current access does not allow|opening changed/u,
    }),
  ).toBeVisible();
  await expect(result).toHaveCount(0);
  expect(ledger()).toBe(initial);
});
