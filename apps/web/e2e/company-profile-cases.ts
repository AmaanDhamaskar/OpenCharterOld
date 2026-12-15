import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, signIn, test } from "./auth.fixture";

const editorPath = "/record?mode=edit";
const title = "Fictional corporate instrument";
const documentLabel = (id: string) =>
  `${title} · Formation · Added 2 Jan 2026 · Document ID ${id}`;
const savedVersionLabel = (id: string) =>
  `${title} · Document ID ${id} · Version 1`;

function syntheticInstrument(company: string, actor: string, scope = "record") {
  const id = randomUUID();
  const first = randomUUID();
  return {
    id,
    first,
    href: `/vault/${id}/versions/${first}`,
    sql: `
      insert into public.company_keys (company_id, wrapped_key) values (
        '${company}', jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
          'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
      ) on conflict (company_id) do nothing;
      insert into public.documents
        (id, company_id, title, folder, workspace_scope, privileged, created_by, created_at)
      values ('${id}', '${company}', '${title}', 'formation', '${scope}', false,
        '${actor}', '2026-01-02T12:00:00.000001Z');
      insert into public.document_versions (
        id, company_id, document_id, version_number, media_type, size_bytes,
        content_sha256, encrypted_payload, created_by
      ) select version.id, '${company}', '${id}', version.number, 'application/pdf', 0,
        repeat('0', 64), jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
          'ciphertext', '', 'tag', repeat('A', 22)), '${actor}'
        from (values ('${first}'::uuid, 1), ('${randomUUID()}'::uuid, 2)) as version(id, number);
    `,
  };
}

function saveStatus(page: Page) {
  return page.locator("#profile-save-status");
}

function saveProfile(page: Page) {
  return page.getByRole("button", { name: "Save company profile" });
}

async function chooseVersion(page: Page, field: string, documentId: string) {
  await page
    .getByText(`Choose ${field.toLowerCase()} version`, { exact: true })
    .press("Enter");
  await page
    .getByRole("button", {
      name: `Load ${field.toLowerCase()} document choices`,
    })
    .press("Enter");
  const documents = page.getByRole("radiogroup", { name: `${field} document` });
  await expect(
    documents.getByRole("radio", {
      name: `No ${field.toLowerCase()} document`,
    }),
  ).toBeFocused();
  const choice = documents.getByRole("radio", {
    name: documentLabel(documentId),
    exact: true,
  });
  await choice.press("Space");
  await expect(choice).toBeChecked();
  await page
    .getByRole("button", {
      name: `Load ${field.toLowerCase()} version choices`,
    })
    .press("Enter");
  const versions = page.getByRole("combobox", { name: `${field} version` });
  await expect(versions.locator("option")).toHaveCount(3);
  await versions.press("End");
  await versions.press("Tab");
}

test("the server-rendered profile form keeps submitted facts out of the URL", async ({
  page,
  browser,
  createCompany,
  createUser,
}) => {
  const company = await createCompany("Fictional Native Profile Company");
  const member = await createUser({
    companyId: company,
    role: "member",
    workspaceScopes: ["record"],
  });
  await signIn(page, member);
  const editor = new URL(editorPath, page.url());
  const native = await browser.newContext({
    storageState: await page.context().storageState(),
  });
  try {
    const editorPage = await native.newPage();
    // Let inline scripts reveal streamed HTML while blocking React hydration.
    await editorPage.route("**/_next/static/**/*.js", (route) => route.abort());
    await editorPage.goto(editor.href);
    await expect(
      editorPage.getByRole("form", { name: "Company profile" }),
    ).toHaveAttribute("method", "post");
    await editorPage.getByLabel("Jurisdiction").fill("US-DE");
    await editorPage.getByLabel("Formation date").fill("2024-01-02");
    await editorPage.route(
      (url) => url.pathname === "/record",
      (route) => route.fulfill({ status: 204 }),
    );
    const [submission] = await Promise.all([
      editorPage.waitForRequest(
        (request) =>
          request.isNavigationRequest() &&
          new URL(request.url()).pathname === "/record",
      ),
      saveProfile(editorPage).click(),
    ]);
    expect(submission.method()).toBe("POST");
    expect(submission.url()).toBe(editor.href);
    const data = new URLSearchParams(submission.postData() ?? "");
    expect(data.get("jurisdiction")).toBe("US-DE");
    expect(data.get("formation_date")).toBe("2024-01-02");
  } finally {
    await native.close();
  }
});

test("a Record member sets up and edits a company profile at compact width", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const company = await createCompany("Fictional Compact Profile Company");
  const member = await createUser({
    companyId: company,
    role: "member",
    workspaceScopes: ["record"],
  });
  const [organization, person] = authEnvironment
    .query(
      `
    begin;
    set local role authenticated;
    set local "request.jwt.claim.sub" = '${member.id}';
    select id from public.save_organization('${company}', 'Fictional Agent Company');
    select id from public.save_person('${company}', 'Fictional Resident Agent');
    commit;
  `,
    )
    .split("\n");
  const charter = syntheticInstrument(company, member.id);
  const bylaws = syntheticInstrument(company, member.id);
  authEnvironment.query(`begin; ${charter.sql} ${bylaws.sql} commit;`);

  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, member);
  await page.goto("/record");
  await expect(
    page.getByText("The company profile has not been set up."),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Authorized shares by class" }),
  ).toHaveCount(0);
  await page
    .getByRole("link", { name: "Set up company profile" })
    .press("Enter");
  const jurisdiction = page.getByLabel("Jurisdiction", { exact: true });
  await expect(jurisdiction).toBeFocused();
  await jurisdiction.fill("us-de");
  await jurisdiction.press("Tab");
  const formation = page.getByLabel("Formation date");
  await expect(formation).toBeFocused();
  await formation.fill("2024-02-29");
  await saveProfile(page).press("Enter");
  await expect(saveStatus(page)).toContainText("Enter a jurisdiction code");
  await expect(jurisdiction).toHaveValue("us-de");
  await jurisdiction.fill("US-DE");

  await page
    .getByText("Choose registered agent", { exact: true })
    .press("Enter");
  const kind = page.getByLabel("Registered agent type");
  await kind.press("End");
  await kind.press("Tab");
  await expect(kind).toHaveValue("organization");
  await page
    .getByRole("button", { name: "Load organization choices" })
    .press("Enter");
  const organizations = page.getByLabel("Organization", { exact: true });
  await expect(organizations.locator("option")).toHaveCount(2);
  await organizations.press("End");
  await organizations.press("Tab");
  await expect(organizations).toHaveValue(organization);
  await chooseVersion(page, "Charter", charter.id);
  await chooseVersion(page, "Bylaws", bylaws.id);
  const charterLink = page
    .getByRole("group", { name: "Charter" })
    .getByRole("link");
  await expect(charterLink).toHaveAttribute("href", charter.href);
  await expect(
    page.getByRole("group", { name: "Bylaws" }).getByRole("link"),
  ).toHaveAttribute("href", bylaws.href);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);

  const opened = page.context().waitForEvent("page");
  await charterLink.press("Enter");
  const vault = await opened;
  try {
    await expect(vault).toHaveURL(charter.href);
    await expect(vault.getByText("Version 1", { exact: true })).toBeVisible();
  } finally {
    await vault.close();
  }
  await saveProfile(page).press("Enter");
  await expect(saveStatus(page)).toHaveText("Company profile saved.");
  await page
    .getByRole("link", { name: "Back to company record" })
    .press("Enter");
  await expect(page).toHaveURL("/record");
  await page.reload();
  await expect(page.getByText("29 Feb 2024")).toHaveAttribute(
    "datetime",
    "2024-02-29",
  );
  const agent = page.getByRole("link", { name: "Fictional Agent Company" });
  const agentDirectoryPath = `/record/directory?kind=organization&edit=${organization}`;
  await expect(agent).toHaveAttribute("href", agentDirectoryPath);
  for (const instrument of [charter, bylaws]) {
    await expect(
      page.getByRole("link", {
        name: savedVersionLabel(instrument.id),
        exact: true,
      }),
    ).toHaveAttribute("href", instrument.href);
  }
  await agent.press("Enter");
  await expect(page).toHaveURL(agentDirectoryPath);
  await expect(page.getByLabel("New name")).toHaveValue(
    "Fictional Agent Company",
  );
  await page
    .locator("main")
    .getByRole("link", { name: "Company record", exact: true })
    .press("Enter");
  await expect(page).toHaveURL("/record");
  await expect(
    page.getByRole("heading", { name: "Company profile", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Leadership history" }).press("Enter");
  await expect(page).toHaveURL("/record/appointments");
  await expect(
    page.getByRole("heading", { name: "No appointments yet", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Leadership history" }),
  ).toBeVisible();

  await page.goto(editorPath);
  await expect(jurisdiction).toBeFocused();
  await expect(jurisdiction).toHaveValue("US-DE");
  for (const [field, instrument] of [
    ["Charter", charter],
    ["Bylaws", bylaws],
  ] as const) {
    await expect(
      page.getByRole("group", { name: field }).getByRole("link", {
        name: `${savedVersionLabel(instrument.id)} (opens in a new tab)`,
        exact: true,
      }),
    ).toHaveAttribute("href", instrument.href);
  }
  await page.getByText("Evidence (optional)", { exact: true }).press("Enter");
  await page
    .getByRole("button", { name: "Load evidence document choices" })
    .press("Enter");
  await page
    .getByRole("radio", { name: documentLabel(bylaws.id), exact: true })
    .press("Space");
  await page
    .getByRole("button", { name: "Load evidence version choices" })
    .press("Enter");
  const evidence = page.getByRole("combobox", { name: "Evidence version" });
  await expect(evidence.locator("option")).toHaveCount(3);
  await evidence.press("End");
  await evidence.press("Tab");
  await saveProfile(page).press("Enter");
  await expect(saveStatus(page)).toHaveText(
    "Change a profile fact and save to attach the evidence.",
  );
  await expect(evidence).toHaveValue(bylaws.first);
  expect(
    authEnvironment.query(`
    select count(*) from public.events where company_id = '${company}'
      and kind = 'record.company_profile.updated';
  `),
  ).toBe("0");

  await page
    .getByText("Choose registered agent", { exact: true })
    .press("Enter");
  await kind.press("ArrowDown");
  await kind.press("Tab");
  await expect(kind).toHaveValue("person");
  await page
    .getByRole("button", { name: "Load person choices" })
    .press("Enter");
  const people = page.getByLabel("Person", { exact: true });
  await expect(people.locator("option")).toHaveCount(2);
  await people.press("End");
  await people.press("Tab");
  await expect(people).toHaveValue(person);
  await page.getByRole("button", { name: "Clear bylaws" }).press("Enter");
  await expect(
    page.getByText("Choose bylaws version", { exact: true }),
  ).toBeFocused();
  await saveProfile(page).press("Enter");
  await expect(saveStatus(page)).toHaveText("Company profile saved.");
  await jurisdiction.fill("US-CA");
  await saveProfile(page).press("Enter");
  await expect(saveStatus(page)).toHaveText("Company profile saved.");
  await page
    .getByRole("link", { name: "Back to company record" })
    .press("Enter");
  await expect(
    page.getByRole("link", { name: "Fictional Resident Agent" }),
  ).toHaveAttribute("href", `/record/directory?kind=person&edit=${person}`);
  await expect(page.getByText("No version selected")).toHaveCount(1);
  await expect(page.getByText("US-CA", { exact: true })).toBeVisible();

  expect(
    authEnvironment.query(`
    select created_by, payload->'before'->'registered_agent'->>'id',
      payload->'after'->'registered_agent'->>'id',
      payload->'after'->>'charter_document_version_id',
      payload->'after'->>'bylaws_document_version_id',
      payload->'source'->>'document_version_id'
    from public.events where company_id = '${company}' and kind = 'record.company_profile.updated'
      and payload->'source'->>'document_version_id' is not null;
  `),
  ).toBe(
    `${member.id}|${organization}|${person}|${charter.first}||${bylaws.first}`,
  );
});

test("profile saves preserve displayed revisions and recheck Record access", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const company = await createCompany("Fictional Concurrent Profile Company");
  const member = await createUser({
    companyId: company,
    role: "member",
    workspaceScopes: ["record"],
  });
  await signIn(page, member);
  await page.goto(editorPath);
  await page.getByLabel("Jurisdiction").fill("US-DE");
  await page.getByLabel("Formation date").fill("2024-01-02");
  await saveProfile(page).click();
  await expect(saveStatus(page)).toHaveText("Company profile saved.");

  const second = await page.context().newPage();
  await second.goto(editorPath);
  await second.getByLabel("Jurisdiction").fill("US-NY");
  await page.getByLabel("Jurisdiction").fill("US-CA");
  await saveProfile(page).click();
  await expect
    .poll(() =>
      authEnvironment.query(
        `select jurisdiction from public.company_profiles where company_id = '${company}';`,
      ),
    )
    .toBe("US-CA");
  await expect(saveStatus(page)).toHaveText("Company profile saved.");
  await saveProfile(second).click();
  await expect(saveStatus(second)).toContainText(
    "changed while you were editing",
  );
  await expect(second.getByLabel("Jurisdiction")).toHaveValue("US-NY");
  await expect(saveProfile(second)).toBeDisabled();
  await second
    .getByRole("link", { name: "Reload company profile" })
    .press("Enter");
  await expect(second.getByLabel("Jurisdiction")).toHaveValue("US-CA");
  await expect(second.getByLabel("Jurisdiction")).toBeFocused();
  await second.getByLabel("Jurisdiction").fill("US-NY");
  authEnvironment.query(`
    update public.memberships set workspace_scopes = array['legal']::text[]
    where company_id = '${company}' and user_id = '${member.id}';
  `);
  await saveProfile(second).click();
  await expect(saveStatus(second)).toHaveText(
    "You no longer have access to save the company profile.",
  );
  expect(
    authEnvironment.query(
      `select jurisdiction from public.company_profiles where company_id = '${company}';`,
    ),
  ).toBe("US-CA");
  await second.reload();
  await expect(
    second.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();
  await second.close();
});

test("profile routes and submitted references stay within the verified Record company", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  await page.goto("/record");
  await expect(page).toHaveURL("/sign-in");
  const [company, other] = [
    await createCompany("Fictional Default Profile Company"),
    await createCompany("Fictional Other Profile Company"),
  ].sort();
  const member = await createUser(
    { companyId: company, role: "admin", workspaceScopes: [] },
    { companyId: other, role: "admin", workspaceScopes: [] },
  );
  const foreignPerson = authEnvironment.query(`
    begin;
    set local role authenticated;
    set local "request.jwt.claim.sub" = '${member.id}';
    select id from public.save_person('${other}', 'Fictional Foreign Registered Agent');
    commit;
  `);
  const foreign = syntheticInstrument(other, member.id);
  const legal = syntheticInstrument(company, member.id, "legal");
  authEnvironment.query(`
    begin; ${foreign.sql} ${legal.sql}
    set local role authenticated;
    set local "request.jwt.claim.sub" = '${member.id}';
    do $$ begin
      perform public.save_company_profile('${other}', 'CA-ON', date '2012-01-01');
    end $$;
    commit;
  `);
  await signIn(page, member);
  await page.goto(editorPath);
  await expect(page.getByLabel("Jurisdiction")).toHaveValue("");
  await page.getByLabel("Jurisdiction").fill("US-DE");
  await page.getByLabel("Formation date").fill("2024-01-02");
  await page.getByText("Choose registered agent", { exact: true }).click();
  await page.getByLabel("Registered agent type").selectOption("person");
  await page.getByRole("button", { name: "Load person choices" }).click();
  await expect(
    page.getByText("No choices on this page.", { exact: true }),
  ).toBeVisible();
  await page.getByText("Choose charter version", { exact: true }).click();
  await page
    .getByRole("button", { name: "Load charter document choices" })
    .click();
  await expect(
    page
      .getByRole("radiogroup", { name: "Charter document" })
      .getByRole("radio"),
  ).toHaveCount(1);

  const agent = page.locator('input[name="registered_agent"]');
  await agent.evaluate((input: HTMLInputElement, value) => {
    input.value = value;
  }, `person~${foreignPerson}`);
  await saveProfile(page).click();
  await expect(saveStatus(page)).toHaveText(
    "Choose an available registered agent from the directory.",
  );
  await agent.evaluate((input: HTMLInputElement) => {
    input.value = "keep";
  });
  for (const unavailable of [foreign, legal]) {
    await page
      .locator('input[name="charter_document_version_id"]')
      .evaluate((input: HTMLInputElement, value) => {
        input.value = value;
      }, unavailable.first);
    const response = page.waitForResponse(
      (candidate) =>
        new URL(candidate.url()).pathname === "/record" &&
        candidate.request().method() === "POST",
    );
    await saveProfile(page).click();
    await response;
    await expect(saveStatus(page)).toHaveText(
      "Choose an available Record document version.",
    );
  }
  expect(
    authEnvironment.query(
      `select count(*) from public.company_profiles where company_id = '${company}';`,
    ),
  ).toBe("0");
  expect(
    authEnvironment.query(
      `select jurisdiction from public.company_profiles where company_id = '${other}';`,
    ),
  ).toBe("CA-ON");
  await page.goto(`${editorPath}&companyId=${other}`);
  await expect(
    page.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();
});
