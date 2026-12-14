import { expect, signIn, test } from "./auth.fixture";
import "./appointment-cases";
import "./company-profile-cases";

const directoryPath = "/record/directory";

test("a Record member manages people and organizations with a keyboard at a compact width", async ({
  page,
  createCompany,
  createUser,
}) => {
  test.setTimeout(90_000);
  const companyId = await createCompany("Fictional Compact Directory Company");
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(
    page,
    await createUser({
      companyId,
      role: "member",
      workspaceScopes: ["record"],
    }),
  );
  await page.goto("/record");
  await page.getByRole("button", { name: "Agent", exact: true }).click();
  await expect(page.getByRole("link", { name: "Open vault" })).toHaveAttribute(
    "href",
    "/vault",
  );
  await page.getByRole("link", { name: "Open directory" }).press("Enter");
  await expect(page.getByText("No people yet.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Agent activity" }),
  ).toBeVisible();

  const name = page.getByRole("textbox", { name: "Name", exact: true });
  const add = page.getByRole("button", { name: "Add person" });
  const status = page.locator("#directory-save-status");
  await name.fill("   ");
  await name.press("Tab");
  await expect(add).toBeFocused();
  await add.press("Enter");
  await expect(status).toHaveText(
    "Enter a valid name of up to 200 characters.",
  );

  let releaseSave = () => {};
  const waitForRelease = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route(`**${directoryPath}**`, async (route) => {
    if (route.request().method() === "POST") await waitForRelease;
    await route.continue();
  });

  await name.fill("  Fictional   Resident  ");
  try {
    await add.press("Enter");
    await expect(status).toHaveText("Saving…");
    await expect(add).toBeDisabled();
  } finally {
    releaseSave();
  }
  await expect(status).toHaveText("Person added.");
  await expect(name).toHaveValue("");
  await name.fill("Fictional Resident");
  await add.press("Enter");
  await expect(status).toContainText("An entry with this name already exists.");
  await expect(name).toHaveValue("Fictional Resident");

  const rename = page.getByRole("link", { name: "Rename Fictional Resident" });
  const personLink = await rename.getAttribute("href");
  await rename.press("Enter");
  await expect(page).toHaveURL(/edit=[0-9a-f-]{36}$/u);
  const newName = page.getByRole("textbox", { name: "New name" });
  await expect(newName).toHaveValue("Fictional Resident");
  await expect(newName).toBeFocused();
  await newName.fill("Fictional Updated Resident");
  await page.getByRole("button", { name: "Rename person" }).press("Enter");
  await expect(status).toHaveText("Person saved.");
  await expect(
    page.getByRole("link", { name: "Rename Fictional Updated Resident" }),
  ).toHaveAttribute("href", personLink!);
  await expect(page).not.toHaveURL(/Fictional/u);

  await page.getByRole("link", { name: "Organizations" }).press("Enter");
  await expect(page.getByText("No organizations yet.")).toBeVisible();
  const longName = `Fictional${"X".repeat(191)}`;
  await name.fill(longName);
  await page.getByRole("button", { name: "Add organization" }).press("Enter");
  await expect(status).toHaveText("Organization added.");
  const organization = page.getByRole("link", { name: `Rename ${longName}` });
  const organizationLink = await organization.getAttribute("href");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await organization.press("Enter");
  await expect(newName).toHaveValue(longName);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(360);
  await newName.fill("Fictional Updated Organization");
  await page
    .getByRole("button", { name: "Rename organization" })
    .press("Enter");
  await expect(status).toHaveText("Organization saved.");
  await expect(
    page.getByRole("link", { name: "Rename Fictional Updated Organization" }),
  ).toHaveAttribute("href", organizationLink!);
});

test("a draft stays stale after revisiting the same Rename link and a revoked member cannot save", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  test.setTimeout(90_000);
  const companyId = await createCompany(
    "Fictional Concurrent Directory Company",
  );
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  await signIn(page, member);
  await page.goto(directoryPath);
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Fictional Original");
  await page.getByRole("button", { name: "Add person" }).click();
  await page.getByRole("link", { name: "Rename Fictional Original" }).click();
  await expect(page.getByRole("textbox", { name: "New name" })).toHaveValue(
    "Fictional Original",
  );

  const second = await page.context().newPage();
  const editUrl = page.url();
  await second.goto(editUrl);
  const secondName = second.getByRole("textbox", { name: "New name" });
  await expect(secondName).toHaveValue("Fictional Original");
  await secondName.fill("Fictional Later Rename");

  await page
    .getByRole("textbox", { name: "New name" })
    .fill("Fictional First Rename");
  await page.getByRole("button", { name: "Rename person" }).click();
  await expect(page.locator("#directory-save-status")).toHaveText(
    "Person saved.",
  );

  await second.getByRole("link", { name: "Rename Fictional Original" }).click();
  await expect(second).toHaveURL(editUrl);
  await expect(
    second.getByRole("link", { name: "Rename Fictional First Rename" }),
  ).toBeVisible();
  await expect(secondName).toHaveValue("Fictional Later Rename");
  const secondSave = second.getByRole("button", { name: "Rename person" });
  await secondSave.click();
  await expect(second.locator("#directory-save-status")).toContainText(
    "This name changed while you were editing.",
  );
  await expect(secondSave).toBeDisabled();
  await second
    .getByRole("link", { name: "Reload current name" })
    .press("Enter");
  await expect(secondName).toHaveValue("Fictional First Rename");
  await expect(secondName).toBeFocused();
  await expect(secondSave).toBeEnabled();
  await secondName.fill("Fictional Later Rename");
  await secondSave.click();
  await expect(second.locator("#directory-save-status")).toHaveText(
    "Person saved.",
  );
  await secondName.fill("Fictional Subsequent Rename");
  await secondSave.click();
  await expect(
    second.getByRole("link", { name: "Rename Fictional Subsequent Rename" }),
  ).toBeVisible();

  authEnvironment.query(
    `update public.memberships set workspace_scopes = array['legal']::text[] where company_id = '${companyId}' and user_id = '${member.id}';`,
  );
  await secondName.fill("Fictional Denied Rename");
  await secondSave.click();
  await expect(second.locator("#directory-save-status")).toContainText(
    "Could not save this entry.",
  );
  const name = authEnvironment.query(
    `select name from public.people where company_id = '${companyId}';`,
  );
  expect(name).toBe("Fictional Subsequent Rename");
  await second.reload();
  await expect(
    second.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();
});

test("signed-out and unscoped users cannot open the directory directly", async ({
  page,
  createCompany,
  createUser,
}) => {
  await page.goto(directoryPath);
  await expect(page).toHaveURL("/sign-in");
  const companyId = await createCompany("Fictional Unscoped Directory Company");
  await signIn(
    page,
    await createUser({ companyId, role: "member", workspaceScopes: ["legal"] }),
  );
  await page.goto(directoryPath);
  await expect(
    page.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Add person" })).toHaveCount(0);
});

test("a paginated directory stays in the selected company even for a multi-company admin", async ({
  page,
  createCompany,
  createUser,
  authEnvironment,
}) => {
  test.setTimeout(90_000);
  const [companyId, otherCompany] = [
    await createCompany("Fictional Paged Directory Company"),
    await createCompany("Fictional Other Directory Company"),
  ].sort();
  const admin = await createUser(
    { companyId, role: "admin", workspaceScopes: [] },
    { companyId: otherCompany, role: "admin", workspaceScopes: [] },
  );
  const foreignId = authEnvironment.query(`
    begin;
    set local role authenticated;
    set local "request.jwt.claim.sub" = '${admin.id}';
    select id from public.save_person('${otherCompany}', 'Fictional Foreign Entry');
    do $$ begin
      for index in 1..27 loop
        perform public.save_person('${companyId}', 'Fictional Paged Person ' || index::text);
      end loop;
    end $$;
    commit;
  `);
  await signIn(page, admin);
  await page.goto(directoryPath);
  const entries = page
    .getByRole("region", { name: "People" })
    .getByRole("listitem");
  await expect(entries).toHaveCount(25);
  const firstPage = await entries.allTextContents();
  await page.getByRole("link", { name: "Next page" }).click();
  await expect(entries).toHaveCount(2);
  const secondPage = await entries.allTextContents();
  expect([...firstPage, ...secondPage].sort()).toEqual(
    Array.from(
      { length: 27 },
      (_, index) => `Fictional Paged Person ${index + 1}Rename`,
    ).sort(),
  );
  await expect(page.getByRole("link", { name: "Next page" })).toHaveCount(0);
  await page.getByRole("link", { name: "First page" }).click();
  await expect(entries).toHaveCount(25);

  await page.goto(`${directoryPath}?edit=${foreignId}`);
  await expect(
    page.getByRole("heading", { name: "Entry unavailable" }),
  ).toBeVisible();
  await expect(page.getByText("Fictional Foreign Entry")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Rename person" })).toHaveCount(
    0,
  );

  await page.getByRole("link", { name: "Back to list" }).click();
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Fictional Draft for First Company");
  authEnvironment.query(
    `delete from public.memberships where company_id = '${companyId}' and user_id = '${admin.id}';`,
  );
  await page.getByRole("link", { name: "People", exact: true }).click();
  await expect(page.getByText("Fictional Foreign Entry")).toBeVisible();
  await expect(name).toHaveValue("");
});
