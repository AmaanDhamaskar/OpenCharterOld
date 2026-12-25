import type { Page } from "@playwright/test";
import { expectAssistantReply } from "./assistant-response.fixture";
import { authBrowserSettings } from "./auth-environment";
import { expect, signIn, test } from "./auth.fixture";
import { addObligation } from "./obligation.fixture";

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
    const { companyId, closure: selected } =
      authBrowserSettings().agentFixture;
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
