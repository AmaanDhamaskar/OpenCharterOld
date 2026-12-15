import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { pdf } from "../../worker/src/documents/conversion-fixtures";
import { authBrowserSettings } from "./auth-environment";
import { expect, signIn, test } from "./auth.fixture";

const holdings = "/holdings";
const instrument = "/api/holder/instrument";
const unavailable =
  "Holder access is unavailable for your account in the current company.";

function holderObjects() {
  const classId = "fictional-holder-common";
  const planId = "fictional-holder-plan";
  const termsId = "fictional-holder-vesting";
  return [
    {
      object_type: "ISSUER",
      id: "fictional-holder-issuer",
      legal_name: "Fictional Holder Instruments",
      formation_date: "2020-01-01",
      country_of_formation: "US",
    },
    {
      object_type: "STOCK_CLASS",
      id: classId,
      name: "Common",
      class_type: "COMMON",
      default_id_prefix: "C-",
      initial_shares_authorized: "100000",
      board_approval_date: "2020-01-01",
      votes_per_share: "1",
      seniority: "1",
    },
    {
      object_type: "STOCK_PLAN",
      id: planId,
      plan_name: "Fictional Equity Plan",
      stock_class_ids: [classId],
      initial_shares_reserved: "50000",
      board_approval_date: "2020-01-01",
      stockholder_approval_date: "2020-01-01",
      default_cancellation_behavior: "RETURN_TO_POOL",
    },
    {
      object_type: "VESTING_TERMS",
      id: termsId,
      name: "Fictional two-part vesting",
      description: "Two scheduled vesting installments for the holder fixture.",
      allocation_type: "CUMULATIVE_ROUND_DOWN",
      vesting_conditions: [
        {
          id: "fixture-vesting-start",
          trigger: { type: "VESTING_START_DATE" },
          next_condition_ids: ["fixture-first-vesting"],
          portion: { numerator: "0", denominator: "1" },
        },
        {
          id: "fixture-first-vesting",
          trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date: "2020-02-01" },
          next_condition_ids: ["fixture-second-vesting"],
          portion: { numerator: "17", denominator: "41" },
        },
        {
          id: "fixture-second-vesting",
          trigger: { type: "VESTING_SCHEDULE_ABSOLUTE", date: "9998-02-01" },
          next_condition_ids: [],
          portion: { numerator: "24", denominator: "41" },
        },
      ],
    },
    ...["A", "B"].flatMap((label, index) => {
      const id = `fictional-stakeholder-${label.toLowerCase()}`;
      return [
        {
          object_type: "STAKEHOLDER",
          id,
          name: { legal_name: `Fictional Holder ${label}` },
          stakeholder_type: "INDIVIDUAL",
        },
        {
          object_type: "TX_STOCK_ISSUANCE",
          id: `fictional-issue-${label}`,
          security_id: `fictional-stock-${label}`,
          custom_id: `C-${label}`,
          stakeholder_id: id,
          stock_class_id: classId,
          date: "2020-01-02",
          quantity: index === 0 ? "143" : "268",
          share_price: { amount: "1", currency: "USD" },
          security_law_exemptions: [],
          stock_legend_ids: [],
        },
        {
          object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
          id: `fictional-grant-${label}`,
          security_id: `fictional-award-${label}`,
          custom_id: `RSU-${label}`,
          stakeholder_id: id,
          date: "2020-01-03",
          stock_plan_id: planId,
          compensation_type: "RSU",
          early_exercisable: false,
          expiration_date: null,
          security_law_exemptions: [],
          termination_exercise_windows: [],
          quantity: index === 0 ? "41" : "53",
          vesting_terms_id: termsId,
        },
        {
          object_type: "TX_VESTING_START",
          id: `fictional-vesting-start-${label}`,
          date: "2020-01-03",
          security_id: `fictional-award-${label}`,
          vesting_condition_id: "fixture-vesting-start",
        },
      ];
    }),
  ];
}

async function decide(page: Page, recipient: string, label?: "A" | "B") {
  await page.goto("/equity/holder-access");
  await page.getByLabel("Recipient membership ID or email").fill(recipient);
  await page.getByRole("button", { name: "Look up recipient" }).click();
  if (label) {
    await page
      .getByRole("combobox", { name: "Posted stakeholder", exact: true })
      .selectOption({
        label: `Fictional Holder ${label} (fictional-stakeholder-${label.toLowerCase()})`,
      });
    await page.getByRole("button", { name: "Review assignment" }).click();
  }
  await page.getByRole("checkbox", { name: /I approve/ }).check();
  const action = label ? "Assign" : "Revoke";
  await page.getByRole("button", { name: `${action} holder access` }).click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText(
    label ? "Holder access assigned." : "Holder access revoked.",
  );
}

async function probe(page: Page, origin: string, choice: string) {
  const response = await page.request.post(instrument, {
    headers: {
      Origin: origin,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    data: `choice=${choice}`,
  });
  const result = {
    status: response.status(),
    attachment: response.headers()["content-disposition"],
    private: response.headers()["cache-control"]?.includes("no-store"),
  };
  await response.dispose();
  return result;
}

test("isolates holdings and audits authorized documents", async ({
  page,
  browser,
  baseURL,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("The disposable web origin is unavailable.");
  const { companyId, documentId, versionId, laterVersionId } =
    authBrowserSettings().holderFixture;
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  const first = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  const second = await createUser({
    companyId,
    role: "member",
    workspaceScopes: [],
  });
  const foreignCompany = await createCompany("Fictional Foreign Company");
  const outside = await createUser({
    companyId: foreignCompany,
    role: "admin",
    workspaceScopes: [],
  });
  const objects = holderObjects();
  const evidence = [
    {
      transaction_id: "fictional-issue-A",
      kind: "instrument",
      document_id: documentId,
      document_version_id: versionId,
    },
    {
      transaction_id: "fictional-issue-B",
      kind: "instrument",
      document_id: documentId,
      document_version_id: laterVersionId,
    },
  ];
  const query = authEnvironment.query;
  query(`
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

  const otherContext = await browser.newContext({
    baseURL,
    acceptDownloads: false,
  });
  try {
    await page.goto(holdings);
    await expect(page).toHaveURL(/\/sign-in$/u);
    await signIn(page, admin);
    await decide(page, first.email, "A");
    await decide(page, second.email, "B");

    const holder = await otherContext.newPage();
    await holder.setViewportSize({ width: 360, height: 740 });
    await signIn(holder, first);
    const rsc = await holder.request.get(holdings, { headers: { RSC: "1" } });
    expect(rsc.status()).toBe(200);
    const serialized = await rsc.text();
    await rsc.dispose();

    const selected = `?company=${foreignCompany}&holder=${second.id}`;
    await holder.goto(`${holdings}${selected}`);
    await expect(
      holder.getByRole("table", { name: "Stock", exact: true }),
    ).toContainText("143");
    const loaded = await holder.goto(holdings);
    if (!loaded) throw new Error("The holder page did not load.");
    const html = await loaded.text();
    const awards = holder.getByRole("table", { name: "Outstanding grants" });
    const grantCells = awards.getByRole("row").last().getByRole("cell");
    await expect(grantCells.nth(2)).toHaveText("41");
    await expect(grantCells.nth(3)).toHaveText("17");
    await expect(grantCells.nth(4)).toHaveText("24");
    await expect(holder.getByText("268", { exact: true })).toHaveCount(0);
    const download = holder.getByRole("button", {
      name: "Download document 1",
    });
    await expect(download).toBeVisible();

    const rawIds = query(`select jsonb_build_array(
      (select id from public.memberships where company_id = '${companyId}' and user_id = '${first.id}'),
      (select id from public.ocf_objects where company_id = '${companyId}' and ocf_id = 'fictional-stakeholder-a'),
      (select id from public.ocf_objects where company_id = '${companyId}' and ocf_id = 'fictional-issue-A'),
      (select id from public.holder_mapping_decisions where company_id = '${companyId}' and recipient_id = '${first.id}')
    );`);
    const privateValues = [
      companyId,
      first.id,
      documentId,
      versionId,
      laterVersionId,
      "fictional-stock-A",
      "fictional-stock-B",
      "fictional-stakeholder-a",
      "fictional-stakeholder-b",
      "Fictional instrument title",
      "company_id",
      "membership_updated_at",
      "stakeholderOcfId",
      ...JSON.parse(rawIds),
    ];
    expect(
      privateValues.some(
        (value: string) => html.includes(value) || serialized.includes(value),
      ),
      "the HTML and serialized payload exclude source and binding data",
    ).toBe(false);

    const oldChoice = await download.getAttribute("value");
    if (!oldChoice) throw new Error("The holder choice is missing.");
    await page.context().clearCookies();
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, second);
    await page.getByRole("button", { name: "Navigation", exact: true }).click();
    const navigation = page.getByRole("navigation", {
      name: "Workspace navigation",
    });
    const companyEquity = navigation.getByRole("link", { name: "Equity" });
    await expect(companyEquity).toHaveCount(0);
    await navigation.getByRole("link", { name: "My holdings" }).press("Enter");
    await expect(page).toHaveURL(holdings);
    await expect(
      page.getByRole("table", { name: "Stock", exact: true }),
    ).toContainText("268");
    await expect(page.getByText("143", { exact: true })).toHaveCount(0);
    await expect(
      page.getByText("No holder documents are available."),
    ).toBeVisible();
    expect(await probe(page, baseURL, oldChoice)).toEqual({
      status: 404,
      attachment: undefined,
      private: true,
    });

    await page.context().clearCookies();
    await signIn(page, outside);
    await page.goto(`${holdings}?company=${companyId}`);
    await expect(page.getByText(unavailable)).toBeVisible();
    expect((await probe(page, baseURL, oldChoice)).status).toBe(404);

    type Delivery = { status: number; uncached: boolean; exact: boolean };
    let delivery: Delivery | undefined;
    await holder.route(
      `**${instrument}`,
      async (route) => {
        const response = await route.fetch({ maxRedirects: 0 }).catch(() => {
          throw new Error("Could not forward the fictional document request.");
        });
        try {
          const cacheControl = response.headers()["cache-control"];
          delivery = {
            status: response.status(),
            uncached: cacheControl?.includes("no-store") ?? false,
            exact: (await response.body()).equals(
              pdf(["Fictional holder instrument version 1"]),
            ),
          };
          await route.fulfill({ response });
        } finally {
          await response.dispose();
        }
      },
      { times: 1 },
    );

    const sent = holder.waitForEvent("download");
    await download.press("Enter");
    const deliveryStatus = expect.poll(() => delivery, { timeout: 35_000 });
    await deliveryStatus.toEqual({ status: 200, uncached: true, exact: true });
    expect((await sent).suggestedFilename()).toBe("holder-document.bin");

    function exactAudits() {
      return query(`select count(*) from public.audit_log
        where company_id = '${companyId}' and created_by = '${first.id}'
        and action = 'vault.document.read' and resource_id = '${documentId}'
        and details ->> 'document_version_id' = '${versionId}'
        and details ->> 'purpose' = 'download';`);
    }
    expect(exactAudits()).toBe("1");

    await holder.reload();
    await expect(download).toBeVisible();
    const currentChoice = await download.getAttribute("value");
    if (!currentChoice) throw new Error("The refreshed choice is missing.");
    expect(currentChoice).not.toBe(oldChoice);
    expect(await probe(holder, baseURL, oldChoice)).toEqual({
      status: 404,
      attachment: undefined,
      private: true,
    });
    expect(exactAudits()).toBe("1");
    expect((await probe(holder, baseURL, currentChoice)).status).toBe(200);
    expect(exactAudits()).toBe("2");

    await page.context().clearCookies();
    await signIn(page, admin);
    await decide(page, first.email);
    const revocations = query(`select count(*)
      from public.holder_mapping_decisions as decision
      join public.audit_log as audit on audit.company_id = decision.company_id
        and audit.resource_id = decision.audit_reference
        and audit.created_at = decision.created_at
      where decision.company_id = '${companyId}'
        and decision.recipient_id = '${first.id}'
        and decision.created_by = '${admin.id}'
        and decision.revokes_mapping_id is not null
        and audit.action = 'equity.holder_mapping.revoked';`);
    expect(revocations).toBe("1");
    expect(await probe(holder, baseURL, currentChoice)).toEqual({
      status: 404,
      attachment: undefined,
      private: true,
    });
    await holder.goto(holdings);
    await expect(holder.getByText(unavailable)).toBeVisible();
    await expect(holder.getByRole("table")).toHaveCount(0);
    expect(exactAudits()).toBe("2");

    await page.context().clearCookies();
    await signIn(page, second);
    await page.goto(holdings);
    await expect(
      page.getByRole("table", { name: "Stock", exact: true }),
    ).toContainText("268");
  } finally {
    await otherContext.close();
  }
});
