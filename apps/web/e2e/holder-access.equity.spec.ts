import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { authBrowserSettings } from "./auth-environment";
import { expect, signIn, test, type AuthFixtureUser } from "./auth.fixture";

const route = "/equity/holder-access";

async function lookup(page: Page, recipient: string) {
  await page.getByLabel("Recipient membership ID or email").fill(recipient);
  await page.getByRole("button", { name: "Look up recipient" }).click();
}

async function reviewAssignment(page: Page) {
  await page
    .getByRole("combobox", { name: "Posted stakeholder", exact: true })
    .selectOption({ label: "Fictional Twin (fictional-b)" });
  await page.getByRole("button", { name: "Review assignment" }).click();
  await expect(
    page.getByRole("heading", { name: "Review assignment" }),
  ).toBeFocused();
}

async function confirm(page: Page, action: "Assign" | "Revoke") {
  const approval = page.getByRole("checkbox", { name: /I approve/ });
  await expect(approval).not.toBeChecked();
  await page.keyboard.press("Tab");
  await expect(approval).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: `${action} holder access` }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
}

async function verifyRestrictedReads(user: AuthFixtureUser, companyId: string) {
  const { api, anonKey } = authBrowserSettings();
  const client = createClient(api, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  try {
    const { data, error } = await client.auth.signInWithPassword({
      email: user.email,
      password: user.password,
    });
    if (error || data.user?.id !== user.id)
      throw new Error("Could not start a restricted caller session");
    const [ledger, documents] = await Promise.all([
      client.from("ocf_objects").select("id").eq("company_id", companyId),
      client.from("documents").select("id").eq("company_id", companyId),
    ]);
    return [ledger, documents].every(
      (result) => !result.error && result.data?.length === 0,
    );
  } catch {
    return false;
  }
}

test("admin holder access decisions are exact and audited", async ({
  page,
  context,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  test.setTimeout(90_000);
  const company = await createCompany("Fictional Holder Company");
  const foreign = await createCompany("Fictional Neighbour Company");
  const grant = randomUUID();
  const admin = await createUser({
    companyId: company,
    role: "admin",
    workspaceScopes: [],
  });
  const recipient = await createUser({
    companyId: company,
    id: grant,
    role: "member",
    workspaceScopes: [],
  });
  const foreignGrant = randomUUID();
  await createUser({
    companyId: foreign,
    id: foreignGrant,
    role: "member",
    workspaceScopes: [],
  });
  const first = randomUUID();
  const second = randomUUID();
  const posting = randomUUID();
  const query = authEnvironment.query;

  query(`
    begin;
    create temp table fixture_rows (id uuid, position int, ocf_id text);
    insert into fixture_rows values
      ('${first}', 1, 'fictional-a'), ('${second}', 2, 'fictional-b');
    create temp view fixture_objects as
      select *, jsonb_build_object('id', ocf_id, 'object_type', 'STAKEHOLDER',
        'stakeholder_type', 'INDIVIDUAL', 'name',
        jsonb_build_object('legal_name', 'Fictional Twin')) as payload
      from fixture_rows;
    insert into public.equity_postings (company_id, id, ledger_revision, request_id, approval_id,
      proposed_by, approved_by, proposed_at, approved_at, posted_at, intent, batch_size, batch_sha256)
    select '${company}', '${posting}', 1, gen_random_uuid(), gen_random_uuid(), '${admin.id}',
      '${admin.id}', '2026-01-01', '2026-01-02', '2026-01-03', 'post_native', 2,
      opencharter_private.equity_batch_sha256('${company}', 'post_native', 0,
        jsonb_agg(payload order by position))
    from fixture_objects;
    insert into public.ocf_objects (company_id, id, posting_id, ledger_revision, source,
      batch_size, position, object_type, ocf_id, payload)
    select '${company}', id, '${posting}', 1, 'native', 2, position, 'STAKEHOLDER', ocf_id, payload
    from fixture_objects;
    insert into public.documents (company_id, title, folder, workspace_scope, privileged, created_by)
    values ('${company}', 'Fictional Equity document', 'contracts', 'equity', false, '${admin.id}');
    commit;
  `);

  function auditCount() {
    return query(`select count(*) from public.audit_log
      where company_id = '${company}' and resource_type = 'holder_mapping';`);
  }

  const status = page.getByRole("main").getByRole("status");
  await signIn(page, admin);
  await page.goto(route);
  await lookup(page, foreignGrant);
  await expect(status).toContainText("No unique current membership");

  await lookup(page, recipient.email);
  await expect(
    page.getByRole("option", { name: "Fictional Twin (fictional-a)" }),
  ).toBeAttached();
  await reviewAssignment(page);
  await expect(page.getByText(second, { exact: true })).toBeVisible();
  await expect(page.getByText(first, { exact: true })).toHaveCount(0);
  await expect(page.getByText(grant, { exact: true })).toBeVisible();
  await expect(page.getByText(recipient.id, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(
    page.getByLabel("Recipient membership ID or email"),
  ).toBeVisible();
  expect(auditCount()).toBe("0");

  await lookup(page, grant);
  await reviewAssignment(page);
  query(`update public.memberships set workspace_scopes = array['record']
    where company_id = '${company}' and id = '${grant}';`);
  await confirm(page, "Assign");
  await expect(status).toContainText("record or access changed");
  expect(auditCount()).toBe("0");

  await page.getByRole("button", { name: "Look up a recipient" }).click();
  await lookup(page, grant);
  await reviewAssignment(page);
  await confirm(page, "Assign");
  await expect(status).toHaveText("Holder access assigned.");
  expect(auditCount()).toBe("1");
  expect(await verifyRestrictedReads(recipient, company)).toBe(true);

  await context.clearCookies();
  await signIn(page, recipient);
  await page.goto(route);
  await expect(
    page.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Recipient membership ID or email"),
  ).toHaveCount(0);

  await context.clearCookies();
  await signIn(page, admin);
  await page.goto(route);
  query(`update auth.users set email_confirmed_at = null
    where id = '${recipient.id}';`);
  await lookup(page, grant);
  await expect(
    page.getByRole("heading", { name: "Review revocation" }),
  ).toBeFocused();
  await expect(
    page.getByText("Reserved. Recipient verification is unavailable."),
  ).toBeVisible();
  await expect(page.getByText(second, { exact: true })).toBeVisible();
  await confirm(page, "Revoke");
  await expect(status).toHaveText("Holder access revoked.");
  expect(auditCount()).toBe("2");

  const exactAudits = query(`
    select count(*) from public.holder_mapping_decisions d
    join public.audit_log a on a.company_id = d.company_id
      and a.resource_id = d.audit_reference and a.created_at = d.created_at
      and a.created_by = d.created_by and a.resource_type = 'holder_mapping'
      and a.action = case when d.revokes_mapping_id is null
        then 'equity.holder_mapping.assigned' else 'equity.holder_mapping.revoked' end
    where d.company_id = '${company}' and a.created_by = '${admin.id}'
      and d.recipient_id = '${recipient.id}' and d.recipient_membership_id = '${grant}'
      and d.stakeholder_id = '${second}' and a.details = '{}'::jsonb;
  `);
  expect(exactAudits).toBe("2");

  await page.getByRole("button", { name: "Look up a recipient" }).click();
  await lookup(page, grant);
  await reviewAssignment(page);
  await confirm(page, "Assign");
  await expect(status).toContainText("may have been recorded");
  expect(auditCount()).toBe("2");
  await page.getByRole("button", { name: "Look up a recipient" }).click();
  await lookup(page, grant);
  await expect(page.getByText("None", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(
    (url) => url.pathname === route && url.search === "",
  );
});
