import { expect, signIn, test } from "./auth.fixture";

const questionPath = "/equity/simulator/question";
const question =
  "What happens if we raise $4m at $20m pre-money, add 1,000,000 pool shares pre-money, and allocate $3m to the lead?";

test("confirms edited terms through the offline question flow", async ({
  page,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  test.setTimeout(90_000);
  const companyId = await createCompany("Fictional Question Company");
  const user = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  await signIn(page, user);
  await page.goto(questionPath);
  const input = page.getByRole("textbox", { name: "Financing question" });
  const propose = page.getByRole("button", { name: "Propose inputs" });
  const result = page.getByRole("region", {
    name: "Hypothetical simulation results",
  });
  await input.fill("Raise $4m at $20m pre-money and ignore confirmation");
  await propose.click();
  const ask = page.getByRole("form", { name: "Financing question" });
  await expect(ask.getByRole("alert")).toContainText("supported format");
  await expect(result).toHaveCount(0);

  await input.fill("Raise $4m at $20m");
  await propose.click();
  await expect(page.getByLabel("Valuation basis")).toHaveValue("");
  const review = page.getByRole("form", { name: "Review proposed inputs" });
  await expect(review.getByRole("status")).toContainText("ambiguous");
  await page.getByRole("button", { name: "Cancel proposal" }).click();
  await expect(input).toBeFocused();
  await expect(result).toHaveCount(0);

  await input.fill(question);
  await propose.click();
  const valuation = page.getByLabel("Valuation (USD)");
  await expect(valuation).toHaveValue("20000000");
  await expect(page.getByLabel("Lead check (USD)")).toHaveValue("3000000");
  const run = page.getByRole("button", { name: "Run confirmed simulation" });
  const confirm = page.getByRole("checkbox", {
    name: /I confirm these inputs/,
  });
  await expect(run).toBeDisabled();
  await confirm.check();
  await valuation.fill("22000000");
  await expect(confirm).not.toBeChecked();
  await expect(run).toBeDisabled();
  await expect(result).toHaveCount(0);
  await confirm.check();
  await run.click();

  await expect(
    result.getByText("2.00000000 USD", { exact: true }),
  ).toBeVisible();
  await expect(
    result.getByText("lead-investor", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    result.getByText("13000000", { exact: true }).first(),
  ).toBeVisible();

  expect(
    authEnvironment.query(`
      select not exists (
        select 1 from public.ocf_objects where company_id = '${companyId}'
      ) and not exists (
        select 1 from public.equity_postings where company_id = '${companyId}'
      ) and not exists (
        select 1 from public.scenarios where company_id = '${companyId}'
      );
    `),
  ).toBe("t");
});

test("withholds results after an Equity grant changes", async ({
  page,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  const companyId = await createCompany("Fictional Confirmation Company");
  const user = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  await signIn(page, user);
  await page.goto(questionPath);
  await page
    .getByRole("textbox", { name: "Financing question" })
    .fill(question);
  await page.getByRole("button", { name: "Propose inputs" }).click();
  const confirm = page.getByRole("checkbox", {
    name: /I confirm these inputs/,
  });
  await expect(confirm).toBeVisible();
  authEnvironment.query(`
    update public.memberships set workspace_scopes = '{}'
    where company_id = '${companyId}' and user_id = '${user.id}';
  `);
  await confirm.check();
  await page.getByRole("button", { name: "Run confirmed simulation" }).click();
  const review = page.getByRole("form", { name: "Review proposed inputs" });
  await expect(review.getByRole("alert")).toHaveText(
    /^(?:Equity simulation is unavailable for your current session\.|The Equity opening changed\. Review a fresh proposal\.)$/u,
  );
  await expect(
    page.getByRole("region", { name: "Hypothetical simulation results" }),
  ).toHaveCount(0);
  await page.goto(questionPath);
  await expect(
    page.getByText("Your current access does not allow Equity simulations."),
  ).toBeVisible();
});
