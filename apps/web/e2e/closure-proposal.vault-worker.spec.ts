import type { Page } from "@playwright/test";
import {
  expectHistoryHiddenFromViewer,
  verifyClosureHistory,
  verifyHistoryGrantChanges,
} from "./agent-history.fixture";
import { expectAssistantReply } from "./assistant-response.fixture";
import { authBrowserSettings } from "./auth-environment";
import { expect, signIn, test } from "./auth.fixture";
import { registerFindingSweepTests } from "./findings.fixture";
import { addObligation } from "./obligation.fixture";

// Keep writes to the poller fixture company in declaration order.
test.describe.configure({ mode: "default" });

type Evidence = { documentId: string; versionId: string };
const evidenceTitle = "Fictional filing confirmation";
const privilegedTitle = "Fictional privileged filing note";

function closureResponse(response: { url(): string }) {
  return new URL(response.url()).pathname === "/api/agent";
}

async function selectEvidence(page: Page, evidence: Evidence) {
  const review = page.getByRole("button", { name: "Review proposal" });
  await expect(review).toBeDisabled();
  await page
    .getByRole("button", { name: "Load evidence document choices" })
    .press("Enter");
  await page
    .getByRole("radio", {
      name: `${evidenceTitle} · Document ${evidence.documentId}`,
      exact: true,
    })
    .press("Space");
  await expect(review).toBeDisabled();
  await page
    .getByRole("button", { name: "Load evidence version choices" })
    .press("Enter");
  const versions = page.getByLabel("Evidence version", { exact: true });
  await expect(versions.getByRole("option", { name: "Version 2" })).toHaveCount(
    1,
  );
  await versions.selectOption({ label: "Version 1" });
  await review.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Confirm closure proposal" });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(dialog).toContainText(evidence.documentId);
  await expect(dialog).toContainText(evidence.versionId);
  await expect(dialog).toContainText("Version 1");
  return dialog;
}

test("proposes the exact displayed closure through the worker under current Compliance access", async ({
  page,
  browser,
  baseURL,
  createUser,
  authEnvironment,
}) => {
  test.setTimeout(150_000);
  const { companyId, closure: selected } = authBrowserSettings().agentFixture;
  const finance = await createUser({
    companyId,
    role: "finance",
    workspaceScopes: ["compliance"],
  });
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });

  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, finance);
  const title = "Fictional manual deadline";
  const detail = await addObligation(page, title);
  const obligationId = detail.split("/").at(-1);
  const proposalPath = `${detail}?mode=propose`;
  const actionCount = () =>
    authEnvironment.query(`
      select count(*) from opencharter_private.agent_actions
      where company_id = '${companyId}' and obligation_id = '${obligationId}';
    `);
  const command = (revision: number) => ({
    workspace: "compliance",
    command: {
      task: "compliance_close",
      obligationId,
      obligationRevision: revision,
      evidence: {
        document_id: selected.documentId,
        document_version_id: selected.versionId,
      },
    },
  });

  await page.getByRole("button", { name: "Agent", exact: true }).press("Enter");
  const panel = page.getByRole("region", { name: "Agent panel" });
  await panel.getByRole("combobox", { name: "Workspace" }).click();
  await page.getByRole("option", { name: "Compliance", exact: true }).click();
  await panel
    .getByRole("link", { name: "Choose an obligation to propose closure" })
    .press("Enter");
  await expect(page).toHaveURL("/compliance?status=open");
  await panel.getByRole("button", { name: "Close assistant" }).click();
  await page.getByRole("link", { name: title, exact: true }).press("Enter");
  await page.getByRole("link", { name: "Propose closure" }).press("Enter");
  await expect(page).toHaveURL(proposalPath);

  const firstReview = await selectEvidence(page, selected);
  await expect(firstReview).toContainText("Obligation revision 1");
  await expect(firstReview).toContainText(
    "record the selected document version",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
  expect(actionCount()).toBe("0");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Review proposal" }),
  ).toBeFocused();
  await expect(
    page.getByRole("radio", {
      name: `${evidenceTitle} · Document ${selected.otherDocumentId}`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("radio", { name: /privileged filing note/u }),
  ).toHaveCount(0);

  const editor = await page.context().newPage();
  try {
    await editor.goto(`${detail}?mode=edit`);
    await editor.getByLabel("Title", { exact: true }).fill(`${title} revised`);
    await editor
      .getByRole("button", { name: "Save obligation" })
      .press("Enter");
    await expect(editor).toHaveURL(detail);
  } finally {
    await editor.close();
  }

  await page.getByRole("button", { name: "Review proposal" }).press("Enter");
  await page
    .getByRole("dialog", { name: "Confirm closure proposal" })
    .getByRole("button", { name: "Submit proposal" })
    .press("Enter");
  await expect(page.getByText(/Could not submit the proposal/u)).toBeVisible();
  expect(actionCount()).toBe("0");

  await page.reload();
  const changedReview = await selectEvidence(page, selected);
  await expect(changedReview).toContainText("Obligation revision 2");
  await page.route(
    "**/api/agent",
    async (route) => {
      // This POST is dispatched only after the server action confirms.
      authEnvironment.query(`
        update public.memberships set workspace_scopes = array['compliance', 'equity']
        where company_id = '${companyId}' and user_id = '${finance.id}';
      `);
      await route.continue();
    },
    { times: 1 },
  );
  const changedResponse = page.waitForResponse(closureResponse);
  await changedReview
    .getByRole("button", { name: "Submit proposal" })
    .press("Enter");
  expect((await changedResponse).status()).toBe(403);
  await expect(page.getByText(/Could not confirm the proposal/u)).toBeVisible();
  expect(actionCount()).toBe("0");

  const denied = await browser.newPage({ baseURL });
  try {
    await signIn(denied, member);
    await denied.goto(proposalPath);
    await expect(
      denied.getByRole("heading", { name: "Page unavailable" }),
    ).toBeVisible();
    await expect(denied.getByText(privilegedTitle)).toHaveCount(0);
    const response = await denied.request.post("/api/agent", {
      headers: { Origin: baseURL ?? "" },
      data: command(2),
    });
    expect(response.status()).toBe(403);
    expect(actionCount()).toBe("0");
  } finally {
    await denied.close();
  }

  await page.reload();
  const finalReview = await selectEvidence(page, selected);
  await expect(finalReview).toContainText("Obligation revision 2");
  const submitted = page.waitForResponse(closureResponse);
  await finalReview
    .getByRole("button", { name: "Submit proposal" })
    .press("Enter");
  const response = await submitted;
  const { closureConfirmation, ...exactCommand } = response
    .request()
    .postDataJSON() as ReturnType<typeof command> & {
    closureConfirmation?: string;
  };
  expect(typeof closureConfirmation).toBe("string");
  expect(exactCommand).toEqual(command(2));
  await expectAssistantReply(response, "pending_action", actionCount);
  await expect(page.getByText("Proposal pending approval.")).toBeVisible();
  await expect(
    page.getByRole("article", { name: "Close an obligation" }),
  ).toContainText(selected.versionId);
  expect(actionCount()).toBe("1");
  expect(
    authEnvironment.query(`
      select count(*)
      from opencharter_private.agent_actions a
      join public.obligations o on (o.company_id, o.id) = (a.company_id, a.obligation_id)
      where a.company_id = '${companyId}' and a.actor_id = '${finance.id}'
        and a.effect = 'close_obligation' and a.obligation_id = '${obligationId}'
        and a.obligation_revision = 2 and a.evidence_document_id = '${selected.documentId}'
        and a.evidence_document_version_id = '${selected.versionId}'
        and o.status = 'open' and o.revision = 2 and o.completed_at is null
        and o.evidence_document_version_id is null and a.expires_at > clock_timestamp()
        and not exists (
          select 1 from opencharter_private.agent_action_decisions d
          where d.company_id = a.company_id and d.action_id = a.id
        );
    `),
  ).toBe("1");
  await page.getByRole("link", { name: "Back to obligation" }).press("Enter");
  await expect(page).toHaveURL(detail);
  await expect(page.getByText("Proposal pending approval.")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Propose closure" }),
  ).toBeVisible();
});

const interruptions = ["stop waiting", "navigate away", "lost response"];

for (const interruption of interruptions) {
  test(`keeps a dispatched closure uncertain after ${interruption}`, async ({
    page,
    createUser,
    authEnvironment,
  }) => {
    test.setTimeout(90_000);
    const { companyId, closure: selected } = authBrowserSettings().agentFixture;
    const finance = await createUser({
      companyId,
      role: "finance",
      workspaceScopes: ["compliance"],
    });
    await signIn(page, finance);
    const detail = await addObligation(page, "Fictional interrupted closure");
    const obligationId = detail.split("/").at(-1);
    const proposalPath = `${detail}?mode=propose`;
    await page.goto(proposalPath);
    const review = await selectEvidence(page, selected);
    let brokerStatus: number | undefined;
    let dropReply: (() => Promise<void>) | undefined;
    await page.route("**/api/agent", async (route) => {
      const response = await route.fetch();
      brokerStatus = response.status();
      dropReply = () => route.abort().catch(() => {});
      await response.dispose();
    });
    try {
      await review
        .getByRole("button", { name: "Submit proposal" })
        .press("Enter");
      await expect.poll(() => brokerStatus, { timeout: 30_000 }).toBe(200);
      const stop = page.getByRole("button", { name: "Stop waiting" });
      const back = page.getByRole("link", { name: "Back to obligation" });
      if (interruption === "stop waiting") {
        await stop.press("Enter");
        await expect(
          page.getByText(
            "Stopped waiting. The proposal may already be recorded.",
          ),
        ).toBeVisible();
      } else if (interruption === "lost response") {
        await dropReply?.();
        await expect(
          page.getByText(
            "Could not confirm the proposal. It may already be recorded.",
          ),
        ).toBeVisible();
      }
      await back.press("Enter");
      await expect(page).toHaveURL(detail);
      await page.getByRole("link", { name: "Propose closure" }).press("Enter");
      await expect(page).toHaveURL(proposalPath);
      await expect(
        page.getByText(
          "An earlier submission in this tab may have recorded a proposal.",
        ),
      ).toBeVisible();
      await expect(
        page.getByText(
          "Verify the outcome before submitting another proposal for this obligation.",
        ),
      ).toBeVisible();
      await expect(page.getByText("Proposal pending approval.")).toHaveCount(0);
      expect(
        authEnvironment.query(`
          select count(*)
          from opencharter_private.agent_actions a
          join public.obligations o on (o.company_id, o.id) = (a.company_id, a.obligation_id)
          where a.company_id = '${companyId}' and a.obligation_id = '${obligationId}'
            and a.actor_id = '${finance.id}' and o.status = 'open' and o.revision = 1;
        `),
      ).toBe("1");
    } finally {
      await dropReply?.();
    }
  });
}

test("reviews, rejects, edits and executes exact closure proposals from the inbox", async ({
  page,
  browser,
  baseURL,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  test.setTimeout(240_000);
  const { companyId, closure: evidence } = authBrowserSettings().agentFixture;
  const proposer = await createUser({
    companyId,
    role: "finance",
    workspaceScopes: ["compliance"],
  });
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  await signIn(page, proposer);

  async function propose(title: string) {
    const detail = await addObligation(page, title);
    const obligationId = detail.split("/").at(-1);
    await page.getByRole("link", { name: "Propose closure" }).press("Enter");
    const confirmation = await selectEvidence(page, evidence);
    await confirmation
      .getByRole("button", { name: "Submit proposal" })
      .press("Enter");
    await expect(page.getByText("Proposal pending approval.")).toBeVisible();
    const actionId = authEnvironment.query(`
      select id from opencharter_private.agent_actions
      where company_id = '${companyId}' and obligation_id = '${obligationId}'
        and actor_id = '${proposer.id}';
    `);
    expect(actionId).toMatch(/^[a-f0-9-]{36}$/u);
    return { detail, obligationId, actionId };
  }

  const rejected = await propose("Fictional rejected closure");
  const edited = await propose("Fictional edited closure");
  const stale = await propose("Fictional stale closure");
  await page.getByRole("link", { name: "Open approvals inbox" }).press("Enter");
  await expect(page).toHaveURL("/inbox");
  await expect(
    page.getByRole("heading", { name: "Administrator access required" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Review proposal/u }),
  ).toHaveCount(0);

  const inbox = await browser.newPage({
    baseURL,
    viewport: { width: 360, height: 740 },
    reducedMotion: "reduce",
  });
  try {
    await signIn(inbox, admin);
    const approve = inbox.getByRole("button", { name: "Approve", exact: true });
    const outcome = (text: RegExp) =>
      inbox.getByRole("status").filter({ hasText: text });
    const confirm = (name: string) =>
      inbox.getByRole("dialog", { name, exact: true });
    async function open(actionId: string) {
      const button = inbox.getByRole("button", {
        name: `Review proposal ${actionId}`,
        exact: true,
      });
      await expect(button).toBeEnabled();
      await button.press("Enter");
    }
    const heading = inbox.getByRole("heading", {
      name: "Review closure proposal",
    });
    const back = inbox.getByRole("button", { name: "Back to approvals" });

    const proposals = inbox.getByRole("button", { name: /^Review proposal /u });
    await expect(proposals.first()).toBeVisible();
    const fill = 25 - (await proposals.count());
    expect(fill).toBeGreaterThan(0);
    // These synthetic rows become ineligible when the stale obligation changes.
    // The original proposals came from the graph.
    authEnvironment.query(`
      insert into opencharter_private.agent_actions (
        company_id, run_id, request_id, actor_id, membership_id, membership_updated_at,
        obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id,
        proposed_at, expires_at
      )
      select a.company_id, a.run_id, gen_random_uuid(), a.actor_id, a.membership_id,
        a.membership_updated_at, a.obligation_id, a.obligation_revision,
        a.evidence_document_id, a.evidence_document_version_id, a.proposed_at, a.expires_at
      from opencharter_private.agent_actions a
      cross join generate_series(1, ${fill})
      where a.company_id = '${companyId}' and a.id = '${stale.actionId}';
    `);
    const refresh = inbox.getByRole("button", { name: "Refresh approvals" });
    await refresh.press("Enter");
    await expect(proposals).toHaveCount(25);
    await inbox.getByRole("button", { name: "Older proposals" }).press("Enter");
    await expect(
      inbox.getByRole("heading", { name: "No older pending approvals" }),
    ).toBeVisible();
    await expect(proposals).toHaveCount(0);
    await refresh.press("Enter");
    await expect(proposals).toHaveCount(25);

    await open(rejected.actionId);
    await expect(heading).toBeFocused();
    await expect(inbox.getByText(proposer.id, { exact: true })).toBeVisible();
    await expect(
      inbox.getByRole("link", { name: /Fictional rejected closure/u }),
    ).toHaveAttribute("href", rejected.detail);
    await expect(
      inbox.getByRole("link", { name: /Version 1.*opens in a new tab/u }),
    ).toHaveAttribute(
      "href",
      `/compliance/vault/${evidence.documentId}/versions/${evidence.versionId}`,
    );
    await expect(
      outcome(/Pending approval at the time of review/u),
    ).toBeVisible();
    const reject = inbox.getByRole("button", { name: "Reject", exact: true });
    await reject.press("Enter");
    const rejection = confirm("Confirm rejection");
    await expect(
      rejection.getByRole("button", { name: "Cancel" }),
    ).toBeFocused();
    await inbox.keyboard.press("Escape");
    await expect(reject).toBeFocused();
    await reject.press("Enter");
    await inbox.route(
      "**/inbox",
      async (route) => {
        // Let the server commit, then simulate delivery failure in this tab.
        const response = await route.fetch();
        await response.dispose();
        await route.abort();
      },
      { times: 1 },
    );
    await rejection
      .getByRole("button", { name: "Confirm rejection" })
      .press("Enter");
    await expect(outcome(/could not be confirmed/u)).toBeVisible();
    const check = inbox.getByRole("button", { name: "Check recorded outcome" });
    await check.press("Enter");
    await expect(outcome(/Rejection recorded/u)).toBeVisible();
    await expect(
      inbox.getByRole("link", { name: /Fictional rejected closure/u }),
    ).toBeVisible();
    expect(
      authEnvironment.query(`
      select count(*) from opencharter_private.agent_action_decisions d
      join public.obligations o on o.company_id = d.company_id
      where d.company_id = '${companyId}' and d.action_id = '${rejected.actionId}'
        and d.decision = 'reject' and d.decided_by = '${admin.id}'
        and o.id = '${rejected.obligationId}' and o.status = 'open' and o.revision = 1;
      `),
    ).toBe("1");

    await back.press("Enter");
    await open(edited.actionId);
    await expect(heading).toBeFocused();
    await inbox.goto("/compliance");
    await inbox.goBack();
    await expect(inbox).toHaveURL("/inbox");
    await expect(approve).toHaveCount(0);
    await open(edited.actionId);
    await inbox
      .getByRole("button", { name: "Edit", exact: true })
      .press("Enter");
    const edit = confirm("Confirm evidence edit");
    await edit
      .getByRole("button", { name: "Load evidence document choices" })
      .press("Enter");
    await edit
      .getByRole("radio", {
        name: `${evidenceTitle} · Document ${evidence.documentId}`,
        exact: true,
      })
      .press("Space");
    await edit
      .getByRole("button", { name: "Load evidence version choices" })
      .press("Enter");
    const versions = edit.getByLabel("Evidence version", { exact: true });
    await versions.selectOption({ label: "Version 1" });
    const save = edit.getByRole("button", { name: "Save edit" });
    await expect(save).toBeDisabled();
    await versions.selectOption({ label: "Version 2" });
    const versionId = await versions.inputValue();
    expect(versionId).toMatch(/^[a-f0-9-]{36}$/u);
    expect(versionId).not.toBe(evidence.versionId);
    await save.press("Enter");
    await expect(outcome(/Edit recorded/u)).toBeVisible();
    await expect(approve).toHaveCount(0);
    const closure = () =>
      authEnvironment.query(`
      select count(*) from opencharter_private.agent_action_executions
      where company_id = '${companyId}' and obligation_id = '${edited.obligationId}';
      `);
    expect(closure()).toBe("0");

    await inbox
      .getByRole("button", { name: "Review replacement proposal" })
      .press("Enter");
    await expect(heading).toBeFocused();
    await expect(
      inbox.getByText(`Version ID ${versionId}`, { exact: true }),
    ).toBeVisible();
    expect(
      await inbox.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(360);
    await approve.press("Enter");
    expect(closure()).toBe("0");
    await inbox.route(
      "**/inbox",
      async (route) => {
        const response = await route.fetch();
        try {
          // Deliver an expiry snapshot at the browser boundary while keeping
          // the real decision and worker execution available for recovery.
          const body = await response.text();
          const expired = body.replace(
            /"status":"(?:approved|executed)"(,"decisionId":"[a-f0-9-]+","decidedAt":"[^"]+","replacementActionId":null),"executionId":(?:null|"[a-f0-9-]+"),"executedAt":(?:null|"[^"]+")/u,
            '"status":"expired"$1,"executionId":null,"executedAt":null',
          );
          if (expired === body)
            throw new Error("The approval reply did not contain a receipt.");
          const headers = response.headers();
          delete headers["content-encoding"];
          delete headers["content-length"];
          await route.fulfill({ response, headers, body: expired });
        } finally {
          await response.dispose();
        }
      },
      { times: 1 },
    );
    await confirm("Confirm approval")
      .getByRole("button", { name: "Confirm approval" })
      .press("Enter");
    await expect(
      outcome(/The approval window expired\. Execution is unconfirmed/u),
    ).toBeVisible();
    await expect(check).toBeEnabled();
    await expect(approve).toHaveCount(0);
    await expect(inbox.getByText(/^Execution receipt /u)).toHaveCount(0);
    const reviewedVersion = inbox.getByText(`Version ID ${versionId}`, {
      exact: true,
    });
    await expect(reviewedVersion).toBeVisible();

    const execution = () =>
      authEnvironment.query(`
      select e.id from opencharter_private.agent_action_executions e
      join opencharter_private.agent_action_decisions d
        on (d.company_id, d.action_id) = (e.company_id, e.action_id)
      join opencharter_private.agent_action_decisions parent
        on (parent.company_id, parent.replacement_action_id) = (e.company_id, e.action_id)
      join opencharter_private.agent_jobs j
        on (j.company_id, j.decision_id) = (d.company_id, d.id)
      join public.obligations o
        on (o.company_id, o.id) = (e.company_id, e.obligation_id)
      where e.company_id = '${companyId}' and o.id = '${edited.obligationId}'
        and parent.action_id = '${edited.actionId}' and parent.decision = 'edit'
        and d.decision = 'approve' and d.decided_by = '${admin.id}'
        and j.kind = 'action_resume' and j.status = 'succeeded'
        and o.status = 'completed' and o.revision = 2 and o.completed_by = '${admin.id}'
        and o.evidence_document_id = '${evidence.documentId}'
        and o.evidence_document_version_id = '${versionId}';
      `);
    await expect
      .poll(execution, { timeout: 30_000 })
      .toMatch(/^[a-f0-9-]{36}$/u);
    await check.press("Enter");
    await expect(outcome(/Execution confirmed/u)).toBeVisible();
    await expect(heading).toBeVisible();
    await expect(reviewedVersion).toBeVisible();
    await expect(check).toHaveCount(0);
    await expect(
      inbox.getByText(`Execution receipt ${execution()}`),
    ).toBeVisible();
    expect(closure()).toBe("1");

    await back.press("Enter");
    await open(stale.actionId);
    await expect(heading).toBeFocused();
    const staleDetails = [
      inbox.getByText(proposer.id, { exact: true }),
      inbox.getByRole("link", { name: /Fictional stale closure/u }),
      inbox.getByRole("link", { name: /Version 1.*opens in a new tab/u }),
    ];
    for (const detail of staleDetails) await expect(detail).toBeVisible();
    await approve.press("Enter");
    await page.goto(`${stale.detail}?mode=edit`);
    await page
      .getByLabel("Title", { exact: true })
      .fill("Fictional changed obligation");
    await page.getByRole("button", { name: "Save obligation" }).press("Enter");
    await expect(page).toHaveURL(stale.detail);
    await confirm("Confirm approval")
      .getByRole("button", { name: "Confirm approval" })
      .press("Enter");
    await expect(outcome(/could not be confirmed/u)).toBeVisible();
    expect(
      authEnvironment.query(`
      select count(*) from opencharter_private.agent_action_decisions
      where company_id = '${companyId}' and action_id = '${stale.actionId}';
      `),
    ).toBe("0");
    for (const detail of staleDetails) await expect(detail).toHaveCount(0);

    authEnvironment.query(`
      update public.memberships set role = 'finance', workspace_scopes = array['compliance']
      where company_id = '${companyId}' and user_id = '${admin.id}';
    `);

    let release = () => {};
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await inbox.route(
      "**/inbox",
      async (route) => {
        const response = await route.fetch();
        try {
          await hold;
          await route.fulfill({ response });
        } finally {
          await response.dispose();
        }
      },
      { times: 1 },
    );
    try {
      await check.press("Enter");
      await expect(outcome(/Checking the recorded outcome/u)).toBeFocused();
      for (const detail of staleDetails) await expect(detail).toHaveCount(0);
    } finally {
      release();
    }
    await expect(outcome(/could not be confirmed/u)).toBeVisible();
    for (const detail of staleDetails) await expect(detail).toHaveCount(0);

    await inbox.goto(edited.detail);
    await expect(
      inbox.getByRole("link", {
        name: /Fictional filing confirmation.*Version 2/u,
      }),
    ).toHaveAttribute(
      "href",
      `/compliance/vault/${evidence.documentId}/versions/${versionId}`,
    );

    await page.bringToFront();
    const runId = await verifyClosureHistory({
      page,
      query: authEnvironment.query,
      companyId,
      actorId: proposer.id,
      actionId: edited.actionId,
      originalVersionId: evidence.versionId,
      replacementVersionId: versionId,
      executionId: execution(),
      deciderId: admin.id,
    });
    const sameCompanyAdmin = await createUser({
      companyId,
      role: "admin",
      workspaceScopes: [],
    });
    const otherCompany = await createCompany(
      "Fictional Separate History Company",
    );
    const outsider = await createUser({
      companyId: otherCompany,
      role: "admin",
      workspaceScopes: [],
    });
    for (const viewer of [sameCompanyAdmin, outsider]) {
      const history = await browser.newPage({ baseURL });
      try {
        await signIn(history, viewer);
        await expectHistoryHiddenFromViewer(history, runId);
      } finally {
        await history.close();
      }
    }

    await page.bringToFront();
    await verifyHistoryGrantChanges({
      page,
      query: authEnvironment.query,
      companyId,
      actorId: proposer.id,
      runId,
    });
  } finally {
    await inbox.close();
  }
});

registerFindingSweepTests();
