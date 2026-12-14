import { randomUUID } from "node:crypto";
import { expect, signIn, test } from "./auth.fixture";
import { addObligation, fillObligation } from "./obligation.fixture";

const newObligation = "/compliance/obligations/new";
const unavailable = { name: "Page unavailable", exact: true } as const;

test("a scoped member creates and filters a recurring obligation with a keyboard at compact width", async ({
  page,
  browser,
  baseURL,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const companyId = await createCompany("Fictional Compact Compliance Company");
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record", "compliance"],
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, member);
  await page.goto("/record");
  await page
    .getByRole("link", { name: "Compliance obligations" })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Compliance", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Add obligation" }).press("Enter");
  const titleField = page.getByLabel("Title", { exact: true });
  await expect(titleField).toBeFocused();
  await titleField.press("Tab");
  const schedule = page.getByRole("combobox", {
    name: "Schedule",
    exact: true,
  });
  await expect(schedule).toBeFocused();
  await schedule.press("ArrowDown");
  await expect(schedule).toHaveValue("recurring");
  const recurrence = page.getByRole("combobox", {
    name: "Recurrence",
    exact: true,
  });
  await recurrence.press("ArrowDown");
  await expect(recurrence).toHaveValue("daily");
  await expect(page.getByLabel("Owner").locator("option")).toHaveText([
    "Choose an eligible owner",
    "You",
  ]);

  const title = `Fictional recurring duty ${"X".repeat(175)}`;
  await fillObligation(page, title);
  await page.getByRole("button", { name: "Add obligation" }).press("Enter");
  await expect(
    page.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/compliance\/obligations\/[0-9a-f-]{36}$/u);
  await expect(
    page.getByText("Daily recurrence", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("30 Jan 2040", { exact: true })).toHaveAttribute(
    "datetime",
    "2040-01-30",
  );
  await expect(
    page.getByText("<b>Fictional evidence register</b>", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Manually entered rule" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to obligations" }).press("Enter");

  const filters = page.getByRole("navigation", { name: "Obligation status" });
  await filters.getByRole("link", { name: "Completed" }).press("Enter");
  await expect(
    filters.getByRole("link", { name: "Completed" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("No matching obligations")).toBeVisible();
  await filters.getByRole("link", { name: "Open" }).press("Enter");
  await expect(
    page.getByRole("link", { name: title, exact: true }),
  ).toBeVisible();

  authEnvironment.query(`
    begin;
    set local role authenticated;
    set local request.jwt.claim.sub = '${member.id}';
    select count(public.save_obligation(
      '${companyId}', 'Fictional page entry ' || n, 'deadline',
      ('2040-01-01'::date + n)::text, '${member.id}', 'Fictional Rule',
      'Fixture register', '2039-12-15'
    ))
    from generate_series(1, 20) n;
    commit;
  `);
  await page.reload();
  const results = page.getByRole("list", { name: "Obligations", exact: true });
  await expect(results.getByRole("listitem")).toHaveCount(20);
  await expect(
    results.getByRole("link", { name: title, exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Next page" }).press("Enter");
  await expect(results.getByRole("listitem")).toHaveCount(1);
  await expect(
    results.getByRole("link", { name: title, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("group", { name: "Obligation results" }),
  ).toBeFocused();
  await expect(page).toHaveURL("/compliance?status=open");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await page.getByRole("button", { name: "First page" }).press("Enter");
  await expect(results.getByRole("listitem")).toHaveCount(20);

  const noScript = await browser.newContext({
    baseURL,
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  });
  try {
    const native = await noScript.newPage();
    await native.goto(newObligation);
    await fillObligation(native, "Fictional private form title");
    await native.route("**/compliance/obligations/new", (route) =>
      route.fulfill({ status: 204 }),
    );
    const request = native.waitForRequest(
      (candidate) => new URL(candidate.url()).pathname === newObligation,
    );
    await native.getByRole("button", { name: "Add obligation" }).press("Enter");
    const submitted = await request;
    expect(submitted.method()).toBe("POST");
    expect(new URL(submitted.url()).search).toBe("");
  } finally {
    await noScript.close();
  }
});

test("finance edits only in scope and a displayed stale draft requires a fresh submission", async ({
  page,
  browser,
  baseURL,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const companyId = await createCompany("Fictional Shared Compliance Company");
  const [admin, finance, scoped, outsider] = await Promise.all([
    createUser({ companyId, role: "admin", workspaceScopes: [] }),
    createUser({ companyId, role: "finance", workspaceScopes: ["compliance"] }),
    createUser({ companyId, role: "member", workspaceScopes: ["compliance"] }),
    createUser({ companyId, role: "member", workspaceScopes: ["record"] }),
  ]);
  await page.goto(newObligation);
  await expect(page).toHaveURL("/sign-in");
  await signIn(page, admin);
  const detail = await addObligation(page, "Fictional shared deadline");
  await page.getByRole("link", { name: "Edit obligation" }).press("Enter");
  await page.getByLabel("Owner").selectOption(scoped.id);
  await page.getByRole("button", { name: "Save obligation" }).press("Enter");
  await expect(page.getByText(scoped.email, { exact: true })).toBeVisible();

  const financePage = await browser.newPage({ baseURL });
  const recordOnly = await browser.newPage({ baseURL });
  try {
    await signIn(financePage, finance);
    await financePage.goto("/compliance");
    await expect(
      financePage.getByRole("tab", { name: "Filing tracker" }),
    ).toHaveAttribute("aria-selected", "true");
    await financePage
      .getByRole("link", { name: "Fictional shared deadline" })
      .press("Enter");
    await expect(
      financePage.getByText("Assigned owner", { exact: true }),
    ).toBeVisible();
    await expect(financePage.getByText(scoped.email)).toHaveCount(0);
    await financePage
      .getByRole("link", { name: "Edit obligation" })
      .press("Enter");
    const draft = financePage.getByLabel("Title", { exact: true });
    await expect(draft).toHaveValue("Fictional shared deadline");
    await expect(financePage.getByLabel("Owner").locator("option")).toHaveText([
      "Choose an eligible owner",
      "You",
      "Current owner",
    ]);
    await draft.fill("Fictional stale draft");

    await page.getByRole("link", { name: "Edit obligation" }).press("Enter");
    await page
      .getByLabel("Title", { exact: true })
      .fill("Fictional updated deadline");
    await page.getByRole("button", { name: "Save obligation" }).press("Enter");
    await expect(
      page.getByRole("heading", { name: "Fictional updated deadline" }),
    ).toBeVisible();

    const save = financePage.getByRole("button", { name: "Save obligation" });
    const status = financePage
      .getByRole("form", { name: "Save obligation" })
      .getByRole("status");
    await save.press("Enter");
    await expect(status).toHaveText(
      "This obligation changed. Reload it before submitting again.",
    );
    await expect(save).toBeDisabled();
    await financePage
      .getByRole("link", { name: "Reload obligation" })
      .press("Enter");
    await expect(
      financePage.getByRole("heading", { name: "Fictional updated deadline" }),
    ).toBeVisible();
    await financePage
      .getByRole("link", { name: "Edit obligation" })
      .press("Enter");
    await expect(draft).toHaveValue("Fictional updated deadline");
    await financePage.getByLabel("Owner").selectOption(finance.id);
    await save.press("Enter");
    await expect(financePage.getByText("You", { exact: true })).toBeVisible();

    await financePage
      .getByRole("link", { name: "Edit obligation" })
      .press("Enter");
    await draft.fill("Fictional revoked draft");
    authEnvironment.query(`
      update public.memberships set workspace_scopes = array['equity']::text[]
      where company_id = '${companyId}' and user_id = '${finance.id}';
    `);
    await save.press("Enter");
    await expect(status).toHaveText("Compliance access is unavailable.");
    await expect(save).toBeDisabled();
    await financePage.goto(`${detail}?mode=close`);
    await expect(financePage.getByRole("heading", unavailable)).toBeVisible();

    await signIn(recordOnly, outsider);
    await recordOnly.goto("/record");
    await expect(
      recordOnly.getByRole("link", { name: "Compliance obligations" }),
    ).toHaveCount(0);
    for (const path of [
      "/compliance",
      newObligation,
      detail,
      `${detail}?mode=edit`,
      `${detail}?mode=close`,
    ]) {
      await recordOnly.goto(path);
      await expect(recordOnly.getByRole("heading", unavailable)).toBeVisible();
      await expect(
        recordOnly.getByText("Fictional updated deadline"),
      ).toHaveCount(0);
    }
    await page.goto(`/compliance/obligations/${randomUUID()}`);
    await expect(page.getByRole("heading", unavailable)).toBeVisible();
    await page.goto(detail);
    await expect(
      page.getByRole("heading", { name: "Fictional updated deadline" }),
    ).toBeVisible();
  } finally {
    await financePage.close();
    await recordOnly.close();
  }
});
