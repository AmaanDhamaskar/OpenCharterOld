import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect } from "./auth.fixture";

const listPath = "/agent-history?workspace=compliance";
const unavailable = "Run history is unavailable.";
const details = (page: Page) =>
  page.getByRole("region", { name: "Agent run details" });

function runPath(runId: string) {
  return listPath + "&task=compliance_close&runId=" + runId;
}

export async function expectHistoryDenied(page: Page, runId: string) {
  await page.goto(runPath(runId));
  await expect(page.getByText(unavailable, { exact: true })).toBeVisible();
  await expect(details(page)).toHaveCount(0);
}

export async function expectHistoryHiddenFromViewer(page: Page, runId: string) {
  await page.goto(listPath);
  await expect(
    page.getByText("No runs are available on this page."),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: `Obligation closure · ${runId}` }),
  ).toHaveCount(0);
  await expectHistoryDenied(page, runId);
}

export async function verifyClosureHistory({
  page,
  query,
  companyId,
  actorId,
  actionId,
  originalVersionId,
  replacementVersionId,
  executionId,
  deciderId,
}: {
  page: Page;
  query: (sql: string) => string;
  companyId: string;
  actorId: string;
  actionId: string;
  originalVersionId: string;
  replacementVersionId: string;
  executionId: string;
  deciderId: string;
}) {
  const runId = query(`
    select run_id from opencharter_private.agent_actions
    where company_id = '${companyId}' and id = '${actionId}';
  `);
  expect(runId).toMatch(/^[a-f0-9-]{36}$/u);
  await expect
    .poll(() =>
      query(`select status from opencharter_private.agent_runs
        where company_id = '${companyId}' and id = '${runId}';`),
    )
    .toBe("succeeded");

  const audits = () =>
    Number(
      query(`select count(*) from public.audit_log
        where company_id = '${companyId}' and resource_id = '${runId}'
          and created_by = '${actorId}' and action = 'agent.history.read'
          and (details ->> 'last_sequence')::int = (
            select max(sequence) from opencharter_private.agent_run_events
            where company_id = '${companyId}' and run_id = '${runId}'
          );`),
    );
  const before = audits();
  const navigation = page.getByRole("navigation", {
    name: "Workspace navigation",
  });
  await navigation.getByRole("link", { name: "Agent run history" }).click();
  await page
    .getByRole("navigation", { name: "Run history workspaces" })
    .getByRole("link", { name: "Compliance", exact: true })
    .click();
  const run = page.getByRole("link", { name: `Obligation closure · ${runId}` });
  await run.click();
  const detail = details(page);
  await expect(detail.getByText(runId, { exact: true })).toBeVisible();
  const actions = detail.getByRole("list").getByRole("listitem");
  await expect(actions).toHaveCount(2);
  await expect(actions.nth(0)).toContainText(originalVersionId);
  await expect(actions.nth(0)).toContainText("Edited");
  await expect(actions.nth(1)).toContainText(replacementVersionId);
  await expect(actions.nth(1)).toContainText(deciderId);
  await expect(actions.nth(1)).toContainText(executionId);
  expect(audits()).toBeGreaterThan(before);
  await expect(detail.getByRole("link")).toHaveCount(0);

  const incomplete = randomUUID();
  const corrupted = randomUUID();
  query(`
    insert into opencharter_private.agent_runs (
      id, company_id, actor_id, membership_id, membership_updated_at,
      workspace_scope, run_kind, task, request_id, invocation_session_id
    )
    select seeded.id, company_id, actor_id, membership_id, membership_updated_at,
      workspace_scope, run_kind, task, gen_random_uuid(), invocation_session_id
    from opencharter_private.agent_runs
    cross join (values ('${incomplete}'::uuid), ('${corrupted}'::uuid)) seeded(id)
    where company_id = '${companyId}' and agent_runs.id = '${runId}';

    -- An otherwise valid envelope from another run cannot authenticate here.
    select opencharter_private.append_agent_history_event(
      '${companyId}', '${corrupted}', 1, gen_random_uuid(), purpose, envelope
    )
    from opencharter_private.agent_run_events
    where company_id = '${companyId}' and run_id = '${runId}' and sequence = 1;
  `);
  await page.goto(runPath(incomplete));
  await expect(detail).toContainText("No additional history is available.");
  await expect(detail.getByText(replacementVersionId)).toHaveCount(0);
  await expectHistoryDenied(page, corrupted);
  await expectHistoryDenied(page, randomUUID());

  await page.goto(listPath);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let delivered = false;
  await page.route("**/api/agent/history", async (route) => {
    if (route.request().postDataJSON().kind !== "detail") {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    try {
      delivered = response.ok();
      await held;
      await route.fulfill({ response });
    } catch {
      // A request abandoned by the browser may no longer accept a reply.
    } finally {
      await response.dispose();
    }
  });
  try {
    await run.click();
    await expect.poll(() => delivered).toBe(true);
    await page.getByRole("link", { name: "Back to runs" }).click();
    await expect(run).toBeVisible();
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expect(detail).toHaveCount(0);
  await run.click();
  await expect(detail.getByText(runId, { exact: true })).toBeVisible();

  return runId;
}

export async function verifyHistoryGrantChanges({
  page,
  query,
  companyId,
  actorId,
  runId,
}: {
  page: Page;
  query: (sql: string) => string;
  companyId: string;
  actorId: string;
  runId: string;
}) {
  await page.goto(runPath(runId));
  const detail = details(page);
  await expect(detail.getByText(runId, { exact: true })).toBeVisible();

  const setScope = (scope: "equity" | "compliance") =>
    query(`update public.memberships set workspace_scopes = array['${scope}']
      where company_id = '${companyId}' and user_id = '${actorId}';`);
  await page.goto("/equity");
  setScope("equity");
  await page.goBack();
  await expect(page.getByRole("status")).toHaveText(unavailable);
  await expect(detail).toHaveCount(0);
  setScope("compliance");
  await expectHistoryDenied(page, runId);
  await page.goto(listPath);
  await expect(
    page.getByText("No runs are available on this page."),
  ).toBeVisible();
}
