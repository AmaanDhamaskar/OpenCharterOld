import type { Page } from "@playwright/test";
import { z } from "zod";
import {
  authBrowserSettings,
  type localAuthEnvironment,
} from "./auth-environment";
import { expect, signIn, test, type AuthFixtureUser } from "./auth.fixture";
import { fillObligation } from "./obligation.fixture";

const route = "/compliance/findings";
const settings = authBrowserSettings();
const { companyId, closure } = settings.agentFixture;
type Query = ReturnType<typeof localAuthEnvironment>["query"];

function civilDay(offset: number) {
  const today = new Date();
  today.setUTCDate(today.getUTCDate() + offset);
  return today.toISOString().slice(0, 10);
}

async function enroll(query: Query, admin: AuthFixtureUser) {
  const grant = z
    .tuple([z.uuidv4(), z.iso.datetime({ precision: 6 })])
    .parse(JSON.parse(query(`
      select jsonb_build_array(id, to_char(updated_at at time zone 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
      from public.memberships
      where company_id = '${companyId}' and user_id = '${admin.id}';
    `)));
  const headers = {
    apikey: settings.anonKey,
    "Content-Type": "application/json",
  };
  try {
    const login = await fetch(
      `${settings.api}/auth/v1/token?grant_type=password`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ email: admin.email, password: admin.password }),
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!login.ok) throw new Error();
    const { access_token } = z
      .object({ access_token: z.string().min(1) })
      .parse(await login.json());
    const response = await fetch(
      `${settings.api}/rest/v1/rpc/change_sweep_schedule`,
      {
        method: "POST",
        headers: { ...headers, Authorization: `Bearer ${access_token}` },
        body: JSON.stringify({
          p_company_id: companyId,
          p_actor_id: admin.id,
          p_membership_id: grant[0],
          p_membership_updated_at: grant[1],
          p_workspace_scope: "compliance",
          p_task: "compliance_deadlines",
          p_operation: "enroll",
          p_expected_version: 0,
          p_cadence_minutes: 10_080,
          p_approved: true,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) throw new Error();
    return z
      .tuple([z.object({ schedule_id: z.uuidv4(), version: z.literal(1) })])
      .parse(await response.json())[0];
  } catch {
    throw new Error("Could not enroll the disposable signed sweep fixture");
  }
}

async function addDeadline(page: Page, title: string, due: string) {
  await page.goto("/compliance/obligations/new");
  await fillObligation(page, title);
  await page.getByLabel("Due date", { exact: true }).fill(due);
  await page
    .getByLabel("Last reviewed date", { exact: true })
    .fill(civilDay(0));
  await page.getByRole("button", { name: "Add obligation" }).press("Enter");
  await expect(
    page.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  return z.uuidv4().parse(new URL(page.url()).pathname.split("/").at(-1));
}

async function editDeadline(
  page: Page,
  id: string,
  title: string,
  due: string,
) {
  await page.goto(`/compliance/obligations/${id}?mode=edit`);
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Due date", { exact: true }).fill(due);
  await page.getByRole("button", { name: "Save obligation" }).press("Enter");
  await expect(page).toHaveURL(`/compliance/obligations/${id}`);
}

function finding(page: Page, id: string) {
  return page.getByRole("article").filter({ hasText: id });
}

async function openDismissal(page: Page, id: string, version: number) {
  await finding(page, id)
    .getByRole("button", { name: /Dismiss finding/u })
    .press("Enter");
  const dialog = page.getByRole("dialog", { name: "Dismiss finding" });
  await expect(dialog).toContainText(`version ${version}`);
  await expect(dialog).toContainText(id);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(
    dialog.getByRole("button", { name: "Confirm dismissal" }),
  ).toBeDisabled();
  return dialog;
}

async function proposeClosure(page: Page, id: string) {
  await page.goto(`/compliance/obligations/${id}?mode=propose`);
  await page
    .getByRole("button", { name: "Load evidence document choices" })
    .press("Enter");
  await page
    .getByRole("radio", {
      name: `Fictional filing confirmation · Document ${closure.documentId}`,
      exact: true,
    })
    .press("Space");
  await expect(
    page.getByRole("radio", { name: /privileged filing note/u }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Load evidence version choices" })
    .press("Enter");
  await page
    .getByLabel("Evidence version", { exact: true })
    .selectOption({ label: "Version 1" });
  await page.getByRole("button", { name: "Review proposal" }).press("Enter");
  await page
    .getByRole("dialog", { name: "Confirm closure proposal" })
    .getByRole("button", { name: "Submit proposal" })
    .press("Enter");
  await expect(page.getByText("Proposal pending approval.")).toBeVisible();
}

test("shows scheduled and targeted findings and dismisses exact facts", async ({
  page,
  browser,
  baseURL,
  createUser,
  authEnvironment: { query },
}) => {
  test.setTimeout(180_000);
  const [admin, finance, counsel] = await Promise.all([
    createUser({ companyId, role: "admin", workspaceScopes: [] }),
    createUser({ companyId, role: "finance", workspaceScopes: ["compliance"] }),
    createUser({ companyId, role: "counsel", workspaceScopes: ["equity"] }),
  ]);

  function dispatch() {
    query("select opencharter_private.dispatch_due_sweeps();");
  }

  function completedFilings(
    source: string,
    version: number,
    targeted: boolean,
  ) {
    const target = targeted
      ? `t.targets = array[row('obligation', '${source}')::opencharter_private.sweep_target]`
      : "t.run_id is null";
    return query(`
      select count(*) from opencharter_private.agent_finding_filings f
      join opencharter_private.agent_findings h on (h.company_id, h.id) = (f.company_id, f.finding_id)
      join opencharter_private.agent_jobs j on (j.company_id, j.id) = (f.company_id, f.job_id)
      left join opencharter_private.sweep_run_targets t on (t.company_id, t.run_id) = (f.company_id, f.run_id)
      where f.company_id = '${companyId}' and h.source_id = '${source}' and h.workspace_scope = 'compliance'
        and f.version = ${version} and j.status = 'succeeded' and ${target};
    `);
  }

  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, admin);
  const due = civilDay(2);
  const title = "Fictional calendar review";
  const scheduled = await addDeadline(page, title, due);
  const enrollment = await enroll(query, admin);
  query(`
    insert into opencharter_private.sweep_tick_state (company_id, schedule_id, schedule_version, next_attempt_at)
    values ('${companyId}', '${enrollment.schedule_id}', ${enrollment.version}, clock_timestamp());
  `);
  dispatch();
  const waitForFiling = (source: string, version: number, targeted: boolean) =>
    expect
      .poll(() => completedFilings(source, version, targeted), {
        timeout: 45_000,
      })
      .toBe("1");
  await waitForFiling(scheduled, 1, false);

  await page.goto("/inbox");
  await expect(page.getByRole("tab", { name: "Approvals" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByRole("tab", { name: "Findings" }).press("Enter");
  await page.getByRole("link", { name: "Compliance findings" }).press("Enter");
  await expect(page).toHaveURL(route);
  const scheduledCard = finding(page, scheduled);
  await expect(scheduledCard).toContainText("Medium");
  await expect(scheduledCard).toContainText(
    "Review the deadline with the designated reviewer.",
  );
  await expect(scheduledCard.locator(`time[datetime="${due}"]`)).toBeVisible();
  await expect(scheduledCard.locator('time[datetime$="Z"]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
  await scheduledCard
    .getByRole("link", { name: "Open obligation" })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();

  const event = await addDeadline(page, "Fictional event review", civilDay(-1));
  dispatch();
  await waitForFiling(event, 1, true);
  const operator = await browser.newPage({ baseURL });
  const denied = await browser.newPage({ baseURL });
  try {
    await signIn(operator, finance);
    await proposeClosure(operator, scheduled);
    const pending = () => query(`
      select count(*) from opencharter_private.agent_actions a
      join public.obligations o on (o.company_id, o.id) = (a.company_id, a.obligation_id)
      where a.company_id = '${companyId}' and a.obligation_id = '${scheduled}'
        and o.status = 'open' and o.completed_at is null
        and not exists (
          select 1 from opencharter_private.agent_action_decisions d
          where d.company_id = a.company_id and d.action_id = a.id
        );
    `);
    expect(pending()).toBe("1");

    await operator.goto(route);
    await expect(finding(operator, event)).toContainText("High");
    await openDismissal(operator, scheduled, 1);
    await operator.keyboard.press("Escape");
    const dismissButton = finding(operator, scheduled).getByRole("button", {
      name: /Dismiss finding/u,
    });
    await expect(dismissButton).toBeFocused();

    const dialog = await openDismissal(operator, scheduled, 1);
    await dialog.getByLabel("Reason").selectOption("reviewed");
    await dialog
      .getByRole("button", { name: "Confirm dismissal" })
      .press("Enter");
    await expect(
      operator.getByRole("status").filter({ hasText: "Finding dismissed." }),
    ).toBeVisible();
    await expect(finding(operator, scheduled)).toHaveCount(0);
    expect(pending()).toBe("1");

    const receipt = () => query(`
      select count(*) from public.audit_log a
      join opencharter_private.agent_findings h on (h.company_id, h.id) = (a.company_id, a.resource_id)
      where a.company_id = '${companyId}' and h.source_id = '${scheduled}'
        and a.action = 'agent.finding.dismissed' and a.created_by = '${finance.id}'
        and a.details->>'version' = '1';
    `);
    expect(receipt()).toBe("1");

    await editDeadline(page, scheduled, `${title} revised`, due);
    dispatch();
    await waitForFiling(scheduled, 1, true);
    await operator
      .getByRole("button", { name: "Refresh findings" })
      .press("Enter");
    await expect(finding(operator, event)).toBeVisible();
    await expect(finding(operator, scheduled)).toHaveCount(0);
    expect(receipt()).toBe("1");

    await editDeadline(page, scheduled, title, civilDay(3));
    dispatch();
    await waitForFiling(scheduled, 2, true);
    await operator
      .getByRole("button", { name: "Refresh findings" })
      .press("Enter");
    const stale = await openDismissal(operator, scheduled, 2);
    await stale.getByLabel("Reason").selectOption("tracked");
    await editDeadline(page, scheduled, title, civilDay(4));
    dispatch();
    await waitForFiling(scheduled, 3, true);
    await stale
      .getByRole("button", { name: "Confirm dismissal" })
      .press("Enter");
    await expect(
      operator.getByText(/Could not confirm dismissal/u),
    ).toBeVisible();
    await expect(
      finding(operator, scheduled).getByText("3", { exact: true }),
    ).toBeVisible();
    expect(receipt()).toBe("1");

    await signIn(denied, counsel);
    await denied.goto("/equity/findings");
    await expect(
      denied.getByRole("heading", { name: "Equity findings" }),
    ).toBeVisible();
    await expect(
      denied.getByText("No current findings on this page."),
    ).toBeVisible();
    await expect(
      denied.getByRole("button", { name: /Dismiss finding/u }),
    ).toHaveCount(0);
    await denied.goto(route);
    await expect(
      denied.getByRole("heading", { name: "Page unavailable" }),
    ).toBeVisible();
    await expect(denied.getByText(scheduled)).toHaveCount(0);

    query(`delete from public.obligations where company_id = '${companyId}' and id = '${event}';`);
    await finding(operator, event)
      .getByRole("link", { name: "Open obligation" })
      .press("Enter");
    await expect(
      operator.getByRole("heading", { name: "Page unavailable" }),
    ).toBeVisible();
    await operator.goto(route);
    await expect(finding(operator, scheduled)).toBeVisible();
    await expect(finding(operator, event)).toHaveCount(0);

    query(`
      update public.memberships set workspace_scopes = array['equity']
      where company_id = '${companyId}' and user_id = '${finance.id}';
    `);
    await operator
      .getByRole("button", { name: "Refresh findings" })
      .press("Enter");
    await expect(operator.getByRole("alert")).toContainText(
      "Findings are unavailable",
    );
    await expect(finding(operator, scheduled)).toHaveCount(0);
    await operator.goto(route);
    await expect(
      operator.getByRole("heading", { name: "Page unavailable" }),
    ).toBeVisible();
  } finally {
    await Promise.all([operator.close(), denied.close()]);
  }
});
