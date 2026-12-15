import { randomBytes, randomUUID } from "node:crypto";
import { expect, test as base, type Page } from "@playwright/test";
import {
  workspaceAssignmentSchema,
  type MembershipRole,
  type WorkspaceScope,
} from "@opencharter/core";
import { localAuthEnvironment } from "./auth-environment";

export type AuthFixtureUser = { id: string; email: string; password: string };
type MembershipFixture = {
  id?: string;
  companyId: string;
  role: MembershipRole;
  workspaceScopes: WorkspaceScope[];
};
type WorkerFixtures = {
  authEnvironment: ReturnType<typeof localAuthEnvironment>;
};

function sqlText(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
}

export function fixtureEmail() {
  return `fictional-${randomUUID()}@example.test`;
}

export const test = base.extend<
  {
    createCompany: (name: string) => Promise<string>;
    createUser: (
      ...memberships: MembershipFixture[]
    ) => Promise<AuthFixtureUser>;
  },
  WorkerFixtures
>({
  authEnvironment: [
    // Playwright uses object destructuring to discover a fixture’s dependencies.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      await use(localAuthEnvironment());
    },
    { scope: "worker" },
  ],
  createCompany: async ({ authEnvironment }, use) => {
    await use(async (name) => {
      const id = randomUUID();
      authEnvironment.query(
        `insert into public.companies (id, name) values ('${id}', ${sqlText(name)});`,
      );
      return id;
    });
  },
  createUser: async ({ authEnvironment }, use) => {
    await use(async (...memberships) => {
      const user = {
        id: randomUUID(),
        email: fixtureEmail(),
        password: randomBytes(32).toString("base64url"),
      };
      const { id, email, password } = user;
      const assignments = memberships.map((membership) => {
        const { role, workspace_scopes } = workspaceAssignmentSchema.parse({
          role: membership.role,
          workspace_scopes: membership.workspaceScopes,
        });
        const scopes = `array[${workspace_scopes.map(sqlText).join(",")}]::text[]`;
        const membershipId =
          membership.id === undefined ? "default" : sqlText(membership.id);
        return `insert into public.memberships (id, company_id, user_id, role, workspace_scopes)
          values (${membershipId}, ${sqlText(membership.companyId)}, '${id}', ${sqlText(role)}, ${scopes});`;
      });
      authEnvironment.query(`
        begin;
        set local log_statement = 'none';
        set local log_min_error_statement = 'panic';
        insert into auth.users (
          instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
          confirmation_token, recovery_token, email_change, email_change_token_new
        ) values (
          '00000000-0000-0000-0000-000000000000', '${id}', 'authenticated', 'authenticated',
          '${email}', extensions.crypt('${password}', extensions.gen_salt('bf')), now(),
          '{"provider": "email", "providers": ["email"]}', '{}', now(), now(), '', '', '', ''
        );
        insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
        values ('${id}', '${id}', jsonb_build_object('sub', '${id}', 'email', '${email}'), 'email', now(), now());
        ${assignments.join("\n")}
        commit;
      `);
      return user;
    });
  },
});

export async function submitPassword(
  page: Page,
  user: Pick<AuthFixtureUser, "email" | "password">,
) {
  const form = page.getByRole("form", { name: "Password sign-in" });
  try {
    await form.getByLabel("Email address").fill(user.email);
    await form.getByLabel("Password").fill(user.password);
    await form.getByRole("button", { name: "Sign in with password" }).click();
  } catch {
    throw new Error("Could not submit fictional password credentials");
  }
}

export async function signIn(page: Page, user: AuthFixtureUser) {
  await page.goto("/sign-in");
  await submitPassword(page, user);
  try {
    await page.waitForURL((url) => url.pathname !== "/sign-in", {
      timeout: 20_000,
    });
  } catch {
    throw new Error("Could not start a fictional password session");
  }
}

export { expect };
