import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, signIn, test } from "./auth.fixture";

const path = "/record/appointments";

function asActor(userId: string, sql: string) {
  return `begin;
    set local role authenticated;
    set local "request.jwt.claim.sub" = '${userId}';
    ${sql}
    commit;`;
}

function syntheticEvidence(
  company: string,
  actor: string,
  scope = "record",
  versionCount = 2,
) {
  const document = randomUUID();
  const versions = Array.from({ length: versionCount }, () => randomUUID());
  return {
    document,
    versions,
    sql: `
      insert into public.company_keys (company_id, wrapped_key) values (
        '${company}', jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
          'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
      ) on conflict (company_id) do nothing;
      insert into public.documents (id, company_id, title, folder, workspace_scope, privileged, created_by, created_at)
      values ('${document}', '${company}', 'Fictional ${scope} minutes', 'governance', '${scope}', false, '${actor}', '2026-01-02T12:00:00.000001Z');
      insert into public.document_versions (
        id, company_id, document_id, version_number, media_type, size_bytes,
        content_sha256, encrypted_payload, created_by
      ) values ${versions
        .map(
          (version, index) => `(
        '${version}', '${company}', '${document}', ${index + 1}, 'application/pdf', 0, repeat('0', 64),
        jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22)),
        '${actor}'
      )`,
        )
        .join(",")};`,
  };
}

function saveStatus(page: Page) {
  return page.getByRole("form").getByRole("status").last();
}

async function fillAppointment(page: Page, title: string, start: string) {
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Role type").selectOption("director");
  await page.getByLabel("Start date").fill(start);
}

test("a Record member manages dated appointments and chooses an exact evidence version at compact width", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const company = await createCompany("Fictional Leadership Company");
  const member = await createUser({
    companyId: company,
    role: "member",
    workspaceScopes: ["record"],
  });
  authEnvironment.query(
    asActor(
      member.id,
      `
    do $$ begin
      for index in 1..28 loop
        perform public.save_person('${company}', 'Fictional Director ' || index);
      end loop;
    end $$;
  `,
    ),
  );
  const [personId, personName] = authEnvironment
    .query(
      `
    select id, name from public.people where company_id = '${company}' order by id desc limit 1;
  `,
    )
    .split("|");
  const evidence = syntheticEvidence(company, member.id, "record", 22);
  const duplicate = syntheticEvidence(company, member.id, "record", 22);
  authEnvironment.query(`begin; ${evidence.sql} ${duplicate.sql} commit;`);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, member);
  await page.goto("/record/directory");
  await page.getByRole("link", { name: "Leadership history" }).press("Enter");
  await expect(
    page.getByRole("heading", { name: "No appointments yet" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Add appointment" }).press("Enter");
  const person = page.getByRole("combobox", { name: "Person", exact: true });
  await expect(person).toBeVisible();
  await expect(person.locator(`option[value="${personId}"]`)).toHaveCount(0);
  await page
    .getByRole("button", { name: "Next page of person choices" })
    .press("Enter");
  await expect(person.locator(`option[value="${personId}"]`)).toHaveCount(1);
  await person.press("End");
  await person.press("Tab");
  await expect(person).toHaveValue(personId);
  await expect(
    page.getByRole("button", { name: "First page of person choices" }),
  ).toBeFocused();

  await fillAppointment(page, " ", "2012-02-29");
  const add = page.getByRole("button", { name: "Add appointment" });
  await add.press("Enter");
  await expect(saveStatus(page)).toContainText("enter a valid title");
  const title = `Fictional${"L".repeat(191)}`;
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByText("Evidence (optional)", { exact: true }).press("Enter");
  await page
    .getByRole("button", { name: "Load evidence document choices" })
    .press("Enter");
  const documents = page.getByRole("radiogroup", { name: "Evidence document" });
  await expect(
    documents.getByRole("radio", { name: "No evidence document" }),
  ).toBeFocused();
  const documentLabel = (id: string) =>
    `Fictional record minutes · Governance · Added 2 Jan 2026 · Document ID ${id}`;
  await expect(documents.getByRole("radio")).toHaveCount(3);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);

  for (const source of [duplicate, evidence]) {
    const label = documentLabel(source.document);
    const choice = documents.getByRole("radio", { name: label, exact: true });
    await choice.press("Space");
    await expect(choice).toBeChecked();
    await page
      .getByRole("button", { name: "Load evidence version choices" })
      .press("Enter");
    await page
      .getByRole("button", { name: "Next page of evidence version choices" })
      .press("Enter");
    await page
      .getByLabel("Evidence version")
      .selectOption({ label: "Version 1" });
    await expect(
      page.getByRole("link", {
        name: `${label} · Version 1 (opens in a new tab)`,
        exact: true,
      }),
    ).toHaveAttribute(
      "href",
      `/vault/${source.document}/versions/${source.versions[0]}`,
    );
  }
  const exactPath = `/vault/${evidence.document}/versions/${evidence.versions[0]}`;
  const vault = await page.context().newPage();
  await vault.goto(exactPath);
  await expect(vault.getByText("Version 1", { exact: true })).toBeVisible();
  await vault.close();
  await expect(page).not.toHaveURL(/Fictional/u);
  await add.press("Enter");
  await expect(saveStatus(page)).toHaveText("Appointment added.");
  await page.getByRole("link", { name: "Back to appointments" }).press("Enter");

  const term = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: title }) });
  await expect(term.getByText("Current", { exact: true })).toBeVisible();
  await expect(term.getByText("29 Feb 2012", { exact: true })).toHaveAttribute(
    "datetime",
    "2012-02-29",
  );
  const directory = term.getByRole("link", { name: personName });
  await expect(directory).toHaveAttribute(
    "href",
    `/record/directory?kind=person&edit=${personId}`,
  );
  await directory.press("Enter");
  await expect(page.getByLabel("New name")).toHaveValue(personName);
  await page.getByRole("link", { name: "Leadership history" }).press("Enter");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await term.getByRole("link", { name: `Edit ${title}` }).press("Enter");
  await expect(page.getByLabel("Title", { exact: true })).toBeFocused();
  await page.getByLabel("Title", { exact: true }).fill("Fictional Chair");
  await page.getByRole("button", { name: "Save appointment" }).press("Enter");
  await expect(saveStatus(page)).toHaveText("Appointment saved.");
  await page.getByRole("link", { name: "Back to appointments" }).press("Enter");
  await page
    .getByRole("link", { name: "End term for Fictional Chair" })
    .press("Enter");
  await expect(page.getByLabel("End date", { exact: true })).toBeFocused();
  await page.getByLabel("End date", { exact: true }).fill("2012-02-29");
  await page.getByRole("button", { name: "End appointment" }).press("Enter");
  await expect(saveStatus(page)).toHaveText("Appointment end date saved.");
  await page.getByRole("link", { name: "Back to appointments" }).press("Enter");
  const ended = page
    .getByRole("listitem")
    .filter({ hasText: "Fictional Chair" });
  await expect(ended.getByText("Prior", { exact: true })).toBeVisible();
  await expect(ended.locator('time[datetime="2012-02-29"]')).toHaveCount(2);
  const eventEvidence = authEnvironment
    .query(
      `
    select kind, payload->'source'->>'document_id', payload->'source'->>'document_version_id'
      from public.events where company_id = '${company}' and kind like 'record.role_held.%'
      order by created_at, id;
  `,
    )
    .split("\n");
  expect(eventEvidence).toEqual([
    `record.role_held.created|${evidence.document}|${evidence.versions[0]}`,
    "record.role_held.updated||",
    "record.role_held.updated||",
  ]);
});

test("leadership history pages include prior and scheduled terms, and stale or revoked edits fail", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  const company = await createCompany("Fictional Paged Leadership Company");
  const member = await createUser({
    companyId: company,
    role: "member",
    workspaceScopes: ["record"],
  });
  const id = authEnvironment.query(
    asActor(
      member.id,
      `
    do $$ declare person uuid; begin
      select id into person from public.save_person('${company}', 'Fictional Incumbent');
      for index in 1..26 loop
        perform public.save_role_held('${company}', person, 'officer',
          'Fictional Prior Term ' || index, date '2000-01-01' + index, date '2001-01-01');
      end loop;
    end $$;
    select public.save_role_held('${company}', id, 'director', 'Fictional Future Term', date '2099-01-01')->>'id'
      from public.people where company_id = '${company}';
  `,
    ),
  );
  await signIn(page, member);
  await page.goto(path);
  const terms = page
    .getByRole("list", { name: "Appointments" })
    .getByRole("listitem");
  await expect(terms).toHaveCount(25);
  await expect(terms.first()).toContainText("Scheduled");
  await page.getByRole("link", { name: "Next page" }).click();
  await expect(terms).toHaveCount(2);
  await expect(terms.first()).toContainText("Prior");
  await expect(terms.last()).toContainText("Fictional Prior Term 1");
  await page.getByRole("link", { name: "First page" }).click();
  await page.getByRole("link", { name: "Edit Fictional Future Term" }).click();
  const editPath = `${path}?mode=edit&id=${id}`;
  await expect(page).toHaveURL(editPath);
  const second = await page.context().newPage();
  await second.goto(editPath);
  const secondTitle = second.getByLabel("Title", { exact: true });
  await secondTitle.fill("Fictional Stale Draft");
  await page.getByLabel("Title", { exact: true }).fill("Fictional First Edit");

  let releaseSave = () => {};
  const pause = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route(`**${path}**`, async (route) => {
    if (route.request().method() === "POST") await pause;
    await route.continue();
  });
  const save = page.getByRole("button", { name: "Save appointment" });
  try {
    await save.click();
    await expect(saveStatus(page)).toHaveText("Saving…");
    await expect(save).toBeDisabled();
  } finally {
    releaseSave();
  }
  await expect(saveStatus(page)).toHaveText("Appointment saved.");

  const secondSave = second.getByRole("button", { name: "Save appointment" });
  await secondSave.click();
  await expect(saveStatus(second)).toContainText(
    "changed while you were editing",
  );
  await expect(secondTitle).toHaveValue("Fictional Stale Draft");
  await expect(secondSave).toBeDisabled();
  await second.getByRole("link", { name: "Reload appointment" }).press("Enter");
  await expect(secondTitle).toHaveValue("Fictional First Edit");
  await secondTitle.fill("Fictional Fresh Edit");
  await secondSave.click();
  await expect(saveStatus(second)).toHaveText("Appointment saved.");
  await secondTitle.fill("Fictional Denied Edit");
  authEnvironment.query(`
    update public.memberships set workspace_scopes = array['legal']::text[]
      where company_id = '${company}' and user_id = '${member.id}';
  `);
  await secondSave.click();
  await expect(saveStatus(second)).toHaveText(
    "You no longer have access to save this appointment.",
  );
  expect(
    authEnvironment.query(
      `select title from public.roles_held where company_id = '${company}' and id = '${id}';`,
    ),
  ).toBe("Fictional Fresh Edit");
  await second.reload();
  await expect(
    second.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();
});

test("direct appointment routes and submitted references enforce the Record company boundary", async ({
  page,
  browser,
  baseURL,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  await page.goto(path);
  await expect(page).toHaveURL("/sign-in");
  const [company, other] = [
    await createCompany("Fictional Primary Appointments Company"),
    await createCompany("Fictional Alternate Appointments Company"),
  ].sort();
  const unscoped = await createUser({
    companyId: company,
    role: "member",
    workspaceScopes: ["legal"],
  });
  await signIn(page, unscoped);
  await page.goto(`${path}?mode=add`);
  await expect(
    page.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();

  const admin = await createUser(
    { companyId: company, role: "admin", workspaceScopes: [] },
    { companyId: other, role: "admin", workspaceScopes: [] },
  );
  const localPerson = authEnvironment.query(
    asActor(
      admin.id,
      `select id from public.save_person('${company}', 'Fictional Local Appointee');`,
    ),
  );
  const foreignPerson = authEnvironment.query(
    asActor(
      admin.id,
      `select id from public.save_person('${other}', 'Fictional Foreign Appointee');`,
    ),
  );
  const foreignTerm = authEnvironment.query(
    asActor(
      admin.id,
      `select public.save_role_held('${other}', '${foreignPerson}', 'director', 'Fictional Foreign Term', date '2000-01-01')->>'id';`,
    ),
  );
  const foreignEvidence = syntheticEvidence(other, admin.id);
  const legalEvidence = syntheticEvidence(company, admin.id, "legal");
  authEnvironment.query(
    `begin; ${foreignEvidence.sql} ${legalEvidence.sql} commit;`,
  );
  // Sign in on a clean browser context so the Record admin has a separate session.
  const adminPage = await browser.newPage({ baseURL });
  try {
    await signIn(adminPage, admin);
    await adminPage.goto(`${path}?mode=end&id=${foreignTerm}`);
    await expect(
      adminPage.getByRole("heading", { name: "Appointment unavailable" }),
    ).toBeVisible();
    await expect(adminPage.getByText("Fictional Foreign Term")).toHaveCount(0);
    await adminPage.goto(`${path}?mode=add`);
    await fillAppointment(adminPage, "Fictional Attempt", "2025-01-01");
    const people = adminPage.getByRole("combobox", {
      name: "Person",
      exact: true,
    });
    await people.selectOption(localPerson);
    const personInput = adminPage.locator('input[name="person_id"]');
    await personInput.evaluate((input: HTMLInputElement, value) => {
      input.value = value;
    }, foreignPerson);
    const add = adminPage.getByRole("button", { name: "Add appointment" });
    await add.click();
    await expect(saveStatus(adminPage)).toHaveText(
      "Choose an available person from the directory.",
    );
    for (const version of [
      foreignEvidence.versions[0],
      legalEvidence.versions[0],
    ]) {
      // Exercise each forged value on a fresh form with an authorized person.
      await adminPage.goto(`${path}?mode=add`);
      await fillAppointment(adminPage, "Fictional Attempt", "2025-01-01");
      await people.selectOption(localPerson);
      await expect(personInput).toHaveValue(localPerson);
      await adminPage
        .locator('input[name="evidence"]')
        .evaluate((input: HTMLInputElement, value) => {
          input.value = value;
        }, version);
      await add.click();
      await expect(saveStatus(adminPage)).toHaveText(
        "Choose an available Record document version.",
      );
    }
    expect(
      authEnvironment.query(
        `select count(*) from public.roles_held where company_id = '${company}';`,
      ),
    ).toBe("0");
    expect(
      authEnvironment.query(
        `select count(*) from public.events where company_id = '${company}' and kind like 'record.role_held.%';`,
      ),
    ).toBe("0");
    await adminPage.goto(`${path}?mode=end&id=invalid`);
    await expect(
      adminPage.getByRole("heading", { name: "Page unavailable" }),
    ).toBeVisible();
  } finally {
    await adminPage.close();
  }
});
