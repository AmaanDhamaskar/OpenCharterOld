import type { MembershipRole, WorkspaceScope } from "@opencharter/core";
import { expect, signIn, test } from "./auth.fixture";

const companyName = "OpenCharter Workspace Test Company";

const protectedPages = {
  "/inbox": "Inbox",
  "/vault": "Vault",
  "/settings": "Settings",
  "/record": "Company record",
  "/equity": "Equity",
  "/legal": "Legal",
  "/compliance": "Compliance",
  "/governance": "Governance",
  "/fundraising": "Fundraising",
  "/legal/privileged": "Privileged legal",
} as const;
type ProtectedPath = keyof typeof protectedPages;
const allPaths = Object.keys(protectedPages) as ProtectedPath[];

const roleCoverage: Record<
  MembershipRole,
  {
    scopes: WorkspaceScope[];
    allowed: ProtectedPath[];
    pairedView?: { path: ProtectedPath; tools: string[] };
  }
> = {
  admin: { scopes: [], allowed: allPaths },
  member: {
    scopes: ["legal", "record"],
    allowed: ["/inbox", "/record", "/vault", "/legal"],
  },
  counsel: {
    scopes: ["legal", "equity", "governance"],
    allowed: [
      "/inbox",
      "/legal",
      "/legal/privileged",
      "/equity",
      "/governance",
    ],
    pairedView: {
      path: "/legal",
      tools: [
        "Review queue",
        "Redlines",
        "Templates",
        "Privileged notes",
        "Sign-off",
      ],
    },
  },
  finance: {
    scopes: ["compliance", "equity"],
    allowed: ["/inbox", "/compliance", "/equity"],
    pairedView: {
      path: "/compliance",
      tools: ["Filing tracker", "Document requests", "Sign-off"],
    },
  },
  advisor: {
    scopes: ["fundraising"],
    allowed: ["/inbox", "/fundraising"],
    pairedView: {
      path: "/fundraising",
      tools: ["Investor CRM", "Materials", "Data room preparation"],
    },
  },
};

for (const role of Object.keys(roleCoverage) as MembershipRole[]) {
  test(`${role} can open only the routes shown in its workspace navigation`, async ({
    page,
    createCompany,
    createUser,
  }) => {
    test.setTimeout(90_000);
    const { scopes, allowed, pairedView } = roleCoverage[role];
    const companyId = await createCompany(companyName);
    const user = await createUser({ companyId, role, workspaceScopes: scopes });
    await signIn(page, user);
    await expect(page).toHaveURL("/inbox", { timeout: 20_000 });

    const navigation = page.getByRole("navigation", {
      name: "Workspace navigation",
    });
    await expect(navigation.getByRole("link")).toHaveCount(allowed.length + 2);
    await expect(
      navigation.getByRole("link", { name: "My holdings" }),
    ).toHaveAttribute("href", "/holdings");

    const historyLink = navigation.getByRole("link", {
      name: "Agent run history",
    });
    await expect(historyLink).toHaveAttribute("href", "/agent-history");
    await historyLink.click();
    await expect(page).toHaveURL("/agent-history");
    await expect(
      page.getByRole("heading", { name: "Agent run history", exact: true }),
    ).toBeVisible();
    await expect(historyLink).toHaveAttribute("aria-current", "page");

    for (const path of allPaths) {
      const label = protectedPages[path];
      const link = navigation.getByRole("link", { name: label, exact: true });
      if (allowed.includes(path)) {
        await expect(link).toHaveAttribute("href", path);
        const response = await page.goto(path);
        expect(response?.status()).toBe(200);
        await expect(
          page.getByRole("heading", { name: label, exact: true }),
        ).toBeVisible();
        await expect(link).toHaveAttribute("aria-current", "page");
        if (!(
          path === "/vault" ||
          path === "/inbox" ||
          path === "/settings" ||
          path === "/legal/privileged"
        )) {
          await expect(
            page.getByRole("link", { name: "Open vault", exact: true }),
          ).toHaveAttribute(
            "href",
            path === "/record" ? "/vault" : `${path}/vault`,
          );
        }
        if (path === "/settings") {
          await expect(
            page.getByRole("link", { name: "Manage access" }),
          ).toHaveAttribute("href", `/settings/access/${companyId}`);
        }
      } else {
        await expect(link).toHaveCount(0);
        const response = await page.goto(path);
        // Next.js keeps HTTP 200 when the not-found boundary is streamed.
        expect([200, 404]).toContain(response?.status());
        await expect(
          page.getByRole("heading", { name: "Page unavailable", exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole("heading", { name: label, exact: true }),
        ).toHaveCount(0);
      }
    }

    if (pairedView) {
      await page.goto(pairedView.path);
      const tools = page.getByRole("tab");
      await expect(tools).toHaveText(pairedView.tools);
      await tools.first().focus();
      await page.keyboard.press("ArrowRight");
      await expect(tools.nth(1)).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("tabpanel")).toBeVisible();
    }
  });
}

test("signed-out visitors cannot open company routes", async ({ page }) => {
  for (const path of [...allPaths, "/agent-history"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/sign-in");
    await expect(
      page.getByRole("navigation", { name: "Workspace navigation" }),
    ).toHaveCount(0);
  }
});

test("workspace and access administration use the role in their selected company", async ({
  page,
  createCompany,
  createUser,
}) => {
  const companies = await Promise.all(
    ["Fictional Cedar Company", "Fictional Elm Company"].map(async (name) => ({
      id: await createCompany(name),
      name,
    })),
  );
  const [defaultCompany, adminCompany] = companies.sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  const user = await createUser(
    { companyId: adminCompany.id, role: "admin", workspaceScopes: [] },
    {
      companyId: defaultCompany.id,
      role: "member",
      workspaceScopes: ["record"],
    },
  );
  await signIn(page, user);
  await expect(page).toHaveURL("/inbox");
  await expect(
    page.getByRole("button", {
      name: `${defaultCompany.name} workspace sidebar`,
    }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Workspace navigation" })
      .getByRole("link", { name: "Settings" }),
  ).toHaveCount(0);

  await page.goto(`/settings/access/${defaultCompany.id}`);
  await expect(
    page.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();
  const invitationForm = page.getByRole("form", {
    name: "Send a company invitation",
  });
  await expect(invitationForm).toHaveCount(0);

  await page.goto(`/settings/access/${adminCompany.id}`);
  await expect(
    page.getByRole("heading", { name: "Company access" }),
  ).toBeVisible();
  await expect(
    page.getByText(adminCompany.name, { exact: true }),
  ).toBeVisible();
  await expect(invitationForm).toBeVisible();
});

test("a user without a membership has no private workspace", async ({
  page,
  createUser,
}) => {
  await signIn(page, await createUser());
  await expect(page).toHaveURL("/");
  await expect(
    page.getByRole("heading", { name: "No workspace access" }),
  ).toBeVisible();

  for (const path of [...allPaths, "/agent-history"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/");
    await expect(
      page.getByRole("navigation", { name: "Workspace navigation" }),
    ).toHaveCount(0);
  }
});

test("desktop navigation, inbox tabs and keyboard palette work within the assigned scopes", async ({
  page,
  createCompany,
  createUser,
}) => {
  const companyId = await createCompany(companyName);
  const user = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, user);
  await expect(page).toHaveURL("/inbox", { timeout: 20_000 });

  const sidebar = page.getByRole("button", {
    name: `${companyName} workspace sidebar`,
  });
  const navigation = page.getByRole("navigation", {
    name: "Workspace navigation",
  });
  await expect(navigation).toBeVisible();
  await sidebar.click();
  await expect(sidebar).toHaveAttribute("aria-expanded", "false");
  await expect(navigation).toBeHidden();
  await sidebar.click();

  const approvals = page.getByRole("tab", { name: "Approvals" });
  await approvals.focus();
  await page.keyboard.press("ArrowRight");
  const findings = page.getByRole("tab", { name: "Findings" });
  await expect(findings).toBeFocused();
  await expect(
    page.getByRole("heading", { name: "No findings" }),
  ).toBeVisible();

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const search = palette.getByRole("combobox", { name: "Search commands" });
  await expect(search).toBeFocused();
  await search.fill("Privileged legal");
  await expect(palette.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(findings).toBeFocused();

  const agent = page.getByRole("button", { name: "Agent", exact: true });
  await agent.click();
  await expect(page.getByRole("region", { name: "Agent panel" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await search.fill("Vault");
  await expect(palette.getByRole("option", { name: "Vault" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/vault");
  await expect(
    page.getByRole("heading", { name: "No documents" }),
  ).toBeVisible();
  await expect(agent).toHaveAttribute("aria-expanded", "true");

  await navigation.getByRole("link", { name: "Company record" }).click();
  await expect(page).toHaveURL("/record");
  await expect(
    page.getByRole("heading", { name: "Company record", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Agent panel" })).toBeVisible();

  const signOutRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/record",
  );
  await page.getByRole("button", { name: "Sign out" }).click();
  await signOutRequest;
  await expect(page).toHaveURL("/sign-in");
  await page.goto("/vault");
  await expect(page).toHaveURL("/sign-in");
});

test("the agent panel stays open when following a breadcrumb", async ({
  page,
  createCompany,
  createUser,
}) => {
  const companyId = await createCompany(companyName);
  await signIn(
    page,
    await createUser({
      companyId,
      role: "counsel",
      workspaceScopes: ["legal"],
    }),
  );
  await page.goto("/legal/privileged");
  await page.getByRole("button", { name: "Agent", exact: true }).click();
  const agentPanel = page.getByRole("region", { name: "Agent panel" });
  await expect(agentPanel).toBeVisible();

  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  await breadcrumb
    .getByRole("link", { name: "Legal", exact: true })
    .press("Enter");
  await expect(page).toHaveURL("/legal");
  await expect(
    page.getByRole("heading", { name: "Legal", exact: true }),
  ).toBeVisible();
  await expect(agentPanel).toBeVisible();
});

test("mobile drawer exposes scoped navigation without horizontal overflow", async ({
  page,
  createCompany,
  createUser,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const companyId = await createCompany(companyName);
  const user = await createUser({
    companyId,
    role: "advisor",
    workspaceScopes: ["fundraising"],
  });
  await signIn(page, user);
  await expect(page).toHaveURL("/inbox", { timeout: 20_000 });

  await page.getByRole("button", { name: "Agent", exact: true }).click();
  const agentPanel = page.getByRole("region", { name: "Agent panel" });
  await expect(agentPanel).toBeVisible();

  const trigger = page.getByRole("button", { name: "Navigation", exact: true });
  const navigation = page.getByRole("navigation", {
    name: "Workspace navigation",
  });
  await expect(navigation).toBeHidden();
  await trigger.click();
  const drawer = page.getByRole("dialog", { name: companyName });
  await expect(drawer).toBeVisible();
  await expect(navigation.getByRole("link")).toHaveText([
    "Inbox",
    "Fundraising",
    "My holdings",
    "Agent run history",
  ]);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  await trigger.click();
  await navigation.getByRole("link", { name: "Fundraising" }).click();
  await expect(page).toHaveURL("/fundraising");
  await expect(drawer).toBeHidden();
  await expect(page.getByRole("tab", { name: "Investor CRM" })).toBeVisible();
  await expect(agentPanel).toBeVisible();

  await trigger.click();
  await navigation.getByRole("link", { name: "Agent run history" }).click();
  await expect(page).toHaveURL("/agent-history");
  await expect(drawer).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Agent run history", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
