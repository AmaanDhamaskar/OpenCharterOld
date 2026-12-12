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
