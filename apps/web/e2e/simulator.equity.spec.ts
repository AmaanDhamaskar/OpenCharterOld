import { randomUUID } from "node:crypto";
import { expect, signIn, test } from "./auth.fixture";
import { dashboardFixture } from "./equity-dashboard-fixture";

function postOpening(
  authEnvironment: { query: (sql: string) => string },
  companyId: string,
  adminId: string,
  objects: readonly object[],
) {
  authEnvironment.query(`
    do $$
    declare
      grant_row public.memberships;
      proposal jsonb;
      decision jsonb;
      batch jsonb := '${JSON.stringify(objects)}'::jsonb;
    begin
      select * into strict grant_row from public.memberships
      where company_id = '${companyId}' and user_id = '${adminId}';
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
}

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
  postOpening(authEnvironment, companyId, admin.id, dashboardFixture.objects);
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

  await page.getByLabel("Pool method").selectOption("target");
  await page.getByLabel("Pool timing").selectOption("post-money");
  await page.getByLabel(/Pool target/).fill("0.125");
  await page.getByRole("button", { name: "Add investor" }).click();
  await page.getByLabel("Investor 1 holder ID").fill("explicit-buyer");
  await page.getByLabel("Investor 1 cash amount").fill("4");
  await confirm.click();
  await expect(
    totals.getByRole("cell", { name: "80", exact: true }),
  ).toBeVisible();
  const holders = result.getByRole("table", { name: "Ownership by holder" });
  await expect(
    holders
      .getByRole("row", { name: /Available option pool/ })
      .getByRole("cell")
      .nth(1)
      .getByText("10", { exact: true }),
  ).toBeVisible();
  await expect(
    holders
      .getByRole("row", { name: /explicit-buyer/ })
      .getByRole("cell")
      .nth(1)
      .getByText("5.0000%", { exact: true }),
  ).toBeVisible();
  await result.getByText("Inspect cash allocations", { exact: true }).click();
  const allocations = result.getByRole("table", {
    name: "Cash allocations by holder",
  });
  await expect(
    allocations.getByRole("row", { name: /explicit-buyer/ }).getByRole("cell"),
  ).toHaveText(["Cash check", "4", "4", "4 USD", "0 USD"]);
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

for (const instrument of ["SAFE", "NOTE"] as const) {
  test(`uses the approved fractional ${instrument} principal`, async ({
    page,
    authEnvironment,
    createCompany,
    createUser,
  }) => {
    test.setTimeout(90_000);
    const companyId = await createCompany(`Fictional Simulator ${instrument}`);
    const admin = await createUser({
      companyId,
      role: "admin",
      workspaceScopes: [],
    });
    const openingDate = "2020-01-02";
    postOpening(authEnvironment, companyId, admin.id, [
      ...dashboardFixture.objects,
      {
        object_type: "TX_CONVERTIBLE_ISSUANCE",
        id: "fictional-convertible-issuance",
        date: openingDate,
        security_id: "fictional-convertible",
        stakeholder_id: dashboardFixture.holderB.id,
        custom_id: "CONV-1",
        security_law_exemptions: [],
        convertible_type: instrument,
        investment_amount: { currency: "USD", amount: "100.50" },
        seniority: 1,
        conversion_triggers: [
          {
            type: "UNSPECIFIED",
            trigger_id: "fictional-financing",
            conversion_right: {
              type: "CONVERTIBLE_CONVERSION_RIGHT",
              converts_to_future_round: true,
              conversion_mechanism: {
                type: "CUSTOM_CONVERSION",
                custom_conversion_description: "Fictional terms for review.",
              },
            },
          },
        ],
      },
    ]);
    await signIn(page, admin);
    await page.goto(`/equity/simulator?asOf=${openingDate}`);
    const route = page.getByLabel("Financing route");
    const timing = page.getByLabel("Pool timing");
    const isSafe = instrument === "SAFE";
    await expect(route).toHaveValue(isSafe ? "safes" : "notes");
    const cash = isSafe ? "2000" : "10";
    const valuation = isSafe ? "12000" : "60";
    await page.getByLabel("Round size", { exact: true }).fill(cash);
    await page.getByLabel("Valuation", { exact: true }).fill(valuation);
    await page
      .getByLabel("Remainder buyer holder ID (optional)")
      .fill("new-buyer");
    if (!isSafe) {
      await route.selectOption("priced");
      await timing.selectOption("post-money");
      await page.getByLabel("Fixed pool increase (shares)").fill("10");
      await route.selectOption("notes");
      await expect(timing).toHaveValue("post-money");
      await page.getByLabel("Note conversion date").fill(openingDate);
    }

    const editor = page.getByLabel(
      isSafe ? /^SAFE conversion terms/ : /^Note conversion terms/,
    );
    await expect(editor).toHaveValue(
      isSafe ? /"purchaseAmount": "100\.5"/u : /"amount": "100\.5"/u,
    );
    const draft = await editor.inputValue();
    await editor.fill(
      isSafe
        ? draft
            .replace('"capClassId": ""', '"capClassId": "scenario-conversion"')
            .replace('"valuation": ""', '"valuation": "6100.5"')
        : draft
            .replace('"classId": ""', '"classId": "scenario-conversion"')
            .replace('"annualRate": ""', '"annualRate": "0"')
            .replace('"accrualStart": ""', `"accrualStart": "${openingDate}"`),
    );
    await page
      .getByRole("button", { name: "Confirm inputs and simulate" })
      .click();
    const result = page.getByRole("region", {
      name: "Hypothetical simulation results",
    });
    const conversion = result.getByRole("table", {
      name: isSafe ? "SAFE conversions" : "Note conversions",
    });
    await expect(
      conversion.getByRole("rowheader", { name: "fictional-convertible" }),
    ).toBeVisible();
    if (!isSafe) {
      await expect(
        result.getByText("Pool shares added post-money", { exact: true }),
      ).toBeVisible();
      await expect(
        conversion.getByText("201/2 USD", { exact: true }),
      ).toBeVisible();
    }
    const total = result
      .getByRole("table", { name: "Ownership by holder" })
      .getByRole("row", { name: /Fully diluted total/ });
    await expect(
      total.getByRole("cell", { name: isSafe ? "71" : "180", exact: true }),
    ).toBeVisible();
  });
}

test("saves, reopens, edits and compares private copies", async ({
  page,
  browser,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  test.setTimeout(120_000);
  const companyId = await createCompany("Fictional Private Library");
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  const colleague = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  const simulator = "/equity/simulator";
  const library = simulator + "/saved";
  const readCopies = () =>
    authEnvironment.query(`
      select name || ':' || md5(to_jsonb(s)::text)
      from public.scenarios s where company_id = '${companyId}' order by name;
    `);
  const readLedger = () =>
    authEnvironment.query(`
      select concat(
        (select md5(jsonb_agg(to_jsonb(o) order by o.id)::text)
          from public.ocf_objects o where company_id = '${companyId}'),
        (select md5(jsonb_agg(to_jsonb(p) order by p.ledger_revision)::text)
          from public.equity_postings p where company_id = '${companyId}')
      );
    `);
  const initialLedger = readLedger();

  async function save(name: string, duplicate = false) {
    await page.getByLabel("Scenario name").fill(name);
    await page
      .getByRole("button", {
        name: duplicate ? "Review private duplicate" : "Review private save",
      })
      .press("Enter");
    await expect(page.getByText(name, { exact: true })).toBeVisible();
    const confirmation = page.getByRole("button", {
      name: duplicate ? "Confirm private duplicate" : "Confirm private save",
    });
    const before = readCopies();
    await confirmation.press("Enter");
    expect(readCopies()).toBe(before);
    await page
      .getByRole("checkbox", { name: /Create this private copy/ })
      .check();
    await confirmation.press("Enter");
    await page
      .getByRole("link", { name: "Open saved scenario" })
      .press("Enter");
    await expect(
      page.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
  }

  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, member);
  await page.goto(simulator + "?source=fictional");
  await page
    .getByRole("link", { name: "Private scenario library" })
    .press("Enter");
  await expect(
    page.getByText("You have no saved private scenarios."),
  ).toBeVisible();
  await page.goto(simulator + "?source=fictional");
  const simulate = page.getByRole("button", {
    name: "Confirm inputs and simulate",
  });
  await simulate.press("Enter");
  await page.getByLabel("Scenario name").fill(" Leading space");
  await page
    .getByRole("button", { name: "Review private save" })
    .press("Enter");
  await expect(page.getByText(/Enter a scenario name/)).toBeVisible();
  expect(readCopies()).toBe("");
  await save("Private original");
  const originalUrl = page.url();
  const originalReceipt = readCopies();
  await expect(
    page.getByText("17946273", { exact: true }).first(),
  ).toBeVisible();

  await page.getByRole("link", { name: "Edit a duplicate" }).press("Enter");
  const round = page.getByLabel("Round size", { exact: true });
  await expect(round).toHaveValue("5000000");
  await round.fill("invalid");
  await simulate.press("Enter");
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: /Enter complete scenario inputs/ }),
  ).toBeVisible();
  expect(readCopies()).toBe(originalReceipt);

  await round.fill("5500000");
  await page
    .getByLabel("Remainder buyer holder ID (optional)")
    .fill("alternate-buyer");
  await simulate.press("Enter");
  await save("Private alternative", true);
  expect(readCopies().split("\n")).toContain(originalReceipt);
  expect(readLedger()).toBe(initialLedger);

  await page
    .getByRole("link", { name: "View all private scenarios" })
    .press("Enter");
  await page
    .getByRole("link", { name: "Compare starting with Private original" })
    .press("Enter");
  await page
    .getByRole("link", { name: "Compare with Private alternative" })
    .press("Enter");
  const differences = page.getByRole("table", {
    name: "Closing differences by holder",
  });
  const added = differences.getByRole("row", { name: /alternate-buyer/ });
  const removed = differences.getByRole("row", { name: /other-new/ });
  await expect(added).toContainText("Added");
  await expect(removed).toContainText("Removed");
  await expect(removed).toContainText("Absent");
  const founders = differences.getByRole("row", { name: "founders" });
  await expect(founders.getByRole("cell").last()).toContainText(
    "Exact -41500772500000/330120435595892 pp",
  );
  const tableScroll = page.getByRole("region", {
    name: "Closing differences by holder",
  });
  await tableScroll.focus();
  await expect(tableScroll).toBeFocused();
  await tableScroll.press("ArrowRight");
  await expect
    .poll(() => tableScroll.evaluate((node) => node.scrollLeft))
    .toBeGreaterThan(0);
  const first = page.getByRole("article", { name: "First scenario" });
  const second = page.getByRole("article", { name: "Second scenario" });
  await expect(
    first.getByText("17946273", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    second.getByText("18394930", { exact: true }).first(),
  ).toBeVisible();

  const other = await browser.newPage({ baseURL: page.url() });
  await signIn(other, colleague);
  await other.goto(library);
  await expect(
    other.getByText("You have no saved private scenarios."),
  ).toBeVisible();
  await other.goto(originalUrl);
  await expect(
    other.getByText(/requested private scenarios are unavailable/),
  ).toBeVisible();
  await other.goto(page.url());
  await expect(
    other.getByRole("table", { name: "Closing differences by holder" }),
  ).toHaveCount(0);
  await other.close();

  await page.goto(originalUrl);
  await page.getByLabel("Scenario name").fill("Denied after confirmation");
  await page
    .getByRole("button", { name: "Review private duplicate" })
    .press("Enter");
  await page
    .getByRole("checkbox", { name: /Create this private copy/ })
    .check();
  const confirmedCopies = readCopies();
  authEnvironment.query(`
    update public.memberships set workspace_scopes = '{record}'
    where company_id = '${companyId}' and user_id = '${member.id}';
  `);
  await page
    .getByRole("button", { name: "Confirm private duplicate" })
    .press("Enter");
  await expect(
    page.getByText("Your current access does not allow this save."),
  ).toBeVisible();
  expect(readCopies()).toBe(confirmedCopies);
  expect(readLedger()).toBe(initialLedger);
  await page.goto(originalUrl);
  await expect(
    page.getByRole("heading", { name: "Private original" }),
  ).toHaveCount(0);

  authEnvironment.query(`
    update public.memberships set workspace_scopes = '{equity}'
    where company_id = '${companyId}' and user_id = '${member.id}';
  `);
  postOpening(authEnvironment, companyId, admin.id, dashboardFixture.objects);
  const laterLedger = readLedger();
  expect(laterLedger).not.toBe(initialLedger);
  await page.goto(originalUrl);
  await expect(page.getByText(/The saved opening is historical/)).toBeVisible();
  await expect(
    page.getByText("17946273", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Edit a duplicate" }),
  ).toHaveCount(0);
  expect(readCopies()).toBe(confirmedCopies);
  expect(readLedger()).toBe(laterLedger);
});
