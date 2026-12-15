import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { SCENARIO_ENGINE_VERSION } from "@opencharter/equity/server";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { authBrowserSettings } from "./auth-environment";
import { expect, test, type AuthFixtureUser } from "./auth.fixture";

const envelope = {
  version: 1,
  engine_version: SCENARIO_ENGINE_VERSION,
  inputs: {
    currency: "USD",
    baseline: {
      kind: "hypothetical",
      basisClassId: "common",
      fullyDilutedShares: "100",
      holders: [{ id: "founder", shares: "100" }],
      classes: [{ id: "common", shares: "100" }],
      availablePool: { holderId: "reserve", classId: "common", shares: "0" },
      grantedShares: "0",
      outstanding: [
        { classId: "common", shares: "100", reportingShares: "100" },
      ],
    },
    financing: {
      kind: "priced",
      pool: { kind: "fixed", timing: "pre-money", increaseShares: "0" },
      round: {
        classId: "preferred",
        baseCash: "10",
        valuation: { basis: "pre-money", amount: "100" },
        checks: [],
        remainderHolderId: "investor",
      },
    },
  },
};

async function signIn(user: AuthFixtureUser) {
  try {
    const { api, anonKey } = authBrowserSettings();
    const client = createClient(api, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await client.auth.signInWithPassword({
      email: user.email,
      password: user.password,
    });
    if (!error && data.session?.user.id === user.id)
      return data.session.access_token;
  } catch {
    // Keep Auth errors in the test process.
  }
  throw new Error("Could not start a disposable scenario session.");
}

const acknowledgement = z.object({
  request_sha256: z.string(),
  status: z.enum([
    "saved",
    "invalid",
    "unauthenticated",
    "forbidden",
    "stale_revision",
    "conflict",
    "unavailable",
    "ambiguous",
  ]),
  id: z.uuidv4().optional(),
});

test("the worker saves one audited scenario without posting", async ({
  authEnvironment,
  createCompany,
  createUser,
}) => {
  test.setTimeout(90_000);
  const { api, anonKey, worker } = authBrowserSettings();
  const companyId = await createCompany("Fictional Scenario Owner");
  const otherCompanyId = await createCompany("Fictional Scenario Neighbour");
  const grantId = randomUUID();
  const actor = await createUser({
    companyId,
    id: grantId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  const bearer = await signIn(actor);
  const query = authEnvironment.query;
  const version = query(`
    select to_json(updated_at) #>> '{}'
    from public.memberships
    where company_id = '${companyId}' and id = '${grantId}';
  `);
  const intent = {
    company_id: companyId,
    actor_id: actor.id,
    membership_id: grantId,
    membership_updated_at: version,
    submission_id: randomUUID(),
    confirmed: true,
    confirmed_revision: "0",
    name: "Fictional financing comparison",
    envelope,
  };
  const endpoint = worker + "/equity/scenarios/save";

  async function request(
    url: string,
    headers: Record<string, string>,
    body: string,
  ) {
    try {
      return await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(28_000),
      });
    } catch {
      throw new Error("A disposable scenario request could not complete.");
    }
  }

  async function save(body: string, authorized = true) {
    const response = await request(
      endpoint,
      authorized ? { Authorization: `Bearer ${bearer}` } : {},
      body,
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    if (!response.ok) {
      await response.body?.cancel();
      return { status: response.status };
    }
    const receipt = acknowledgement.safeParse(
      await response.json().catch(() => null),
    );
    if (
      !receipt.success ||
      receipt.data.request_sha256 !==
        createHash("sha256").update(body).digest("hex")
    ) {
      throw new Error("The save receipt did not match the request.");
    }
    return { status: receipt.data.status, id: receipt.data.id };
  }

  const body = JSON.stringify(intent);
  expect((await save(body, false)).status).toBe(401);
  expect((await save("{")).status).toBe("invalid");
  expect(
    (await save(JSON.stringify({ ...intent, confirmed: false }))).status,
  ).toBe("invalid");
  expect(
    (await save(JSON.stringify({ ...intent, company_id: otherCompanyId })))
      .status,
  ).toBe("forbidden");

  const saved = await save(body);
  expect(saved.status).toBe("saved");
  if (!saved.id) throw new Error("The disposable save receipt omitted its ID.");

  function auditCount(action: "saved" | "opened") {
    return query(`
      select count(*) from public.audit_log
      where company_id = '${companyId}' and created_by = '${actor.id}'
        and resource_id = '${saved.id}' and action = 'equity.scenario.${action}';
    `);
  }

  expect(auditCount("saved")).toBe("1");
  expect(auditCount("opened")).toBe("1");
  for (const preference of [undefined, "tx=rollback"]) {
    const reopened = await request(
      api + "/rest/v1/rpc/open_private_scenario",
      {
        Authorization: `Bearer ${bearer}`,
        apikey: anonKey,
        ...(preference ? { Prefer: preference } : {}),
      },
      JSON.stringify({
        p_company_id: companyId,
        p_membership_id: grantId,
        p_membership_updated_at: version,
        p_scenario_id: saved.id,
      }),
    );
    expect(reopened.status).toBe(200);
    const copy = z
      .object({
        id: z.uuidv4(),
        name: z.string(),
        ledger_revision: z.string(),
        envelope: z.unknown(),
      })
      .safeParse(await reopened.json().catch(() => null));
    expect(
      copy.success &&
        copy.data.id === saved.id &&
        copy.data.name === intent.name &&
        copy.data.ledger_revision === intent.confirmed_revision,
    ).toBe(true);
    if (!copy.success) throw new Error("The scenario could not reopen.");
    expect(isDeepStrictEqual(copy.data.envelope, envelope)).toBe(true);
    expect(auditCount("opened")).toBe(preference ? "3" : "2");
  }

  const repeated = await save(body);
  expect(repeated.status).toBe("saved");
  expect(repeated.id === saved.id).toBe(true);
  expect(
    (await save(JSON.stringify({ ...intent, name: "Changed fictional name" })))
      .status,
  ).toBe("conflict");

  query(`
    update public.memberships set workspace_scopes = '{}'
    where company_id = '${companyId}' and id = '${grantId}';
  `);
  expect((await save(body)).status).toBe("forbidden");
  expect(auditCount("saved")).toBe("1");
  expect(auditCount("opened")).toBe("4");
  expect(
    query(`
      select
        (select count(*) from public.scenarios where company_id = '${companyId}') = 1
        and not exists (
          select 1 from public.scenarios where company_id = '${otherCompanyId}'
        )
        and not exists (
          select 1 from public.ocf_objects where company_id = '${companyId}'
        )
        and not exists (
          select 1 from public.equity_postings where company_id = '${companyId}'
        );
    `),
  ).toBe("t");
});
