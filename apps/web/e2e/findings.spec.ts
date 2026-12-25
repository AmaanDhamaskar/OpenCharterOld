import { z } from "zod";
import { expect, signIn, test } from "./auth.fixture";
import { civilDay, finding, route } from "./findings.fixture";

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
  // Seed one more finding than a full page in the separate pagination company.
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
