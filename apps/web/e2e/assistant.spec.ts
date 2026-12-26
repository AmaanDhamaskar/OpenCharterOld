import type { Locator, Page } from "@playwright/test";
import { expectAssistantReply } from "./assistant-response.fixture";
import { authBrowserSettings } from "./auth-environment";
import { expect, signIn, test } from "./auth.fixture";

const fixture = authBrowserSettings().agentFixture;
const agreement = "Fictional Starlight agreement";
const excluded = "Fictional Starlight counsel note";
const quote = "Starlight renews on the first business day.";

async function choose(panel: Locator, field: string, name: string) {
  await panel.getByRole("combobox", { name: field }).click();
  await panel.page().getByRole("option", { name, exact: true }).click();
}

async function openFromPalette(page: Page) {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("Open assistant");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
}

test("opens exact Vault evidence and clears results as authority changes", async ({
  page,
  authEnvironment,
  createUser,
}) => {
  test.setTimeout(150_000);
  const user = await createUser({
    companyId: fixture.companyId,
    role: "member",
    workspaceScopes: ["record", "legal"],
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, user);

  const agent = page.getByRole("button", { name: "Agent", exact: true });
  const panel = page.getByRole("region", { name: "Agent panel" });
  const close = panel.getByRole("button", { name: "Close assistant" });
  await agent.focus();
  await openFromPalette(page);
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS("transition-duration", "0s");
  await page.keyboard.press("Escape");
  await expect(agent).toBeFocused();
  await agent.press("Enter");

  await choose(panel, "Workspace", "Company record");
  await choose(panel, "Request", "Find document evidence");
  const question = panel.getByRole("textbox", { name: "Question" });
  const send = panel.getByRole("button", { name: "Send request" });
  await question.fill("Starlight");
  const submitted = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/agent",
  );
  await send.click();
  await expectAssistantReply(await submitted, "vault_answer", () =>
    authEnvironment.query(`
      select coalesce(string_agg(r.task || '=' || r.status || ', journal=' || (
        select count(*) from opencharter_private.agent_run_events as e
        where e.company_id = r.company_id and e.run_id = r.id
      )::text, '; ' order by r.task, r.status), 'no registered run')
      from opencharter_private.agent_runs as r
      where r.company_id = '${fixture.companyId}' and r.actor_id = '${user.id}';
    `),
  );
  await expect(panel.getByRole("status")).toHaveText("Document answer ready.", {
    timeout: 35_000,
  });

  const answer = panel.getByRole("article", { name: "Document answer" });
  await expect(answer).toContainText(quote, { timeout: 35_000 });
  await expect(answer).not.toContainText(excluded);
  const citation = answer.getByRole("button", { name: /Starlight agreement/u });
  await citation.press("Enter");
  const source = page.getByRole("dialog", { name: "Assistant source" });
  await expect(source.getByRole("heading", { name: agreement })).toBeVisible();
  await expect(
    source.getByText(fixture.versionId, { exact: true }),
  ).toBeVisible();
  await expect(source.getByText("Document version 1")).toBeVisible();
  await expect(source.getByText("Page 1")).toBeVisible();
  await expect(
    source.getByText(`UTF-16 offsets 0–${quote.length}`),
  ).toBeVisible();
  await expect(source.getByText(quote, { exact: true })).toHaveJSProperty(
    "tagName",
    "MARK",
  );
  await source.getByRole("button", { name: "Back to assistant" }).click();
  await expect(citation).toBeFocused();

  const runId = authEnvironment.query(`
    select id from opencharter_private.agent_runs
    where company_id = '${fixture.companyId}' and actor_id = '${user.id}'
      and task = 'vault_read' and status = 'succeeded';
  `);
  expect(runId).toMatch(/^[a-f0-9-]{36}$/u);
  const history = await page.context().newPage();
  try {
    await history.goto(
      `/agent-history?workspace=record&task=vault_read&runId=${runId}`,
    );
    const verified = history.getByRole("region", { name: "Agent run details" });
    await expect(verified).toContainText(quote, { timeout: 20_000 });
    await expect(verified).toContainText(fixture.versionId);
    await expect(
      verified.getByText("read_vault", { exact: true }),
    ).toBeVisible();

    // The title is part of the exact cited source rechecked by the worker.
    // This Record document is outside the Compliance and Equity sweep targets.
    const rename = (title: typeof agreement | "Fictional Starlight renamed") =>
      authEnvironment.query(`update public.documents set title = '${title}'
        where company_id = '${fixture.companyId}' and id = '${fixture.documentId}';`);
    try {
      rename("Fictional Starlight renamed");
      await history.reload();
      await expect(
        history.getByText("Run history is unavailable.", { exact: true }),
      ).toBeVisible({ timeout: 20_000 });
      await expect(verified).toHaveCount(0);
    } finally {
      rename(agreement);
    }
  } finally {
    await history.close();
    await page.bringToFront();
  }

  await choose(panel, "Workspace", "Company record");
  await choose(panel, "Request", "Draft a record summary");
  await question.fill("Starlight");
  await send.click();
  const draft = panel.getByRole("article", { name: "Record summary" });
  await expect(draft).toContainText(quote, { timeout: 35_000 });
  await expect(draft).toHaveClass(/oc-draft/u);
  await expect(draft).not.toContainText(excluded);

  await choose(panel, "Request", "Find document evidence");
  await question.fill("unrecordedzircon");
  await send.click();
  await expect(
    panel.getByRole("article", { name: "Incomplete answer" }),
  ).toBeVisible({ timeout: 35_000 });

  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/agent", async (route) => {
    try {
      // Dispatch to the production broker and worker while controlling the
      // response at the browser boundary so cancellation cannot race EOF.
      const response = await route.fetch();
      await hold;
      await route.fulfill({ response });
    } catch {
      // Playwright can discard the route when the browser aborts the request.
    }
  });
  try {
    await question.fill("Starlight");
    const requested = page.waitForRequest(
      (request) => new URL(request.url()).pathname === "/api/agent",
    );
    await send.click();
    await requested;
    await panel.getByRole("button", { name: "Cancel request" }).click();
    await expect(panel.getByRole("status")).toHaveText("Request cancelled.");
    await expect(panel.getByRole("article")).toHaveCount(0);
  } finally {
    release();
    await page.unroute("**/api/agent");
  }

  await send.click();
  await expect(answer).toContainText(quote, { timeout: 35_000 });

  // The record grant is revoked while the shared layout stays mounted.
  authEnvironment.query(`
    update public.memberships set workspace_scopes = array['legal']
    where company_id = '${fixture.companyId}' and user_id = '${user.id}';
  `);
  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("link", { name: "Legal", exact: true })
    .click();
  await expect(page).toHaveURL("/legal");
  await expect(panel.getByRole("article")).toHaveCount(0);
  const workspace = panel.getByRole("combobox", { name: "Workspace" });
  await workspace.click();
  await expect(page.getByRole("option")).toHaveText(["Legal"]);
  await page.keyboard.press("Escape");

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
});

test("returns focus to Agent when compact Navigation becomes hidden", async ({
  page,
  createUser,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(
    page,
    await createUser({
      companyId: fixture.companyId,
      role: "member",
      workspaceScopes: ["record"],
    }),
  );
  const navigation = page.getByRole("button", {
    name: "Navigation",
    exact: true,
  });
  await navigation.focus();
  await expect(navigation).toBeFocused();
  await openFromPalette(page);
  await expect(
    page.getByRole("button", { name: "Close assistant" }),
  ).toBeFocused();

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(navigation).toBeHidden();
  await page.keyboard.press("Escape");
  const panel = page.getByRole("region", { name: "Agent panel" });
  await expect(panel).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Agent", exact: true }),
  ).toBeFocused();
});

test("shows unavailable access for a malformed options response", async ({
  page,
  createUser,
}) => {
  await signIn(
    page,
    await createUser({
      companyId: fixture.companyId,
      role: "member",
      workspaceScopes: ["record"],
    }),
  );
  await page.route("**/api/agent/options", (route) =>
    route.fulfill({ status: 200, json: { workspaces: [null] } }),
  );
  await page.getByRole("button", { name: "Agent", exact: true }).click();
  const panel = page.getByRole("region", { name: "Agent panel" });
  await expect(panel.getByRole("status")).toHaveText(
    "Could not check assistant access.",
  );
  await expect(panel.getByRole("combobox")).toHaveCount(0);
});

test("clears a visible answer on history restoration and sign-out", async ({
  page,
  authEnvironment,
  createUser,
}) => {
  test.setTimeout(120_000);
  const user = await createUser({
    companyId: fixture.companyId,
    role: "member",
    workspaceScopes: ["record", "legal"],
  });
  await signIn(page, user);
  await expect(page).toHaveURL("/inbox");
  const workspaceUrl = page.url();
  await page.getByRole("button", { name: "Agent", exact: true }).click();
  const panel = page.getByRole("region", { name: "Agent panel" });
  const answer = page.getByRole("article", { name: "Document answer" });
  const question = panel.getByRole("textbox", { name: "Question" });
  const workspace = panel.getByRole("combobox", { name: "Workspace" });
  const status = panel.getByRole("status");
  async function showVerifiedAnswer(expectedQuote: string) {
    await choose(panel, "Request", "Find document evidence");
    await question.fill("Starlight");
    await panel.getByRole("button", { name: "Send request" }).click();
    await expect(status).toHaveText("Document answer ready.", {
      timeout: 35_000,
    });
    await expect(answer).toBeVisible();
    await expect(answer).toContainText(expectedQuote);
  }

  await choose(panel, "Workspace", "Company record");
  await showVerifiedAnswer(quote);
  // Duplicate the current entry after the live panel confirms hydration.
  await page.evaluate(() =>
    window.history.pushState({ assistantEntry: true }, ""),
  );
  authEnvironment.query(`
    update public.memberships set workspace_scopes = array['legal']
    where company_id = '${fixture.companyId}' and user_id = '${user.id}';
  `);
  await expect(answer).toBeVisible();
  await page.evaluate(() => window.history.back());
  await expect
    .poll(() => page.evaluate(() => window.history.state?.assistantEntry))
    .toBeUndefined();
  await expect(page).toHaveURL(workspaceUrl);
  await expect(panel).toBeVisible();
  await expect(workspace).toBeVisible();
  await expect(answer).toHaveCount(0);
  await expect(question).toHaveCount(0);
  await workspace.click();
  await expect(page.getByRole("option")).toHaveText(["Legal"]);
  await page.getByRole("option", { name: "Legal", exact: true }).click();

  await showVerifiedAnswer("Starlight renews after the legal team approves.");
  let assistantCleared = false;
  await page.exposeFunction("noteAssistantCleared", (cleared: boolean) => {
    assistantCleared = cleared;
  });
  // The submit event reaches window after React handles the form. Read the
  // old document there because locators wait for native navigation to finish.
  await answer.evaluate((element) => {
    const form = document.getElementById("workspace-sign-out");
    const panel = document.getElementById("workspace-agent");
    if (!form || !panel?.contains(element)) {
      throw new Error("The sign-out form or assistant answer is missing");
    }
    const browser = window as typeof window & {
      noteAssistantCleared(cleared: boolean): Promise<void>;
    };
    window.addEventListener(
      "submit",
      (event) => {
        if (event.target !== form) return;
        const cleared = !panel.isConnected && !element.isConnected;
        void browser.noteAssistantCleared(cleared);
      },
      { once: true },
    );
  });

  let finishSignOut = () => {};
  const pendingSignOut = new Promise<void>((resolve) => {
    finishSignOut = resolve;
  });
  const signOutUrl = new URL("/api/auth/sign-out", workspaceUrl).href;
  const refused = await page.request.post(signOutUrl, {
    headers: { Origin: "https://elsewhere.example" },
    maxRedirects: 0,
  });
  expect(refused.status()).toBe(403);
  expect(refused.headers()["set-cookie"]).toBeUndefined();

  await page.route(signOutUrl, async (route) => {
    if (route.request().method() === "POST") await pendingSignOut;
    await route.continue();
  });
  try {
    const signOutSubmitted = page.waitForRequest(
      (request) => request.url() === signOutUrl && request.method() === "POST",
    );
    await page.getByRole("button", { name: "Sign out" }).click({
      noWaitAfter: true,
    });
    await signOutSubmitted;
    await expect.poll(() => assistantCleared).toBe(true);
  } finally {
    finishSignOut();
  }
  await expect(page).toHaveURL("/sign-in");
  await page.goBack();
  await expect(panel).toHaveCount(0);
  await expect(answer).toHaveCount(0);
});

test("denies a counsel operator's unassigned workspace before streaming", async ({
  page,
  createUser,
}) => {
  await signIn(
    page,
    await createUser({
      companyId: fixture.companyId,
      role: "counsel",
      workspaceScopes: ["legal"],
    }),
  );
  await page.getByRole("button", { name: "Agent", exact: true }).click();
  const panel = page.getByRole("region", { name: "Agent panel" });
  await panel.getByRole("combobox", { name: "Workspace" }).click();
  await expect(page.getByRole("option")).toHaveText(["Legal"]);
  await page.keyboard.press("Escape");

  const denial = await page.evaluate(async () => {
    const response = await fetch("/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workspace: "record",
        command: {
          task: "vault_read",
          output: "answer",
          question: "Starlight",
        },
      }),
    });
    return {
      status: response.status,
      code: (await response.json()) as unknown,
      reference: response.headers.has("X-OpenCharter-Result-Reference"),
      cache: response.headers.get("Cache-Control"),
    };
  });
  expect(denial).toEqual({
    status: 403,
    code: { code: "forbidden" },
    reference: false,
    cache: "private, no-store",
  });
});
