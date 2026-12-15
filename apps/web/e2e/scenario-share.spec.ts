import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { authBrowserSettings } from "./auth-environment";
import { expect, test, type AuthFixtureUser } from "./auth.fixture";

const name = "Fictional Gateway Scenario";
const envelope = {
  version: 1,
  engine_version: "gateway-fixture-v1",
  inputs: { price: "4.25" },
};

async function authenticatedToken(
  api: string,
  anonKey: string,
  { id, email, password }: AuthFixtureUser,
) {
  try {
    const client = createClient(api, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await client.auth.signInWithPassword({
      email,
      password,
    });
    const session = data.session;
    if (!error && session?.user.id === id) return session.access_token;
  } catch {
    // Do not surface Auth responses or credentials.
  }
  throw new Error("Could not sign in the disposable scenario user.");
}

test("scenario opens leave committed audits", async ({
  authEnvironment,
  createCompany,
  createUser,
}) => {
  test.setTimeout(60_000);
  const { api, anonKey } = authBrowserSettings();
  const companyId = await createCompany("Fictional Scenario Gateway Company");
  const scenarioId = randomUUID();
  const requestId = randomUUID();
  const ownerGrant = randomUUID();
  const adminGrant = randomUUID();
  const recipientGrant = randomUUID();
  const owner = await createUser({
    id: ownerGrant,
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  const admin = await createUser({
    id: adminGrant,
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  const recipient = await createUser({
    id: recipientGrant,
    companyId,
    role: "finance",
    workspaceScopes: ["equity"],
  });

  // Only synthetic scenario data and generated UUIDs enter this SQL.
  authEnvironment.query(`
    insert into public.scenarios (
      company_id, id, owner_id, owner_membership_id, owner_membership_updated_at,
      submission_id, name, ledger_revision, envelope
    )
    select company_id, '${scenarioId}', user_id, id, updated_at, '${randomUUID()}', '${name}', 0,
      '${JSON.stringify(envelope)}'::jsonb
    from public.memberships where company_id = '${companyId}' and id = '${ownerGrant}';
  `);

  function requestArgs(grant: string) {
    return {
      p_company_id: companyId,
      p_membership_id: grant,
      p_membership_updated_at: authEnvironment.query(`
        select updated_at from public.memberships
        where company_id = '${companyId}' and id = '${grant}';
      `),
      p_request_id: requestId,
    };
  }

  async function rpc(
    operation: string,
    token: string,
    body: object,
    preference?: string,
  ) {
    try {
      const response = await fetch(`${api}/rest/v1/rpc/${operation}`, {
        method: "POST",
        headers: {
          apikey: anonKey,
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          ...(preference ? { prefer: preference } : {}),
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        return {
          data: await response.json(),
          preferenceApplied: response.headers.has("preference-applied"),
        };
      }
      await response.body?.cancel();
    } catch {
      // Do not surface headers, Auth tokens or raw PostgREST errors.
    }
    throw new Error(`The disposable scenario RPC ${operation} failed.`);
  }

  function openAuditsMatch(expected: number) {
    // Each query uses a fresh psql connection independent of the HTTP request.
    return (
      authEnvironment.query(`
        select count(*) = ${expected} and count(*) filter (
          where created_by = '${recipient.id}' and details = '{}'
        ) = ${expected}
        from public.audit_log
        where company_id = '${companyId}' and resource_type = 'equity_scenario_share'
          and resource_id = '${requestId}' and action = 'equity.scenario.share.opened';
      `) === "t"
    );
  }

  const ownerToken = await authenticatedToken(api, anonKey, owner);
  const adminToken = await authenticatedToken(api, anonKey, admin);
  const recipientToken = await authenticatedToken(api, anonKey, recipient);
  const adminArgs = requestArgs(adminGrant);
  const recipientArgs = requestArgs(recipientGrant);
  await rpc("request_scenario_share", ownerToken, {
    ...requestArgs(ownerGrant),
    p_scenario_id: scenarioId,
    p_engine_version: envelope.engine_version,
    p_ledger_revision: "0",
    p_recipient_id: recipient.id,
    p_recipient_membership_id: recipientGrant,
    p_recipient_membership_updated_at: recipientArgs.p_membership_updated_at,
    p_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  });
  const { data: review } = await rpc(
    "review_scenario_share",
    adminToken,
    adminArgs,
  );
  const { data: approval } = await rpc("approve_scenario_share", adminToken, {
    ...adminArgs,
    p_review: review,
  });
  expect(approval === requestId, "the recorded approval").toBe(true);
  expect(openAuditsMatch(0), "no opens before access").toBe(true);

  for (const [index, preference] of [undefined, "tx=rollback"].entries()) {
    const opened = await rpc(
      "open_shared_scenario",
      recipientToken,
      recipientArgs,
      preference,
    );
    expect(opened.data?.id === scenarioId, "authorized snapshot").toBe(true);
    const price = opened.data?.envelope?.inputs?.price;
    expect(price === envelope.inputs.price, "authorized inputs").toBe(true);
    expect(opened.preferenceApplied, "preference ignored").toBe(false);
    expect(openAuditsMatch(index + 1), "a committed open audit").toBe(true);
  }
});
