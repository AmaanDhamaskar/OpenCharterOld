import { expect, signIn, test } from "./auth.fixture";

const questionPath = "/equity/simulator/question";
const question =
  "What happens if we raise $4m at $20m pre-money, add 1,000,000 pool shares pre-money, and allocate $3m to the lead?";

test("confirms edited terms after the private worker proposes inputs", async ({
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
  const agent = page.getByRole("checkbox", {
    name: /Use the agent to propose inputs/,
  });
  await expect(agent).not.toBeChecked();
  await agent.check();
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
  await expect(page.getByLabel("Valuation basis")).toHaveValue("", {
    timeout: 45_000,
  });
  const review = page.getByRole("form", { name: "Review proposed inputs" });
  await expect(review.getByRole("status")).toContainText("ambiguous");
  await page.getByRole("button", { name: "Cancel proposal" }).click();
  await expect(input).toBeFocused();
  await expect(result).toHaveCount(0);

  await input.fill(question);
  await agent.check();
  await propose.click();
  const valuation = page.getByLabel("Valuation (USD)");
  await expect(valuation).toHaveValue("20000000", { timeout: 45_000 });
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
      select (
        select count(*) from opencharter_private.agent_runs
        where company_id = '${companyId}' and actor_id = '${user.id}'
          and task = 'equity_simulation' and status = 'succeeded'
      ) = 2 and not exists (
        select 1 from public.ocf_objects where company_id = '${companyId}'
      ) and not exists (
        select 1 from public.equity_postings where company_id = '${companyId}'
      ) and not exists (
        select 1 from public.scenarios where company_id = '${companyId}'
      );
    `),
  ).toBe("t");
});

test("adds zero shares when the existing reserve meets the minimum", async ({
  page,
  createCompany,
  createUser,
}) => {
  test.setTimeout(90_000);
  const companyId = await createCompany("Fictional Pool Company");
  const user = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  await signIn(page, user);
  await page.goto(questionPath);
  const input = page.getByRole("textbox", { name: "Financing question" });
  const propose = page.getByRole("button", { name: "Propose inputs" });
  const review = page.getByRole("form", { name: "Review proposed inputs" });
  await input.fill(
    "Raise $4m at $20m pre-money and set the option pool to exactly 5% post-money",
  );
  await propose.click();
  const ask = page.getByRole("form", { name: "Financing question" });
  await expect(ask.getByRole("alert")).toContainText("supported format");
  await expect(review).toHaveCount(0);

  await input.fill(
    "Raise $4m at $20m pre-money and top up the option pool to at least 5% post-money",
  );
  await propose.click();
  await expect(review.getByLabel("Pool adjustment")).toHaveValue("minimum");
  await expect(review.getByLabel("Minimum available pool (%)")).toHaveValue(
    "5",
  );
  await expect(
    review.getByText("The closing percentage can exceed the minimum."),
  ).toBeVisible();
  const run = review.getByRole("button", { name: "Run confirmed simulation" });
  await expect(run).toBeDisabled();
  const confirm = review.getByRole("checkbox", {
    name: /I confirm these inputs/,
  });
  await confirm.check();
  await run.click();

  const result = page.getByRole("region", {
    name: "Hypothetical simulation results",
  });
  const ownership = result.getByRole("table", { name: "Ownership by holder" });
  await expect(
    ownership.getByRole("row", { name: /Available option pool/ }),
  ).toContainText("8.3333%");
  const totals = ownership.getByRole("row", { name: /Fully diluted total/ });
  await expect(totals).toContainText("12000000");
  await expect(totals).toContainText("Pool shares added 0");
});

test("withholds results after an Equity grant changes", async ({
  page,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  test.setTimeout(90_000);
  const companyId = await createCompany("Fictional Confirmation Company");
  const user = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  await signIn(page, user);
  await page.goto(questionPath);
  await page
    .getByRole("checkbox", { name: /Use the agent to propose inputs/ })
    .check();
  await page
    .getByRole("textbox", { name: "Financing question" })
    .fill(question);
  await page.getByRole("button", { name: "Propose inputs" }).click();
  const confirm = page.getByRole("checkbox", {
    name: /I confirm these inputs/,
  });
  await expect(confirm).toBeVisible({ timeout: 45_000 });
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
