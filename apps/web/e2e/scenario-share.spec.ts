import { randomUUID } from "node:crypto";
import {
  SCENARIO_ENGINE_VERSION,
  type SimulationEnvelope,
} from "@opencharter/equity/server";
import { createClient } from "@supabase/supabase-js";
import history from "../../../packages/equity/test/golden/class-history.json";
import { authBrowserSettings } from "./auth-environment";
import { expect, signIn, test, type AuthFixtureUser } from "./auth.fixture";

// Exercise document history with Chromium's back/forward cache enabled.
test.use({
  launchOptions: { ignoreDefaultArgs: ["--disable-back-forward-cache"] },
});

const name = "Fictional Gateway Scenario";
const resultsSelector = '[aria-label="Hypothetical simulation results"]';
const asOf = "2024-03-01";
const envelope: SimulationEnvelope = {
  version: 1,
  engine_version: SCENARIO_ENGINE_VERSION,
  inputs: {
    currency: "USD",
    baseline: {
      kind: "ledger",
      revision: "1",
      asOf,
      pool: { kind: "existing-class", holderId: "reserve", classId: "common" },
    },
    financing: {
      kind: "priced",
      pool: { kind: "fixed", timing: "pre-money", increaseShares: "0" },
      round: {
        classId: "fictional-preferred",
        baseCash: "60",
        valuation: { basis: "pre-money", amount: "300" },
        checks: [],
        remainderHolderId: "fictional-buyer",
      },
    },
  },
};
const holder = {
  id: "fictional-founder",
  object_type: "STAKEHOLDER",
  stakeholder_type: "INSTITUTION",
  name: { legal_name: "Fictional Founder" },
};
const privateComment = "Fictional internal posting comment";
function issuance(suffix: string) {
  return {
    id: "issue-" + suffix,
    object_type: "TX_STOCK_ISSUANCE",
    security_id: "security-" + suffix,
    custom_id: "C-" + suffix,
    stakeholder_id: holder.id,
    stock_class_id: "common",
    date: asOf,
    quantity: "100",
    share_price: { amount: "1", currency: "USD" },
    security_law_exemptions: [],
    stock_legend_ids: [],
    comments: [privateComment],
  };
}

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

test("approved scenario opens are audited", async ({
  authEnvironment,
  browser,
  createCompany,
  createUser,
  page,
}) => {
  test.setTimeout(120_000);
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

  const unrelated = await createUser({
    companyId,
    role: "finance",
    workspaceScopes: ["equity"],
  });

  function postFixture(revision: number, objects: object[]) {
    const postingId = randomUUID();
    authEnvironment.query(`
      begin;
      insert into public.equity_postings (
        company_id, id, ledger_revision, request_id, approval_id, proposed_by,
        approved_by, proposed_at, approved_at, intent, batch_size, batch_sha256
      ) values (
        '${companyId}', '${postingId}', ${revision}, '${randomUUID()}', '${randomUUID()}',
        '${owner.id}', '${admin.id}', now(), now(), 'post_native', ${objects.length},
        opencharter_private.equity_batch_sha256(
          '${companyId}', 'post_native', ${revision - 1}, '${JSON.stringify(objects)}'::jsonb
        )
      );
      insert into public.ocf_objects (
        company_id, posting_id, ledger_revision, source, batch_size, position,
        object_type, ocf_id, payload
      )
      select '${companyId}', '${postingId}', ${revision}, 'native', ${objects.length},
        position, item ->> 'object_type', item ->> 'id', item
      from jsonb_array_elements('${JSON.stringify(objects)}'::jsonb)
        with ordinality as fixture(item, position);
      commit;
    `);
  }

  // Store only fictional OCF before creating the approved snapshot.
  postFixture(1, [
    history.records[0],
    history.records[1],
    holder,
    issuance("initial"),
  ]);
  // Only synthetic scenario data and generated UUIDs enter this SQL.
  authEnvironment.query(`
    insert into public.scenarios (
      company_id, id, owner_id, owner_membership_id, owner_membership_updated_at,
      submission_id, name, ledger_revision, envelope
    )
    select company_id, '${scenarioId}', user_id, id, updated_at, '${randomUUID()}', '${name}', 1,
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
          data: response.status === 204 ? null : await response.json(),
          preferenceApplied: response.headers.has("preference-applied"),
        };
      }
      await response.body?.cancel();
    } catch {
      // Do not surface headers, Auth tokens or raw PostgREST errors.
    }
    throw new Error(`The disposable scenario RPC ${operation} failed.`);
  }

  function openAuditsMatch(expected: number, shareId = requestId) {
    // Each query uses a fresh psql connection independent of the HTTP request.
    return (
      authEnvironment.query(`
        select count(*) = ${expected} and count(*) filter (
          where created_by = '${recipient.id}' and details = '{}'
        ) = ${expected}
        from public.audit_log
        where company_id = '${companyId}' and resource_type = 'equity_scenario_share'
          and resource_id = '${shareId}' and action = 'equity.scenario.share.opened';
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
    p_ledger_revision: "1",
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
    const valuation =
      opened.data?.envelope?.inputs?.financing?.round?.valuation;
    expect(valuation?.amount === "300", "authorized inputs").toBe(true);
    expect(opened.preferenceApplied, "preference ignored").toBe(false);
    expect(openAuditsMatch(index + 1), "a committed open audit").toBe(true);
  }

  // The later revision would double the opening even at the same cutoff date.
  postFixture(2, [issuance("later")]);
  function ledgerFingerprint() {
    return authEnvironment.query(`
      select sha256(convert_to(jsonb_build_array(
        (select jsonb_agg(p order by p.ledger_revision) from public.equity_postings p
          where p.company_id = '${companyId}'),
        (select jsonb_agg(o order by o.ledger_revision, o.position) from public.ocf_objects o
          where o.company_id = '${companyId}')
      )::text, 'UTF8'));`);
  }
  const originalLedger = ledgerFingerprint();
  const href = `/equity/shared?companyId=${companyId}&requestId=${requestId}`;
  await page.goto(href);
  await expect(page).toHaveURL(/\/sign-in$/u);
  await signIn(page, recipient);
  const speculative = await page.request.get(href, {
    headers: {
      "sec-fetch-mode": "navigate",
      "sec-purpose": "prefetch;prerender",
    },
  });
  expect((await speculative.text()).includes(name)).toBe(false);
  expect(openAuditsMatch(2), "prerender did not open the share").toBe(true);

  const openResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/equity/shared",
  );
  const response = await page.goto(href);
  expect(response?.headers()["cache-control"]).toContain("no-store");
  const shared = page.getByRole("region", {
    name: "Shared scenario",
    exact: true,
  });
  await expect(shared.getByText(name)).toBeVisible();
  await expect(shared.getByText(/Ledger revision 1/u)).toBeVisible();
  const holderTable = shared.getByRole("table", {
    name: "Ownership by holder",
  });
  const totals = holderTable.getByRole("row", { name: /Fully diluted total/u });
  await expect(totals.getByRole("cell").nth(0)).toHaveText("100");
  await expect(totals.getByRole("cell").nth(1)).toHaveText("120");
  const editingControls = shared.locator(
    "button, form, input, select, textarea",
  );
  await expect(editingControls).toHaveCount(0);
  const html = (await response?.text()) ?? "";
  const opened = await openResponse;
  expect(opened.headers()["cache-control"]).toContain("no-store");
  const resultPayload = await opened.text();
  expect(html.includes(name), "the document contains only the shell").toBe(
    false,
  );
  for (const value of [
    privateComment,
    "security-initial",
    "engine_version",
    "baseCash",
    recipientGrant,
    scenarioId,
  ]) {
    expect(
      html.includes(value) || resultPayload.includes(value),
      "raw authorization or source data stayed server-side",
    ).toBe(false);
  }
  expect(openAuditsMatch(4), "browser committed both opens").toBe(true);

  const unavailable = "This shared scenario is unavailable.";
  for (const invalid of [
    href + "&requestId=" + randomUUID(),
    href.replace(requestId, "malformed"),
    href.replace(companyId, randomUUID()),
  ]) {
    await page.goto(invalid);
    await expect(shared.getByText(unavailable)).toBeVisible();
    await expect(shared.getByText(name)).toHaveCount(0);
  }

  for (const otherUser of [owner, unrelated]) {
    const otherPage = await browser.newPage({ baseURL: page.url() });
    try {
      await signIn(otherPage, otherUser);
      const equity = otherPage
        .getByRole("navigation", { name: "Workspace navigation" })
        .getByRole("link", { exact: true, name: "Equity" });
      await expect(equity).toBeVisible();
      await otherPage.goto(href);
      await expect(otherPage.getByText(unavailable)).toBeVisible();
      await expect(otherPage.getByText(name)).toHaveCount(0);
      expect(openAuditsMatch(4), "a forwarded link created no open audit").toBe(
        true,
      );
    } finally {
      await otherPage.close();
    }
  }
  expect(openAuditsMatch(4), "denials left no open audit").toBe(true);

  // Age a second, equivalent approval using historical fixture timestamps.
  const expiredId = randomUUID();
  authEnvironment.query(`
    begin;
    insert into opencharter_private.scenario_share_requests (
      company_id, id, scenario_id, owner_id, owner_membership_id,
      owner_membership_updated_at, engine_version, ledger_revision, recipient_id,
      recipient_membership_id, recipient_membership_updated_at, expires_at, created_at
    )
    select company_id, '${expiredId}', scenario_id, owner_id, owner_membership_id,
      owner_membership_updated_at, engine_version, ledger_revision, recipient_id,
      recipient_membership_id, recipient_membership_updated_at,
      now() - interval '1 hour', now() - interval '3 hours'
    from opencharter_private.scenario_share_requests
    where company_id = '${companyId}' and id = '${requestId}';
    insert into opencharter_private.scenario_share_decisions (
      company_id, request_id, decision, actor_id, membership_id,
      membership_updated_at, decided_at
    )
    select company_id, '${expiredId}', decision, actor_id, membership_id,
      membership_updated_at, now() - interval '2 hours'
    from opencharter_private.scenario_share_decisions
    where company_id = '${companyId}' and request_id = '${requestId}' and decision = 'approve';
    commit;
  `);
  await page.goto(href.replace(requestId, expiredId));
  await expect(shared.getByText(unavailable)).toBeVisible();
  await expect(shared.getByText(name)).toHaveCount(0);
  expect(openAuditsMatch(0, expiredId), "expiry prevented an open").toBe(true);

  // Suppress only the target share's open audit in the disposable database.
  const auditFixture = "scenario_audit_" + requestId.replaceAll("-", "");
  authEnvironment.query(`
    create function opencharter_private.${auditFixture}()
    returns trigger language plpgsql as $$ begin return null; end; $$;
    create trigger ${auditFixture} before insert on public.audit_log for each row
    when (new.company_id = '${companyId}' and new.resource_id = '${requestId}'
      and new.action = 'equity.scenario.share.opened')
    execute function opencharter_private.${auditFixture}();
  `);
  await page.goto(href);
  await expect(shared.getByText(unavailable)).toBeVisible();
  await expect(shared.getByText(name)).toHaveCount(0);
  expect(openAuditsMatch(4), "failed audit prevented disclosure").toBe(true);

  authEnvironment.query(`
    alter table public.audit_log disable trigger ${auditFixture};
  `);
  await page.goto(href);
  await expect(shared.getByText(name)).toBeVisible();
  expect(openAuditsMatch(6), "opened before navigating away").toBe(true);

  const documentPage = await browser.newPage({
    baseURL: page.url(),
    storageState: await page.context().storageState(),
  });
  try {
    await documentPage.goto(href);
    await expect(documentPage.getByText(name)).toBeVisible();
    await documentPage.evaluate((selector) => {
      window.addEventListener("pagehide", () => {
        sessionStorage.setItem(
          "shared-result-on-hide",
          document.querySelector(selector) ? "present" : "absent",
        );
      });
      window.addEventListener("pageshow", (event) => {
        if (event.persisted && document.querySelector(selector)) {
          sessionStorage.setItem("shared-result-on-restore", "present");
        }
      });
    }, resultsSelector);
    await documentPage.goto("/inbox");
    expect(openAuditsMatch(8), "opened before leaving the document").toBe(true);
    expect(
      await documentPage.evaluate(() =>
        sessionStorage.getItem("shared-result-on-hide"),
      ),
      "the outgoing document cleared the result before history could retain it",
    ).toBe("absent");

    // Use the workspace shell link to exercise Back in the same document.
    await page.evaluate(() => {
      document.documentElement.dataset.scenarioHistory = "same-document";
    });
    const inbox = page
      .getByRole("navigation", { name: "Workspace navigation" })
      .getByRole("link", { exact: true, name: "Inbox" });
    await inbox.click();
    await expect(page).toHaveURL(/\/inbox$/u);
    await page.goBack();
    await expect(shared.getByText(name)).toBeVisible();
    expect(openAuditsMatch(10), "Back opened the share again").toBe(true);

    await inbox.click();
    await expect(page).toHaveURL(/\/inbox$/u);
    await expect(shared).toHaveCount(0);
    await page.evaluate((selector) => {
      new MutationObserver(() => {
        if (document.querySelector(selector)) {
          document.documentElement.dataset.scenarioRestoredResult = "present";
        }
      }).observe(document.body, { subtree: true, childList: true });
    }, resultsSelector);

    await rpc("revoke_scenario_share", adminToken, adminArgs);
    await page.goBack();
    await expect(page).toHaveURL(href);
    await expect(shared.getByText(unavailable)).toBeVisible();
    await expect(shared.getByText(name)).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute(
      "data-scenario-history",
      "same-document",
    );
    expect(
      await page.locator("html").getAttribute("data-scenario-restored-result"),
    ).toBeNull();

    await documentPage.goBack();
    await expect(documentPage).toHaveURL(href);
    await expect(documentPage.getByText(unavailable)).toBeVisible();
    await expect(documentPage.getByText(name)).toHaveCount(0);
    expect(
      await documentPage.evaluate(() =>
        sessionStorage.getItem("shared-result-on-restore"),
      ),
    ).toBeNull();

    await page.reload();
    await expect(shared.getByText(unavailable)).toBeVisible();
    await expect(shared.getByText(name)).toHaveCount(0);
    expect(openAuditsMatch(10), "revocation prevented further opens").toBe(
      true,
    );
  } finally {
    await documentPage.close();
  }
  expect(
    ledgerFingerprint() === originalLedger,
    "ledger and postings stayed unchanged",
  ).toBe(true);
});
