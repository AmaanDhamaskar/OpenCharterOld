import { randomBytes } from "node:crypto";
import { type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { authBrowserSettings } from "./auth-environment";
import {
  expect,
  fixtureEmail,
  signIn,
  submitPassword,
  test,
} from "./auth.fixture";

test.describe.configure({ timeout: 60_000 });

test("auth documents enforce a fresh nonce and block unauthorized inline scripts", async ({
  page,
}, testInfo) => {
  const nonces = new Set<string>();
  const paths = [
    "/sign-in",
    "/auth/invitation/open",
    "/auth/invitation",
    "/sign-in",
  ];
  for (const path of paths) {
    const response = await page.goto(path);
    if (!response) throw new Error("The auth document did not load");
    expect(response.status()).toBe(200);
    const policy = response.headers()["content-security-policy"] ?? "";
    const nonce = policy.match(/script-src 'nonce-([A-Za-z0-9+/=]+)'/u)?.[1];
    if (!nonce) throw new Error("The document has no script nonce policy");
    expect(policy).toContain("'strict-dynamic'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'none'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    if (testInfo.config.metadata.production) {
      expect(policy).toContain(`style-src 'self' 'nonce-${nonce}'`);
      expect(policy).not.toMatch(/'unsafe-(?:inline|eval)'/u);
    }
    expect(
      await page.evaluate(
        ({ html, nonce }) => {
          const initial = new DOMParser().parseFromString(html, "text/html");
          return (
            initial.scripts.length > 0 &&
            Array.from(initial.scripts).every(
              (script) => script.nonce === nonce,
            )
          );
        },
        { html: await response.text(), nonce },
      ),
    ).toBe(true);
    await expect(page.getByRole("main")).toHaveCSS("display", "grid");
    nonces.add(nonce);
  }
  expect(nonces.size).toBe(paths.length);

  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      if (
        event.blockedURI === "inline" &&
        event.effectiveDirective === "script-src-elem"
      ) {
        document.documentElement.dataset.scriptViolation = event.disposition;
      }
    });
  });
  // Keep the server's headers and let the browser parse a script without a nonce.
  await page.route("**/sign-in?csp-probe=1", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      "</body>",
      '<script>document.documentElement.dataset.unapprovedScript = "executed"</script></body>',
    );
    await route.fulfill({ response, body });
  });
  await page.goto("/sign-in?csp-probe=1");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-script-violation", "enforce");
  await expect(html).not.toHaveAttribute("data-unapproved-script", "executed");
});

async function mailLink(
  mail: string,
  email: string,
  origin: string,
  previousLink?: URL,
) {
  let link: URL | null = null;
  await expect
    .poll(
      async () => {
        const search = new URL("/api/v1/search", mail);
        search.searchParams.set("query", `to:${email}`);
        const response = await fetch(search, { redirect: "error" });
        if (!response.ok) return false;
        const result: { messages?: { ID: string }[] } = await response.json();
        for (const message of result.messages ?? []) {
          const item = await fetch(
            new URL(`/api/v1/message/${encodeURIComponent(message.ID)}`, mail),
            { redirect: "error" },
          );
          if (!item.ok) continue;
          const body: { Text?: string } = await item.json();
          for (const raw of body.Text?.match(/https?:\/\/[^\s<>]+/gu) ?? []) {
            const candidate = URL.parse(raw);
            if (
              candidate?.origin === origin &&
              candidate.href !== previousLink?.href
            )
              link = candidate;
          }
        }
        return link !== null;
      },
      {
        message: "Wait for a local invitation or sign-in email",
        timeout: 15_000,
      },
    )
    .toBe(true);
  if (!link) throw new Error("No local link was delivered");
  return link as URL;
}

async function openLocalLink(page: Page, link: URL) {
  try {
    await page.goto(link.href);
  } catch {
    throw new Error("Could not open the local email link");
  }
}

async function issueInvite(page: Page, email: string) {
  const form = page.getByRole("form", { name: "Send a company invitation" });
  await form.getByLabel("Invitee email address").fill(email);
  await form.getByLabel("Role").selectOption("counsel");
  await form.getByLabel("Legal", { exact: true }).check();
  await form
    .getByLabel("Approve sending this invitation", { exact: false })
    .check();
  await form.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByRole("status")).toHaveText("Invitation sent.");
}

async function requestSignInLink(page: Page, email: string) {
  await page.getByLabel("Email address for a sign-in link").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Open it in this browser",
  );
}

test("invitation email verification discards the password from an unconfirmed signup", async ({
  page,
  browser,
  baseURL,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  const company = await createCompany(
    "Fictional unconfirmed invitation company",
  );
  const admin = await createUser({
    companyId: company,
    role: "admin",
    workspaceScopes: [],
  });
  const credentials = {
    email: fixtureEmail(),
    password: randomBytes(32).toString("base64url"),
  };
  const { api, anonKey } = authBrowserSettings();
  const client = createClient(api, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await client.auth.signUp(credentials);
  expect(
    !error &&
      !!data.user &&
      !data.user.email_confirmed_at &&
      data.session === null,
    "Password signup must leave the recipient unconfirmed and signed out",
  ).toBe(true);
  const signupLink = await mailLink(
    authEnvironment.mail,
    credentials.email,
    api,
  );

  const accessPath = `/settings/access/${company}`;
  await signIn(page, admin);
  await page.goto(accessPath);
  await issueInvite(page, credentials.email);
  const invitation = await mailLink(
    authEnvironment.mail,
    credentials.email,
    baseURL ?? "",
  );

  const invitee = await browser.newPage({ baseURL });
  try {
    await openLocalLink(invitee, invitation);
    await invitee
      .getByRole("button", { name: "Continue with invitation" })
      .click();
    await expect(
      invitee.getByRole("heading", { name: "Sign in" }),
    ).toBeVisible();
    await submitPassword(invitee, credentials);
    await expect(invitee.getByRole("status")).toHaveText(
      "Could not sign in. Check your email address and password.",
    );
    await invitee.goto("/auth/invitation");
    await expect(
      invitee.getByRole("heading", { name: "Sign in" }),
    ).toBeVisible();

    await page.goto(accessPath);
    const pending = page
      .getByRole("listitem")
      .filter({ hasText: credentials.email });
    await expect(
      pending.getByRole("button", { name: "Revoke invitation" }),
    ).toBeVisible();
    const manageRecipient = page.getByText(
      `Manage access for ${credentials.email}`,
      { exact: true },
    );
    await expect(manageRecipient).toHaveCount(0);

    await requestSignInLink(invitee, credentials.email);
    await openLocalLink(
      invitee,
      await mailLink(authEnvironment.mail, credentials.email, api, signupLink),
    );
    await expect(
      invitee.getByRole("heading", { name: "Company invitation" }),
    ).toBeVisible();
    await invitee.getByRole("button", { name: "Accept invitation" }).click();
    await invitee.waitForURL((url) => url.pathname === "/inbox");

    await page.goto(accessPath);
    await expect(manageRecipient).toBeVisible();
    const passwordResult = await client.auth.signInWithPassword(credentials);
    expect(
      passwordResult.data.session === null &&
        passwordResult.error?.code === "invalid_credentials",
      "A password set before mailbox verification must not start a session after admission",
    ).toBe(true);
  } finally {
    await invitee.close();
  }
});

test("ordinary email confirmation clears the signup password before allowing password sign-in", async ({
  page,
  browser,
  baseURL,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  const company = await createCompany("Fictional verified signup company");
  const otherCompany = await createCompany("Fictional separate signup company");
  const admin = await createUser({
    companyId: company,
    role: "admin",
    workspaceScopes: [],
  });
  const email = fixtureEmail();
  const signupPassword = randomBytes(32).toString("base64url");
  const verifiedPassword = randomBytes(32).toString("base64url");
  const { api, anonKey } = authBrowserSettings();
  const clientOptions = {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      flowType: "implicit" as const,
    },
  };
  const signupClient = createClient(api, anonKey, clientOptions);
  const signup = await signupClient.auth.signUp({
    email,
    password: signupPassword,
  });
  expect(
    !signup.error &&
      !!signup.data.user &&
      !signup.data.user.email_confirmed_at &&
      signup.data.session === null,
    "Ordinary signup must wait for email confirmation",
  ).toBe(true);

  const confirmation = await mailLink(authEnvironment.mail, email, api);
  const verified = createClient(api, anonKey, clientOptions);
  // The provider's ordinary confirmation returns a session in its redirect.
  // Keep the redirect and session values in memory and out of assertion output.
  try {
    const response = await fetch(confirmation, { redirect: "manual" });
    const destination = URL.parse(response.headers.get("location") ?? "");
    await response.body?.cancel();
    if (
      response.status !== 303 ||
      !destination ||
      destination.origin !== baseURL
    )
      throw new Error();
    const values = new URLSearchParams(destination.hash.slice(1));
    const session = await verified.auth.setSession({
      access_token: values.get("access_token") ?? "",
      refresh_token: values.get("refresh_token") ?? "",
    });
    if (session.error || !session.data.user?.email_confirmed_at)
      throw new Error();
  } catch {
    throw new Error("Ordinary email confirmation did not verify the mailbox");
  }

  const beforeAdmission = await verified
    .from("companies")
    .select("id")
    .in("id", [company, otherCompany]);
  expect(
    !beforeAdmission.error && beforeAdmission.data?.length === 0,
    "A verified user without a membership must have no company access",
  ).toBe(true);
  const previousPassword = await signupClient.auth.signInWithPassword({
    email,
    password: signupPassword,
  });
  expect(
    previousPassword.error?.code === "invalid_credentials" &&
      previousPassword.data.session === null,
    "A password supplied at signup must be unavailable after confirmation",
  ).toBe(true);
  const passwordUpdate = await verified.auth.updateUser({
    password: verifiedPassword,
  });
  expect(!passwordUpdate.error, "The verified user can set a password").toBe(
    true,
  );

  await signIn(page, admin);
  await page.goto(`/settings/access/${company}`);
  await issueInvite(page, email);
  const invitation = await mailLink(authEnvironment.mail, email, baseURL ?? "");
  const invitee = await browser.newPage({ baseURL });
  try {
    await openLocalLink(invitee, invitation);
    await invitee
      .getByRole("button", { name: "Continue with invitation" })
      .click();
    await expect(
      invitee.getByRole("heading", { name: "Sign in" }),
    ).toBeVisible();
    await submitPassword(invitee, { email, password: verifiedPassword });
    await invitee.getByRole("button", { name: "Accept invitation" }).click();
    await invitee.waitForURL((url) => url.pathname === "/inbox");

    const afterAdmission = await verified
      .from("companies")
      .select("id")
      .in("id", [company, otherCompany]);
    expect(
      !afterAdmission.error &&
        afterAdmission.data?.length === 1 &&
        afterAdmission.data[0]?.id === company,
      "The verified membership must grant access only to the invited company",
    ).toBe(true);
  } finally {
    await invitee.close();
  }
});

test("password admin issues an invitation and a new user signs in and accepts it", async ({
  page,
  browser,
  baseURL,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  const company = await createCompany("Fictional invitation company");
  const admin = await createUser({
    companyId: company,
    role: "admin",
    workspaceScopes: [],
  });
  const recipient = fixtureEmail();
  const accessPath = `/settings/access/${company}`;
  await signIn(page, admin);
  await page.goto(accessPath);
  await expect(
    page.getByRole("heading", { name: "Company access" }),
  ).toBeVisible();
  await issueInvite(page, recipient);
  const invitation = await mailLink(
    authEnvironment.mail,
    recipient,
    baseURL ?? "",
  );

  const invitee = await browser.newPage({ baseURL });
  try {
    await openLocalLink(invitee, invitation);
    await invitee
      .getByRole("button", { name: "Continue with invitation" })
      .click();
    await expect(
      invitee.getByRole("heading", { name: "Sign in" }),
    ).toBeVisible();
    await requestSignInLink(invitee, recipient);
    await openLocalLink(
      invitee,
      await mailLink(authEnvironment.mail, recipient, authEnvironment.api),
    );
    await expect(
      invitee.getByRole("heading", { name: "Company invitation" }),
    ).toBeVisible();
    await invitee.getByRole("button", { name: "Accept invitation" }).click();
    await invitee.waitForURL((url) => url.pathname !== "/auth/invitation");

    await openLocalLink(invitee, invitation);
    await invitee
      .getByRole("button", { name: "Continue with invitation" })
      .click();
    await invitee.getByRole("button", { name: "Accept invitation" }).click();
    await expect(invitee.getByRole("status")).toContainText(
      "This invitation is unavailable",
    );
  } finally {
    await invitee.close();
  }

  await page.goto(accessPath);
  const member = page.getByRole("listitem").filter({
    has: page.getByText(`Manage access for ${recipient}`, { exact: true }),
  });
  await expect(
    member.getByText("Counsel · Legal", { exact: true }),
  ).toBeVisible();
  await member
    .getByText(`Manage access for ${recipient}`, { exact: true })
    .click();
  await member.getByLabel("Role").selectOption("finance");
  await member.getByLabel("Legal", { exact: true }).uncheck();
  await member.getByLabel("Compliance", { exact: true }).check();
  await member
    .getByLabel(`Approve the selected access for ${recipient}`)
    .check();
  await member.getByRole("button", { name: "Update access" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Membership access updated.",
  );
  await expect(
    member.getByText("Finance · Compliance", { exact: true }),
  ).toBeVisible();
  await member
    .getByText(`Manage access for ${recipient}`, { exact: true })
    .click();
  await member
    .getByLabel(`Approve removing company access for ${recipient}`)
    .check();
  await member
    .getByRole("button", { name: "Revoke access", exact: true })
    .click();
  await expect(page.getByRole("status")).toHaveText(
    "Membership access revoked.",
  );
  await expect(member).toHaveCount(0);
});

test("revoked invitation cannot add a verified user and callback ignores external redirect", async ({
  page,
  browser,
  baseURL,
  request,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  const company = await createCompany("Fictional revocation company");
  const admin = await createUser({
    companyId: company,
    role: "admin",
    workspaceScopes: [],
  });
  const recipient = await createUser();
  await signIn(page, admin);
  await page.goto(`/settings/access/${company}`);
  await issueInvite(page, recipient.email);
  const invitation = await mailLink(
    authEnvironment.mail,
    recipient.email,
    baseURL ?? "",
  );
  const pending = page
    .getByRole("listitem")
    .filter({ hasText: recipient.email });
  await pending
    .getByLabel(`Approve revoking the invitation for ${recipient.email}`)
    .check();
  await pending.getByRole("button", { name: "Revoke invitation" }).click();
  await expect(page.getByRole("status")).toHaveText("Invitation revoked.");

  const invitee = await browser.newPage({ baseURL });
  try {
    await signIn(invitee, recipient);
    await openLocalLink(invitee, invitation);
    await invitee
      .getByRole("button", { name: "Continue with invitation" })
      .click();
    await invitee.getByRole("button", { name: "Accept invitation" }).click();
    await expect(invitee.getByRole("status")).toContainText(
      "This invitation is unavailable",
    );
  } finally {
    await invitee.close();
  }

  const callback = await request.get(
    "/auth/confirm?code=invalid&next=https://example.test",
    { maxRedirects: 0 },
  );
  expect(callback.status()).toBe(303);
  expect(callback.headers().location).toBe("/sign-in?notice=link");
});

test("admins can navigate and revoke access on later company access pages", async ({
  page,
  authEnvironment,
  createCompany,
  createUser,
}) => {
  test.setTimeout(90_000);
  const company = await createCompany("Fictional paged access company");
  const otherCompany = await createCompany("Fictional foreign access company");
  const admin = await createUser({
    companyId: company,
    role: "admin",
    workspaceScopes: [],
  });
  const otherAdmin = await createUser({
    companyId: company,
    role: "admin",
    workspaceScopes: [],
  });
  authEnvironment.query(`
    update public.memberships set id = ('ffffffff' || substr('${company}', 9))::uuid
      where company_id = '${company}' and user_id = '${admin.id}';
    update public.memberships set id = ('fffffffe' || substr('${company}', 9))::uuid
      where company_id = '${company}' and user_id = '${otherAdmin.id}';
    with identities as (
      insert into auth.users (id, aud, role, email, email_confirmed_at, created_at, updated_at)
      select gen_random_uuid(), 'authenticated', 'authenticated',
        'fictional-access-member-' || n || '-${company}@example.test', now(), now(), now()
      from generate_series(1, 22) n returning id, email
    )
    insert into public.memberships (id, company_id, user_id, role, updated_at)
    select (lpad(split_part(email, '-', 4), 8, '0') || substr('${company}', 9))::uuid,
      '${company}', id, 'member', '2026-12-01 12:00:00.123456+00'
    from identities;
    insert into public.invitations (id, company_id, email, role, token_hash, created_at, expires_at)
    select (lpad(n::text, 8, '0') || substr('${company}', 9))::uuid, '${company}',
      'fictional-access-invitation-' || n || '-${company}@example.test', 'member',
      encode(extensions.digest('${company}:' || n, 'sha256'), 'hex'),
      now() - interval '1 day', now() + interval '6 days'
    from generate_series(1, 22) n;
  `);

  const accessPath = `/settings/access/${company}`;
  const invitationEmail = `fictional-access-invitation-1-${company}@example.test`;
  const memberEmail = `fictional-access-member-21-${company}@example.test`;
  const invitations = page.getByRole("region", {
    name: "Invitations",
    exact: true,
  });
  const members = page.getByRole("region", { name: "Members", exact: true });
  const invitation = invitations
    .getByRole("listitem")
    .filter({ hasText: invitationEmail });
  const member = members.getByRole("listitem").filter({ hasText: memberEmail });

  await signIn(page, admin);
  await page.goto(accessPath);
  await expect(members.getByRole("listitem")).toHaveCount(20);
  await expect(invitations.getByRole("listitem")).toHaveCount(20);
  await expect(members.getByText(admin.email, { exact: true })).toHaveCount(0);
  await expect(member).toHaveCount(0);
  await expect(invitation).toHaveCount(0);

  const nextInvitations = invitations.getByRole("link", {
    name: "Next invitations page",
  });
  await nextInvitations.press("Enter");
  await expect(invitation).toBeVisible();
  await expect(invitations.getByRole("listitem")).toHaveCount(2);
  await expect(nextInvitations).toHaveCount(0);
  const invitationsHeading = invitations.getByRole("heading", {
    name: "Invitations",
  });
  await expect(invitationsHeading).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    invitations.getByLabel(
      `Approve revoking the invitation for fictional-access-invitation-2-${company}@example.test`,
    ),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    invitations.getByRole("button", { name: "Revoke invitation" }).first(),
  ).toBeFocused();
  await invitations
    .getByRole("link", { name: "Previous invitations page" })
    .press("Enter");
  await expect(invitation).toHaveCount(0);
  await expect(invitations.getByRole("listitem")).toHaveCount(20);
  await expect(invitationsHeading).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    invitations.getByLabel(
      `Approve revoking the invitation for fictional-access-invitation-22-${company}@example.test`,
    ),
  ).toBeFocused();
  await nextInvitations.click();
  await expect(invitation).toBeVisible();

  const nextMembers = members.getByRole("link", { name: "Next members page" });
  await nextMembers.press("Enter");
  await expect(member).toBeVisible();
  await expect(members.getByText(admin.email, { exact: true })).toBeVisible();
  await expect(nextMembers).toHaveCount(0);
  await expect(invitation).toBeVisible();
  const membersHeading = members.getByRole("heading", { name: "Members" });
  const manage = member.getByText(`Manage access for ${memberEmail}`, {
    exact: true,
  });
  await expect(membersHeading).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(manage).toBeFocused();
  const later = new URL(page.url());
  expect([...later.searchParams.keys()].sort()).toEqual([
    "invitations",
    "members",
  ]);
  expect(later.searchParams.get("invitations")).toMatch(
    /^next~[0-9a-f-]{36}~\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u,
  );
  expect(later.searchParams.get("members")).toMatch(/^next~[0-9a-f-]{36}$/u);

  await page.goto(`${accessPath}?members=invalid&invitations=invalid`);
  await expect(members.getByRole("alert")).toHaveText(
    "This member page link is invalid.",
  );
  await expect(invitations.getByRole("alert")).toHaveText(
    "This invitation page link is invalid.",
  );
  await members
    .getByRole("link", { name: "First members page" })
    .press("Enter");
  await expect(members.getByRole("listitem")).toHaveCount(20);
  await expect(membersHeading).toBeFocused();
  await page.goto(
    `${accessPath}?members=next~ffffffff-ffff-ffff-ffff-ffffffffffff`,
  );
  await expect(members.getByText("No members on this page.")).toBeVisible();
  await expect(
    members.getByRole("link", { name: "First members page" }),
  ).toBeVisible();
  await page.goto(`${accessPath}${later.search}`);

  await invitation
    .getByLabel(`Approve revoking the invitation for ${invitationEmail}`)
    .check();
  await invitation.getByRole("button", { name: "Revoke invitation" }).click();
  await expect(page.getByRole("status")).toHaveText("Invitation revoked.");
  await expect(invitation.getByText(/· revoked ·/u)).toBeVisible();
  await expect(
    invitation.getByRole("button", { name: "Revoke invitation" }),
  ).toHaveCount(0);

  await manage.click();
  const revoke = member.getByRole("button", {
    name: "Revoke access",
    exact: true,
  });
  // Submit without native required-field validation to exercise the server approval check.
  await revoke.evaluate((button) => {
    const form = (button as HTMLButtonElement).form;
    if (form) form.noValidate = true;
  });
  await revoke.click();
  await expect(page.getByRole("status")).toHaveText(
    "Confirm the access change before submitting.",
  );
  if (!(await revoke.isVisible())) await manage.click();
  await member
    .getByLabel(`Approve removing company access for ${memberEmail}`)
    .check();
  await revoke.click();
  await expect(page.getByRole("status")).toHaveText(
    "Membership access revoked.",
  );
  await expect(member).toHaveCount(0);
  await expect(members.getByText(admin.email, { exact: true })).toBeVisible();
  await expect(invitation).toBeVisible();
  await members
    .getByRole("link", { name: "Previous members page" })
    .press("Enter");
  await expect(members.getByRole("listitem")).toHaveCount(20);
  await expect(invitation).toBeVisible();
  await expect(membersHeading).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    members.getByText(
      `Manage access for fictional-access-member-1-${company}@example.test`,
      { exact: true },
    ),
  ).toBeFocused();

  const unavailable = page.getByRole("heading", { name: "Page unavailable" });
  await page.goto(`/settings/access/${otherCompany}${later.search}`);
  await expect(unavailable).toBeVisible();
  await expect(members).toHaveCount(0);

  await page.goto(`${accessPath}${later.search}`);
  const survivorEmail = `fictional-access-member-22-${company}@example.test`;
  const survivor = members
    .getByRole("listitem")
    .filter({ hasText: survivorEmail });
  await survivor
    .getByText(`Manage access for ${survivorEmail}`, { exact: true })
    .click();
  await survivor
    .getByLabel(`Approve removing company access for ${survivorEmail}`)
    .check();
  authEnvironment.query(`
    update public.memberships set role = 'member'
    where company_id = '${company}' and user_id = '${admin.id}';
  `);
  await survivor
    .getByRole("button", { name: "Revoke access", exact: true })
    .click();
  await expect(unavailable).toBeVisible();
  expect(
    authEnvironment.query(`
    select count(*) from public.memberships
    where company_id = '${company}' and id = ('00000022' || substr('${company}', 9))::uuid;
  `),
  ).toBe("1");

  await page.goto(`${accessPath}${later.search}`);
  await expect(unavailable).toBeVisible();
  await expect(invitations).toHaveCount(0);
});
