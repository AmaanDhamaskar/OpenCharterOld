import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { z } from "zod";
import {
  authBrowserSettings,
  type localAuthEnvironment,
} from "./auth-environment";
import { expect, signIn, test, type AuthFixtureUser } from "./auth.fixture";
import { dashboardFixture } from "./equity-dashboard-fixture";
import { fillObligation } from "./obligation.fixture";

const route = "/compliance/findings";
const settings = authBrowserSettings();
const { companyId } = settings.agentFixture;
type Query = ReturnType<typeof localAuthEnvironment>["query"];

function civilDay(offset: number) {
  const today = new Date();
  today.setUTCDate(today.getUTCDate() + offset);
  return today.toISOString().slice(0, 10);
}

async function enroll(
  query: Query,
  admin: AuthFixtureUser,
  workspace: "compliance" | "equity",
) {
  const raw = query(`
    select jsonb_build_array(id, to_char(updated_at at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
    from public.memberships
    where company_id = '${companyId}' and user_id = '${admin.id}';
  `);
  const grant = z
    .tuple([z.uuidv4(), z.iso.datetime({ precision: 6 })])
    .parse(JSON.parse(raw));
  const task =
    workspace === "equity" ? "record_integrity" : "compliance_deadlines";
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
          p_workspace_scope: workspace,
          p_task: task,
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

async function editDue(page: Page, id: string, title: string, due: string) {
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

test("shows scheduled and targeted findings and dismisses exact facts", async ({
  page,
  browser,
  baseURL,
  createUser,
  authEnvironment: { query },
}) => {
  test.setTimeout(180_000);
  const [admin, finance, recordMember] = await Promise.all([
    createUser({ companyId, role: "admin", workspaceScopes: [] }),
    createUser({ companyId, role: "finance", workspaceScopes: ["compliance"] }),
    createUser({ companyId, role: "member", workspaceScopes: ["record"] }),
  ]);

  function dispatch() {
    query("select opencharter_private.dispatch_due_sweeps();");
  }

  function filingsFor(source: string, version: number, targeted: boolean) {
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
  const enrollment = await enroll(query, admin, "compliance");
  query(`
    insert into opencharter_private.sweep_tick_state (company_id, schedule_id, schedule_version, next_attempt_at)
    values ('${companyId}', '${enrollment.schedule_id}', ${enrollment.version}, clock_timestamp());
  `);
  dispatch();
  async function waitFact(source: string, version: number, targeted: boolean) {
    await expect
      .poll(() => filingsFor(source, version, targeted), { timeout: 45_000 })
      .toBe("1");
  }
  await waitFact(scheduled, 1, false);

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
  await waitFact(event, 1, true);
  const operator = await browser.newPage({ baseURL });
  const denied = await browser.newPage({ baseURL });
  try {
    await signIn(operator, finance);
    function unchangedObligation() {
      return query(`
        select count(*) from public.obligations o
        where o.company_id = '${companyId}' and o.id = '${scheduled}'
          and o.status = 'open' and o.completed_at is null
          and not exists (
            select 1 from opencharter_private.agent_actions a
            where a.company_id = o.company_id and a.obligation_id = o.id
          )
          and not exists (
            select 1 from opencharter_private.agent_action_executions e
            where e.company_id = o.company_id and e.obligation_id = o.id
          );
      `);
    }
    expect(unchangedObligation()).toBe("1");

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
    expect(unchangedObligation()).toBe("1");

    function receipt() {
      return query(`
      select count(*) from public.audit_log a
      join opencharter_private.agent_findings h on (h.company_id, h.id) = (a.company_id, a.resource_id)
      where a.company_id = '${companyId}' and h.source_id = '${scheduled}'
        and a.action = 'agent.finding.dismissed' and a.created_by = '${finance.id}'
        and a.details->>'version' = '1';
      `);
    }
    expect(receipt()).toBe("1");

    await editDue(page, scheduled, `${title} revised`, due);
    dispatch();
    await waitFact(scheduled, 1, true);
    await operator
      .getByRole("button", { name: "Refresh findings" })
      .press("Enter");
    await expect(finding(operator, event)).toBeVisible();
    await expect(finding(operator, scheduled)).toHaveCount(0);
    expect(receipt()).toBe("1");

    await editDue(page, scheduled, title, civilDay(3));
    dispatch();
    await waitFact(scheduled, 2, true);
    await operator
      .getByRole("button", { name: "Refresh findings" })
      .press("Enter");
    const stale = await openDismissal(operator, scheduled, 2);
    await stale.getByLabel("Reason").selectOption("tracked");
    await editDue(page, scheduled, title, civilDay(4));
    dispatch();
    await waitFact(scheduled, 3, true);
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

    await signIn(denied, recordMember);
    await denied.goto(route);
    await expect(
      denied.getByRole("heading", { name: "Page unavailable" }),
    ).toBeVisible();
    await expect(denied.getByText(scheduled)).toHaveCount(0);

    // Simulate a missing source while keeping the production retention guard.
    query(`
      begin;
      alter table public.obligations disable trigger obligations_keep_occurrences;
      delete from public.obligations
      where company_id = '${companyId}' and id = '${event}';
      alter table public.obligations enable trigger obligations_keep_occurrences;
      commit;
    `);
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
    const unavailable = operator.getByRole("alert").filter({
      hasText: "Findings are unavailable",
    });
    await expect(unavailable).toBeVisible();
    await expect(finding(operator, scheduled)).toHaveCount(0);
    await operator.goto(route);
    await expect(
      operator.getByRole("heading", { name: "Page unavailable" }),
    ).toBeVisible();
  } finally {
    await Promise.all([operator.close(), denied.close()]);
  }
});

test("pages through findings and refreshes to the first page", async ({
  page,
  createCompany,
  createUser,
  authEnvironment: { query },
}) => {
  const pagingCompany = await createCompany("Fictional findings pagination");
  const admin = await createUser({
    companyId: pagingCompany,
    role: "admin",
    workspaceScopes: [],
  });
  const due = civilDay(2);
  await signIn(page, admin);
  // The sweep paths are covered above. Seed one more finding than a full page.
  query(`
    begin;
    do $$
    declare
      actor_session uuid;
    begin
      select id into strict actor_session from auth.sessions
      where user_id = '${admin.id}' order by created_at desc limit 1;
      perform set_config('request.jwt.claims', jsonb_build_object('sub', '${admin.id}',
        'role', 'authenticated', 'is_anonymous', false, 'session_id', actor_session)::text, true);
    end;
    $$;
    with obligations as (
      insert into public.obligations (
        company_id, title, kind, due_on, owner_id, rule_reference, source_citation,
        last_reviewed_on, created_at, updated_at, created_by
      )
      select '${pagingCompany}', 'Fictional deadline ' || n, 'deadline', '${due}', '${admin.id}',
        'Fictional rule', 'Fictional source', current_date, now(), now(), '${admin.id}'
      from generate_series(1, 26) as series(n)
      returning company_id, id, revision, due_on
    ), findings as (
      insert into opencharter_private.agent_findings (
        company_id, workspace_scope, source_id, fact_key, version,
        source_fact_version, severity, last_detected_at
      )
      select company_id, 'compliance', id,
        concat_ws(':', 'compliance', 'manual_deadline', company_id, id),
        1, to_jsonb(revision::text || ':' || to_char(due_on, 'YYYY-MM-DD')), 'medium', now()
      from obligations
      returning company_id, id, version, source_fact_version
    )
    insert into opencharter_private.agent_finding_versions (
      company_id, finding_id, version, fact_version, deadline, proposed_next_step, recorded_at
    )
    select company_id, id, version, source_fact_version, '${due}',
      'Review the deadline with the designated reviewer.', now()
    from findings;
    commit;
  `);
  const sources = z
    .array(z.uuidv4())
    .length(26)
    .parse(
      JSON.parse(
        query(`
          select jsonb_agg(source_id order by id) from opencharter_private.agent_findings
          where company_id = '${pagingCompany}' and workspace_scope = 'compliance';
        `),
      ),
    );
  const first = sources[0]!;
  const last = sources[25]!;

  await page.goto(route);
  const cards = page.getByRole("article");
  const next = page.getByRole("button", { name: "Next findings page" });
  await expect(cards).toHaveCount(25);
  await expect(cards.first()).toContainText(first);
  await expect(finding(page, last)).toHaveCount(0);

  await next.press("Enter");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText(last);
  await expect(next).toHaveCount(0);

  await page.getByRole("button", { name: "Refresh findings" }).press("Enter");
  await expect(cards).toHaveCount(25);
  await expect(cards.first()).toContainText(first);
  await expect(finding(page, last)).toHaveCount(0);
  await expect(next).toBeVisible();
});

test("keeps privileged Equity evidence out of the findings inbox", async ({
  page,
  browser,
  baseURL,
  createUser,
  authEnvironment: { query },
}) => {
  test.setTimeout(90_000);
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  const finance = await createUser({
    companyId,
    role: "finance",
    workspaceScopes: ["equity"],
  });
  const document = randomUUID();
  const version = randomUUID();
  const title = "Fictional sweep instrument";
  const { objects, issuanceA, issuanceB } = dashboardFixture;
  const evidence = [
    {
      transaction_id: issuanceA.id,
      document_id: document,
      document_version_id: version,
      kind: "instrument",
    },
  ];
  await signIn(page, admin);
  await enroll(query, admin, "equity");

  // Use the approved posting path to create the actual T72 posting event.
  query(`
    begin;
    insert into public.documents (id, company_id, title, folder, workspace_scope, privileged, created_by)
    values ('${document}', '${companyId}', '${title}', 'equity', 'equity', false, '${admin.id}');
    insert into public.document_versions (
      id, company_id, document_id, version_number, media_type, size_bytes,
      content_sha256, encrypted_payload, created_by
    ) values (
      '${version}', '${companyId}', '${document}', 1, 'application/pdf', 0, repeat('0', 64),
      jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22)),
      '${admin.id}'
    );
    do $$
    declare
      grant_row public.memberships;
      actor_session uuid;
      proposal jsonb;
      decision jsonb;
      batch jsonb := '${JSON.stringify(objects)}'::jsonb;
    begin
      select * into strict grant_row from public.memberships
      where company_id = '${companyId}' and user_id = '${admin.id}';
      select id into strict actor_session from auth.sessions
      where user_id = '${admin.id}' order by created_at desc limit 1;
      perform set_config('request.jwt.claims', jsonb_build_object('sub', grant_row.user_id,
        'role', 'authenticated', 'is_anonymous', false, 'session_id', actor_session)::text, true);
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
    commit;
    select opencharter_private.dispatch_due_sweeps();
  `);
  const equity = "/equity/findings";
  const instrumentName = "Missing signature evidence";
  const vault = `/equity/vault/${document}/versions/${version}`;
  function filings() {
    return query(`
    select count(*) from opencharter_private.agent_finding_filings f
    join opencharter_private.agent_findings h on (h.company_id, h.id) = (f.company_id, f.finding_id)
    join opencharter_private.agent_jobs j on (j.company_id, j.id) = (f.company_id, f.job_id)
    join opencharter_private.sweep_run_targets t on (t.company_id, t.run_id) = (f.company_id, f.run_id)
    where f.company_id = '${companyId}' and h.fact_key like '%:signature_evidence_missing'
      and j.status = 'succeeded';
    `);
  }
  await expect.poll(filings, { timeout: 45_000 }).toBe("1");
  const rowId = z.uuidv4().parse(
    query(`
      select id from public.ocf_objects
      where company_id = '${companyId}' and ocf_id = '${issuanceB.id}';
    `),
  );
  const transaction = `${equity}/${rowId}`;

  const operator = await browser.newPage({ baseURL });
  try {
    await signIn(operator, finance);
    await operator.goto(equity);
    const sourceLink = operator
      .getByRole("article", { name: "Missing instrument evidence" })
      .filter({ hasText: rowId })
      .getByRole("link", { name: "Open posted transaction" });
    await expect(sourceLink).toHaveAttribute("href", transaction);
    await sourceLink.press("Enter");
    await expect(operator).toHaveURL(transaction);
    await expect(
      operator.getByText(issuanceB.id, { exact: true }),
    ).toBeVisible();
    await expect(operator.getByText(rowId, { exact: true })).toBeVisible();
    await expect(
      operator.getByText(issuanceA.id, { exact: true }),
    ).toHaveCount(0);
    await operator
      .getByRole("link", { name: "Back to Equity findings" })
      .press("Enter");
    await expect(operator).toHaveURL(equity);

    const card = operator.getByRole("article", { name: instrumentName });
    const evidenceLink = card.getByRole("link", {
      name: "Open exact instrument version",
    });
    await expect(evidenceLink).toHaveAttribute("href", vault);
    await expect(
      card.getByRole("button", { name: /Dismiss finding/u }),
    ).toHaveCount(0);
    await evidenceLink.press("Enter");
    await expect(operator).toHaveURL(vault);
    await expect(
      operator.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await operator.goto(equity);
    await expect(evidenceLink).toBeVisible();

    // Match the isolated T89 fixture for protected or moved metadata.
    query(`
      begin;
      alter table public.documents disable trigger documents_enforce_privilege;
      update public.documents set workspace_scope = 'legal', privileged = true
      where company_id = '${companyId}' and id = '${document}';
      alter table public.documents enable trigger documents_enforce_privilege;
      commit;
    `);
    await evidenceLink.press("Enter");
    await expect(
      operator.getByRole("heading", { name: "Page unavailable" }),
    ).toBeVisible();
    await operator.goto(equity);
    const consent = "Missing corporate consent";
    const operatorConsent = operator.getByRole("article", { name: consent });
    await expect(operatorConsent.first()).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(operator.locator(`a[href="${vault}"]`)).toHaveCount(0);
    await page.goto(equity);
    const adminConsent = page.getByRole("article", { name: consent });
    await expect(adminConsent.first()).toBeVisible();
    const adminCard = page.getByRole("article", { name: instrumentName });
    await expect(adminCard).toHaveCount(0);

    query(`
      update public.memberships set workspace_scopes = array['compliance']
      where company_id = '${companyId}' and user_id = '${finance.id}';
    `);
    await operator.goto(transaction);
    await expect(
      operator.getByRole("heading", { name: "Page unavailable" }),
    ).toBeVisible();
    await expect(
      operator.getByText(issuanceB.id, { exact: true }),
    ).toHaveCount(0);
  } finally {
    await operator.close();
  }
});
