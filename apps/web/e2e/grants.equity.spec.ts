import { randomUUID } from "node:crypto";
import { expect, signIn, test } from "./auth.fixture";
import { grantsFixture } from "./equity-grants-fixture";

test("reviews dated grants with a keyboard and current evidence", async ({
  page,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  test.setTimeout(120_000);
  const companyId = await createCompany("Fictional Grant Review Company");
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record", "equity"],
  });
  const document = randomUUID();
  const version = randomUUID();
  const latest = randomUUID();
  const title = "Fictional option instrument";
  const {
    objects,
    grant,
    fixedGrant,
    fixedStock,
    awardSuccessor,
    awardTransfer,
    stock,
    stockSuccessor,
    stockTransfer,
    stockRecipient,
    partialTransfer,
    contingentGrant,
    rsu,
    rsuRelease,
  } = grantsFixture;
  const future = new Date();
  future.setUTCDate(future.getUTCDate() + 2);
  const futureGrant = {
    ...rsu,
    id: "fictional-grants-future-rsu",
    date: future.toISOString().slice(0, 10),
    security_id: "fictional-grants-future-rsu-security",
    custom_id: "R-004",
    quantity: "1",
  };
  const signer = "fictional-grant-signer@example.test";
  const packetObjects = [...objects, fixedStock, futureGrant].map((record) =>
    record.id === grantsFixture.holderA.id
      ? {
          ...record,
          stakeholder_type: "INDIVIDUAL",
          contact_info: {
            emails: [{ email_type: "BUSINESS", email_address: signer }],
          },
        }
      : record,
  );
  const evidence = [
    {
      transaction_id: grant.id,
      document_id: document,
      document_version_id: version,
      kind: "instrument",
    },
    {
      transaction_id: grant.id,
      document_id: document,
      document_version_id: latest,
      kind: "consent",
    },
    {
      transaction_id: awardTransfer.id,
      document_id: document,
      document_version_id: version,
      kind: "instrument",
    },
    {
      transaction_id: stockTransfer.id,
      document_id: document,
      document_version_id: version,
      kind: "instrument",
    },
  ];

  authEnvironment.query(`
    insert into public.company_keys (company_id, wrapped_key) values (
      '${companyId}', jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
        'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
    );
    insert into public.documents (id, company_id, title, folder, workspace_scope, privileged, created_by)
    values ('${document}', '${companyId}', '${title}', 'formation', 'equity', false, '${admin.id}');
    insert into public.document_versions (
      id, company_id, document_id, version_number, media_type, size_bytes,
      content_sha256, encrypted_payload, created_by
    )
    select id, '${companyId}', '${document}', version_number, 'application/pdf', 0, repeat('0', 64),
      jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22)),
      '${admin.id}'
    from (values ('${version}'::uuid, 1), ('${latest}'::uuid, 2)) as fixture(id, version_number);
    do $$
    declare
      grant_row public.memberships;
      proposal jsonb;
      decision jsonb;
      batch jsonb := '${JSON.stringify(packetObjects)}'::jsonb;
    begin
      select * into strict grant_row from public.memberships
      where company_id = '${companyId}' and user_id = '${admin.id}';
      perform set_config('request.jwt.claims',
        jsonb_build_object('sub', grant_row.user_id, 'role', 'authenticated', 'is_anonymous', false)::text, true);
      set local role service_role;
      proposal := public.record_equity_proposal(
        grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
        '${randomUUID()}', 'post_native', 0, batch, '${JSON.stringify(evidence)}', null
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

  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, member);
  await page.goto("/equity/grants?asOf=2024-11-30");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: "Equity plans and grants", exact: true }),
  ).toBeVisible();
  const option = main
    .getByRole("listitem")
    .filter({ has: page.getByText(grant.security_id, { exact: true }) })
    .first();
  await expect(option.getByText("Vested to date")).toBeVisible();
  const unvested = option.getByText("Unvested shares").locator("..");
  await expect(unvested.getByText("40", { exact: true })).toBeVisible();
  await expect(option.getByText("Vesting acceleration")).toHaveCount(0);
  await expect(main.getByText("35", { exact: true }).first()).toBeVisible();

  const date = main.getByLabel("As-of date (UTC)");
  const apply = main.getByRole("button", { name: "Apply date" });
  const back = main.getByRole("link", { name: "Back to Equity" });
  await back.press("Tab");
  await expect(date).toBeFocused();
  await date.fill("2024-12-01");
  await apply.press("Enter");
  await expect(page).toHaveURL(/\/equity\/grants\?asOf=2024-12-01$/);
  await expect(main.getByText("Available balance").locator("..")).toContainText(
    "55",
  );
  const history = main.getByText("Pool history", { exact: true });
  await history.press("Enter");
  await expect(
    main.getByText("Reserve amendment 100", { exact: true }),
  ).toBeVisible();
  await expect(
    main.getByText("Return to pool 10", { exact: true }),
  ).toBeVisible();
  await option
    .getByText("Vesting terms and events", { exact: true })
    .press("Enter");
  await expect(
    option.getByText("Cliff at installment 2", { exact: true }),
  ).toBeVisible();
  await expect(
    option.getByText("2 installments at 6-month intervals", { exact: true }),
  ).toBeVisible();
  await expect(option.getByText(/Vesting acceleration/)).toBeVisible();
  await expect(unvested.getByText("30", { exact: true })).toBeVisible();
  await expect(option.getByText("Grant valuation needs review")).toBeVisible();
  await expect(main.getByText("Restricted stock follow-up")).toBeVisible();
  await expect(
    option.getByText("No accessible instrument version").first(),
  ).toBeVisible();

  const sourcePath = `/equity/vault/${document}/versions/${version}`;
  const source = option.getByRole("link", { name: "Open instrument version" });
  await expect(source).toHaveAttribute("href", sourcePath);
  await expect(
    option.getByRole("link", { name: "Open consent version" }),
  ).toHaveAttribute("href", `/equity/vault/${document}/versions/${latest}`);
  await expect(
    main.getByRole("link", { name: "Review grant packet" }),
  ).toHaveCount(0);
  await source.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${sourcePath}$`));
  await expect(page.getByRole("heading", { name: "Version 1" })).toBeVisible();

  await page.goto("/equity/grants?asOf=2025-06-14");
  const contingentId = page.getByText(contingentGrant.security_id, {
    exact: true,
  });
  const contingent = main
    .getByRole("listitem")
    .filter({ has: contingentId })
    .first();
  await contingent
    .getByText("Vesting terms and events", { exact: true })
    .press("Enter");
  const pendingStart = contingent.getByText(/commencement date pending/u);
  const marker = contingent.getByText("9999-12-31", { exact: true });
  const pendingShares = contingent.getByText("Unvested shares").locator("..");
  await expect(pendingStart).toBeVisible();
  await expect(marker).toHaveCount(0);
  await expect(pendingShares).toContainText("8");

  const currentStock = main.getByRole("region", {
    name: "Current restricted stock positions",
  });
  const originalStock = currentStock.getByRole("heading", {
    name: new RegExp(stock.security_id),
  });
  await expect(originalStock).toBeVisible();
  const stockHolder = currentStock.getByText(/^Position holder/u);
  await expect(stockHolder).toContainText("Fictional investor");
  const stockSource = currentStock.getByRole("link", {
    name: "Open instrument version",
  });
  await expect(stockSource).toHaveCount(0);

  const fixedOption = main
    .getByRole("listitem")
    .filter({ has: page.getByText(fixedGrant.security_id, { exact: true }) })
    .first();
  await expect(fixedOption.getByRole("heading", { level: 4 })).toContainText(
    "Original grantee · Fictional investor",
  );
  const positionHolder = fixedOption.getByText(/^Position holder/u);
  await expect(positionHolder).toContainText("Fictional investor");
  const transferSource = fixedOption.getByRole("link", {
    name: "Open instrument version",
  });
  await expect(transferSource).toHaveCount(0);
  await fixedOption
    .getByText("Vesting terms and events", { exact: true })
    .press("Enter");
  await expect(
    fixedOption
      .getByText(grantsFixture.fixedDate, { exact: true })
      .locator(".."),
  ).toHaveText(`${grantsFixture.fixedDate} · 3`);

  await date.fill(grantsFixture.transferDate);
  await apply.press("Enter");
  await expect(positionHolder).toContainText("Fictional grant recipient");
  await expect(fixedOption.getByRole("heading", { level: 4 })).toContainText(
    "Original grantee · Fictional investor",
  );
  await expect(
    fixedOption.getByText(awardSuccessor.security_id, { exact: true }),
  ).toBeVisible();
  await expect(fixedOption.getByText(awardTransfer.id)).toBeVisible();
  await expect(transferSource).toHaveAttribute("href", sourcePath);
  await expect(main.getByText("Restricted stock", { exact: true })).toHaveCount(
    1,
  );
  await expect(originalStock).toHaveCount(0);
  await expect(
    currentStock.getByText(stockSuccessor.security_id, { exact: true }),
  ).toBeVisible();
  await expect(stockHolder).toContainText("Fictional grant recipient");
  const stockShares = (label: string) =>
    currentStock.getByText(label).locator("..");
  await expect(stockShares("Outstanding shares")).toContainText("5");
  await expect(stockShares("Vested to date")).toContainText("2");
  await expect(stockShares("Unvested shares")).toContainText("3");
  const origin = currentStock.getByText("Original grant", { exact: true });
  await expect(origin.locator("..")).toContainText(stock.security_id);
  const transferId = currentStock.getByText(stockTransfer.id, { exact: true });
  await expect(transferId).toBeVisible();
  await expect(stockSource).toHaveAttribute("href", sourcePath);

  await page.goto(`/equity/grants?asOf=${partialTransfer.date}`);
  const mixedPosition = currentStock
    .getByRole("heading", { name: new RegExp(stockRecipient.security_id) })
    .locator("..");
  const unresolvedOrigin = mixedPosition.getByText(
    "Origin allocation unresolved.",
  );
  await expect(unresolvedOrigin).toBeVisible();
  const possibleOrigin = mixedPosition.getByText("Possible original grant", {
    exact: true,
  });
  await expect(possibleOrigin.locator("..")).toContainText(stock.security_id);
  await expect(mixedPosition.getByText(/^May include stock/u)).toBeVisible();
  await expect(mixedPosition.getByText(/^Vesting unresolved/u)).toBeVisible();

  await page.goto("/equity/grants?asOf=2025-08-01");
  await expect(unresolvedOrigin).toBeVisible();
  const mixedVested = mixedPosition.getByText("Vested to date").locator("..");
  await expect(mixedVested).toContainText("2");
  await expect(fixedOption.getByText("Expired award balance")).toBeVisible();
  await expect(
    fixedOption.getByText("Vested to date").locator(".."),
  ).toContainText("3");
  await fixedOption
    .getByText("Vesting terms and events", { exact: true })
    .press("Enter");
  await expect(
    fixedOption.getByText("2025-08-01", { exact: true }).locator(".."),
  ).toHaveText("2025-08-01 · 9 · After award expiry");

  await page.goto(`/equity/grants?asOf=${rsuRelease.date}`);
  const rsuCard = main
    .getByRole("listitem")
    .filter({ has: page.getByText(rsu.security_id, { exact: true }) })
    .first();
  const pending = rsuCard.getByText("Pending stock settlement");
  await expect(pending).toContainText("4");
  await expect(rsuCard.getByText(/^Settlement holder/u)).toContainText(
    "Fictional grant recipient",
  );
  await expect(rsuCard.getByText(/^Settlement date/u)).toHaveText(
    `Settlement date ${rsuRelease.settlement_date}`,
  );
  await expect(rsuCard.getByText(rsuRelease.id)).toBeVisible();
  await expect(rsuCard.getByText(/^Position holder/u)).toHaveCount(0);
  await page.goto(`/equity/grants?asOf=${rsuRelease.settlement_date}`);
  await expect(pending).toHaveCount(0);

  authEnvironment.query(`
    update public.memberships set workspace_scopes = '{record}'
    where company_id = '${companyId}' and user_id = '${member.id}';
  `);
  await page.goto("/equity/grants?asOf=2024-12-01");
  await expect(main.getByText(grant.security_id, { exact: true })).toHaveCount(
    0,
  );
  await expect(
    main.getByText("Fictional Incentive Plan", { exact: true }),
  ).toHaveCount(0);
  await expect(
    main.getByRole("link", { name: "Open instrument version" }),
  ).toHaveCount(0);
  await page.goto(sourcePath);
  await expect(page.getByRole("heading", { name: title })).toHaveCount(0);
  await page.context().clearCookies();
  await signIn(page, admin);
  await page.goto(`/equity/grants?asOf=${futureGrant.date}`);
  const futureId = page.getByText(futureGrant.security_id, { exact: true });
  const futureCard = main
    .getByRole("listitem")
    .filter({ has: futureId })
    .first();
  await expect(futureCard).toBeVisible();
  await expect(
    futureCard.getByRole("link", { name: "Review grant packet" }),
  ).toHaveCount(0);
  await expect(
    option.getByRole("link", { name: "Review grant packet" }),
  ).toBeVisible();

  const postedFuture = authEnvironment.query(`
    select id from public.ocf_objects
    where company_id = '${companyId}' and ocf_id = '${futureGrant.id}';
  `);
  const [futureRowId] = postedFuture.match(/[0-9a-f-]{36}/u) ?? [];
  expect(futureRowId).toBeDefined();
  await page.goto(`/equity/grants/packet/${futureRowId}`);
  await expect(
    main.getByRole("heading", { name: "Draft grant packet" }),
  ).toHaveCount(0);

  await page.goto("/equity/grants?asOf=2025-06-14");
  await contingent
    .getByRole("link", { name: "Review grant packet" })
    .press("Enter");
  await expect(
    main.getByRole("heading", { name: "Draft grant packet" }),
  ).toBeVisible();
  await expect(
    main.getByText("Vesting commencement date pending.", { exact: true }),
  ).toBeVisible();
  await expect(
    main.getByText("2 installments at 1-month intervals", { exact: true }),
  ).toBeVisible();
  await expect(
    main.getByText("Issued 2025-06-10 · 8 restricted stock units", {
      exact: true,
    }),
  ).toBeVisible();
  const rawGrant = main.getByText('"vesting_start_date": "9999-12-31"');
  await expect(rawGrant).toBeHidden();
  await main.getByText("Recorded grant terms", { exact: true }).press("Enter");
  await expect(rawGrant).toBeVisible();

  await page.goto("/equity/grants?asOf=2025-08-01");
  await fixedOption
    .getByRole("link", { name: "Review grant packet" })
    .press("Enter");
  const original = main.getByRole("region", { name: "Original grant" });
  await expect(
    original.getByText("Award type Nonqualified stock options", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    original.getByText("Issued 2025-06-02 · 12 options", { exact: true }),
  ).toBeVisible();
  await expect(
    original.getByText("Award expiry 2025-07-15", { exact: true }),
  ).toBeVisible();
  const schedule = original
    .getByRole("heading", { name: "Original award vesting schedule" })
    .locator("..");
  const installments = schedule.getByRole("listitem");
  await expect(installments).toHaveText([
    "2025-07-01 · 3",
    "2025-08-01 · 9 · After award expiry",
  ]);

  await page.goto("/equity/grants?asOf=2025-08-01");
  const fixedStockCard = main
    .getByRole("listitem")
    .filter({ has: page.getByText(fixedStock.security_id, { exact: true }) })
    .first();
  await fixedStockCard
    .getByRole("link", { name: "Review grant packet" })
    .press("Enter");
  await expect(
    original.getByText("Award type Restricted stock", { exact: true }),
  ).toBeVisible();
  await expect(
    original.getByText("Issued 2025-06-20 · 4 shares", { exact: true }),
  ).toBeVisible();
  const stockSchedule = original
    .getByRole("heading", { name: "Calculated stock vesting installments" })
    .locator("..");
  await expect(stockSchedule).toBeVisible();
  await expect(stockSchedule.getByRole("listitem")).toHaveText([
    "2025-07-01 · 1 share",
    "2025-08-01 · 3 shares",
  ]);

  await page.goto("/equity/grants?asOf=2024-11-30");
  await option
    .getByRole("link", { name: "Review grant packet" })
    .press("Enter");
  await expect(
    main.getByRole("heading", { name: "Draft grant packet" }),
  ).toBeVisible();
  const packetUrl = page.url();
  await expect(main.getByText(signer, { exact: true })).toBeVisible();
  await expect(
    main.getByRole("link", { name: "Open instrument version" }),
  ).toHaveAttribute("href", sourcePath);
  await expect(
    main.getByRole("link", { name: "Open consent version" }),
  ).toHaveAttribute("href", `/equity/vault/${document}/versions/${latest}`);
  const review = main.getByRole("form", { name: "Review signature request" });
  await review.getByRole("button", { name: "Decline" }).press("Enter");
  await expect(review.getByRole("status")).toContainText("You declined");
  const confirm = review.getByRole("button", { name: "Confirm draft review" });
  await confirm.press("Enter");
  await expect(review.getByRole("status")).toContainText(
    "Your confirmation did not record a signature approval",
  );
  await confirm.press("Enter");
  await expect(review.getByRole("status")).toContainText(
    "Your confirmation did not record a signature approval",
  );

  authEnvironment.query(`
    update public.memberships set role = 'member', workspace_scopes = '{equity}'
    where company_id = '${companyId}' and user_id = '${admin.id}';
  `);
  await confirm.press("Enter");
  await expect(review.getByRole("status")).toContainText(
    /access changed|requires current administrator access/u,
  );
  await page.goto(packetUrl);
  await expect(
    main.getByRole("heading", { name: "Draft grant packet" }),
  ).toHaveCount(0);
  await expect(main.getByText(signer, { exact: true })).toHaveCount(0);
});
