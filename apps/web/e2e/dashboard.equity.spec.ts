import { randomUUID } from "node:crypto";
import { expect, signIn, test } from "./auth.fixture";
import { dashboardFixture } from "./equity-dashboard-fixture";

test("reads the dated cap table and exact evidence at compact width", async ({
  page,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  test.setTimeout(90_000);
  const companyId = await createCompany("Fictional Dashboard Company");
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
  const title = "Fictional seed instrument";
  const { objects, issuanceA, issuanceB, holderA, holderB, financing } =
    dashboardFixture;
  const evidence = [
    {
      transaction_id: issuanceA.id,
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
      batch jsonb := '${JSON.stringify(objects)}'::jsonb;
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

  const requests: string[] = [];
  page.on("request", (request) => {
    requests.push(new URL(request.url()).pathname);
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ colorScheme: "dark" });
  await signIn(page, member);
  await page.goto("/equity?asOf=2020-01-02");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: "Equity", exact: true }),
  ).toBeVisible();
  await expect(main.getByRole("link", { name: "Review postings" })).toHaveCount(
    0,
  );
  await expect(
    main.getByRole("link", { name: "Equity downloads" }),
  ).toHaveAttribute("href", "/equity/download");
  const workflows = main.getByRole("navigation", { name: "Equity sections" });
  await expect(workflows.getByRole("link")).toHaveText([
    "Plans and grants",
    "Open timeline",
    "Equity findings",
    "Open vault",
    "Equity downloads",
    "Equity setup",
    "Import OCF",
    "Issue securities",
    "Propose equity changes",
    "Open simulator",
    "Ask a financing question",
    "Scenario sharing",
  ]);
  await expect(
    workflows.getByRole("link", { name: "Open simulator" }),
  ).toHaveAttribute("href", "/equity/simulator?asOf=2020-01-02");
  await expect(
    workflows.getByRole("link", { name: "Plans and grants" }),
  ).toHaveAttribute("href", "/equity/grants?asOf=2020-01-02");

  const issued = page.getByRole("table", { name: "Gross issued by holder" });
  const issuedTotal = issued.getByRole("row", { name: /Total Across classes/ });
  await expect(issuedTotal.getByRole("cell", { name: "60" })).toBeVisible();
  await expect(page.getByText(financing.name, { exact: true })).toHaveCount(0);
  const consentFindings = main.getByText("Missing corporate consent", {
    exact: true,
  });
  const instrumentFindings = main.getByText("Missing instrument evidence", {
    exact: true,
  });
  await expect(consentFindings).toHaveCount(1);
  await expect(instrumentFindings).toHaveCount(0);

  const region = page.getByRole("region", { name: "Gross issued by holder" });
  await region.focus();
  await expect(region).toBeFocused();
  const frozen = issued.getByRole("columnheader", { name: "Holder" });
  const left = (await frozen.boundingBox())?.x;
  await region.press("ArrowRight");
  await expect
    .poll(() => region.evaluate((node) => node.scrollLeft))
    .toBeGreaterThan(0);
  await expect.poll(async () => (await frozen.boundingBox())?.x).toBe(left);

  await page.getByLabel("As-of date (UTC)").fill("2020-01-03");
  await page.getByRole("button", { name: "Apply date" }).press("Enter");
  await expect(page).toHaveURL(/\/equity\?asOf=2020-01-03$/);
  await expect(issuedTotal.getByRole("cell", { name: "80" })).toBeVisible();
  for (const holder of [holderA, holderB]) {
    await expect(
      issued.getByRole("rowheader", { name: new RegExp(holder.id) }),
    ).toContainText("Fictional investor");
  }
  const diluted = page.getByRole("table", { name: "Fully diluted by holder" });
  for (const name of ["75%", "25%"]) {
    const percent = diluted.getByRole("cell", { name, exact: true });
    await expect(percent).toBeVisible();
  }
  await expect(
    page.getByRole("heading", { name: new RegExp(financing.name) }),
  ).toBeVisible();
  await expect(page.getByText("USD 75.0000", { exact: true })).toBeVisible();
  await expect(instrumentFindings).toHaveCount(1);
  await expect(consentFindings).toHaveCount(2);
  const evidencePath = `/equity/vault/${document}/versions/${version}`;
  expect(requests.includes(evidencePath)).toBe(false);
  const destinations = await workflows
    .getByRole("link")
    .evaluateAll((links) =>
      links.map((link) => new URL((link as HTMLAnchorElement).href).pathname),
    );
  expect(requests.filter((path) => destinations.includes(path))).toEqual([]);
  const source = page.getByRole("link", { name: "Open instrument version" });
  await expect(source).toHaveAttribute("href", evidencePath);
  await source.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${evidencePath}$`));
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Version 1" })).toBeVisible();

  await page.goto("/record");
  const authorizations = page.getByRole("region", {
    name: "Authorized shares by class",
  });
  await expect(authorizations).toBeVisible();
  await expect(authorizations.getByText(/^100$/)).toBeVisible();
  await expect(authorizations.getByText(/^200$/)).toBeVisible();

  authEnvironment.query(`
    update public.memberships set workspace_scopes = '{record}'
    where company_id = '${companyId}' and user_id = '${member.id}';
  `);
  await page.reload();
  await expect(authorizations).toHaveCount(0);
  await page.goto("/equity?asOf=2020-01-03");
  await expect(issued).toHaveCount(0);
  await expect(page.getByText(issuanceB.id, { exact: true })).toHaveCount(0);
  await page.goto(evidencePath);
  await expect(page.getByRole("heading", { name: title })).toHaveCount(0);

  expect(
    authEnvironment.query(`
      select count(*) from public.audit_log where company_id = '${companyId}'
        and action = 'equity.export.authorized';
    `),
  ).toBe("0");
});

test("admits admin workflows on an empty ledger and recovers from an invalid date", async ({
  page,
  createCompany,
  createUser,
}) => {
  test.setTimeout(60_000);
  const companyId = await createCompany("Fictional Navigation Company");
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, admin);
  await page.goto("/equity");
  await expect(
    page.getByText("No equity records", { exact: true }),
  ).toBeVisible();
  const workflows = page.getByRole("navigation", { name: "Equity sections" });
  for (const [name, href] of [
    ["Equity setup", "/equity/setup"],
    ["Import OCF", "/equity/import"],
    ["Issue securities", "/equity/issuance"],
    ["Propose equity changes", "/equity/changes"],
    ["Review postings", "/equity/review"],
    ["Manage holder access", "/equity/holder-access"],
  ]) {
    await expect(workflows.getByRole("link", { name })).toHaveAttribute(
      "href",
      href,
    );
  }
  await page.goto("/equity?asOf=invalid");
  await expect(page.getByText("Choose a valid as-of date.")).toBeVisible();
  await expect(
    workflows.getByRole("link", { name: "Open timeline" }),
  ).toHaveAttribute("href", "/equity/timeline");
  await expect(
    workflows.getByRole("link", { name: "Open vault" }),
  ).toHaveAttribute("href", "/equity/vault");
  expect(
    await workflows.evaluate(
      (nav) => nav.getBoundingClientRect().right <= window.innerWidth,
    ),
  ).toBe(true);

  const question = workflows.getByRole("link", {
    name: "Ask a financing question",
  });
  await question.press("Enter");
  await expect(page).toHaveURL("/equity/simulator/question");
  await expect(
    page.getByRole("heading", { name: "Ask a financing question" }),
  ).toBeVisible();
});
