import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { pdf } from "../../worker/src/documents/conversion-fixtures.ts";
import { expectAssistantReply } from "./assistant-response.fixture";
import { expect, signIn, test } from "./auth.fixture";
import { addObligation } from "./obligation.fixture";
import { openFixtureWorker } from "./vault-worker.fixture";

type Evidence = { documentId: string; versionId: string };
const evidenceTitle = "Fictional filing confirmation";
const privilegedTitle = "Fictional privileged filing note";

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
  await expect(
    versions.getByRole("option", { name: "Version 2" }),
  ).toHaveCount(1);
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
  createCompany,
  createUser,
  authEnvironment,
}) => {
  test.setTimeout(150_000);
  const companyId = await createCompany("Fictional Closure Company");
  const admin = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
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
  const request = await openFixtureWorker(admin);

  async function upload(
    text: string,
    workspaceScope: "compliance" | "legal",
    previous?: Evidence,
  ): Promise<Evidence> {
    const bytes = pdf([text]);
    const target = {
      documentId: previous?.documentId ?? randomUUID(),
      versionId: randomUUID(),
    };
    try {
      const response = await request(companyId, "upload", {
        ...target,
        contentBase64: bytes.toString("base64"),
        ...(previous
          ? { mode: "append", expectedVersionId: previous.versionId }
          : {
              mode: "create",
              title:
                workspaceScope === "compliance"
                  ? evidenceTitle
                  : privilegedTitle,
              folder: "compliance",
              workspaceScope,
              privileged: workspaceScope === "legal",
            }),
      });
      await response.body?.cancel();
      expect(response.status).toBe(200);
      return target;
    } finally {
      bytes.fill(0);
    }
  }

  const selected = await upload("Fictional receipt", "compliance");
  const sameTitle = await upload("Fictional duplicate title", "compliance");
  await upload("Fictional later revision", "compliance", selected);
  await upload("Fictional privileged evidence", "legal");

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
  await expect(firstReview).toContainText("record the selected document version");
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
      name: `${evidenceTitle} · Document ${sameTitle.documentId}`,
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
    await editor.getByRole("button", { name: "Save obligation" }).press("Enter");
    await expect(editor).toHaveURL(detail);
  } finally {
    await editor.close();
  }

  // The original, authenticated browser selection is stale at the broker.
  const stale = await page.request.post("/api/agent", {
    headers: { Origin: baseURL ?? "" },
    data: command(1),
  });
  expect(stale.status()).toBe(403);
  expect(actionCount()).toBe("0");

  await page.reload();
  const changedReview = await selectEvidence(page, selected);
  await expect(changedReview).toContainText("Obligation revision 2");
  authEnvironment.query(`
    update public.memberships set workspace_scopes = array['compliance', 'equity']
    where company_id = '${companyId}' and user_id = '${finance.id}';
  `);
  await changedReview
    .getByRole("button", { name: "Submit proposal" })
    .press("Enter");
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
  const submitted = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/agent",
  );
  await finalReview
    .getByRole("button", { name: "Submit proposal" })
    .press("Enter");
  const response = await submitted;
  expect(response.request().postDataJSON()).toEqual(command(2));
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
  await expect(page.getByRole("link", { name: "Propose closure" })).toBeVisible();
});
