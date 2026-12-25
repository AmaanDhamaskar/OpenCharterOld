import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { SCENARIO_ENGINE_VERSION } from "@opencharter/equity/server";
import { expect, signIn, test } from "./auth.fixture";

const library = "/equity/simulator/saved";
const sharing = "/equity/sharing";
const name = "Fictional read-only financing";
const unavailable = "This shared scenario is unavailable.";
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

async function findShare(page: Page, requestId: string) {
  await page.goto(sharing);
  await page.getByLabel("Share request ID").fill(requestId);
  await page.getByRole("button", { name: "Check share status" }).click();
}

async function confirm(page: Page, button: string) {
  const form = page.getByRole("form", { name: button, exact: true });
  await form.getByRole("checkbox").check();
  await form.getByRole("button", { name: button, exact: true }).click();
}

test("separate sessions request, approve, open and revoke an exact snapshot", async ({
  authEnvironment,
  baseURL,
  browser,
  createCompany,
  createUser,
  page: ownerPage,
}) => {
  test.setTimeout(120_000);
  const companyId = await createCompany("Fictional Share Management");
  const owner = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["equity"],
  });
  const approver = await createUser({
    companyId,
    role: "admin",
    workspaceScopes: [],
  });
  const recipient = await createUser({
    companyId,
    role: "finance",
    workspaceScopes: ["equity"],
  });
  const query = authEnvironment.query;
  const snapshot = randomUUID();
  const sameTitle = randomUUID();

  // Two immutable copies share a title and revision but yield different results.
  for (const [id, baseCash] of [
    [snapshot, "10"],
    [sameTitle, "70"],
  ]) {
    const terms = JSON.stringify({
      ...envelope,
      inputs: {
        ...envelope.inputs,
        financing: {
          ...envelope.inputs.financing,
          round: { ...envelope.inputs.financing.round, baseCash },
        },
      },
    });
    query(`
      insert into public.scenarios (
        company_id, id, owner_id, owner_membership_id, owner_membership_updated_at,
        submission_id, name, ledger_revision, envelope
      )
      select company_id, '${id}', user_id, memberships.id, updated_at,
        '${randomUUID()}', '${name}', 0, '${terms}'::jsonb
      from public.memberships where company_id = '${companyId}'
        and user_id = '${owner.id}';
    `);
  }

  function ledgerFingerprint() {
    return query(`
      select sha256(convert_to(jsonb_build_array(
        (select jsonb_agg(p order by p.ledger_revision) from public.equity_postings p
          where p.company_id = '${companyId}'),
        (select jsonb_agg(o order by o.ledger_revision, o.position) from public.ocf_objects o
          where o.company_id = '${companyId}')
      )::text, 'UTF8'));
    `);
  }
  const ledger = ledgerFingerprint();
  if (!baseURL) throw new Error("Missing disposable browser origin.");
  const adminPage = await browser.newPage({ baseURL });
  const recipientPage = await browser.newPage({ baseURL });
  await ownerPage
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"]);

  async function prepareRequest(id: string, reference: string) {
    await ownerPage.goto(library + "?id=" + id);
    const form = ownerPage.getByRole("form", { name: "Prepare share request" });
    await form.getByLabel("Recipient reference").fill(reference);
    await form
      .getByLabel("Expiry (UTC)")
      .fill(new Date(Date.now() + 3_600_000).toISOString());
    await form.getByRole("button", { name: "Review share request" }).click();
    const confirmation = ownerPage.getByRole("form", {
      name: "Confirm share request",
    });
    await expect(confirmation.getByText(id, { exact: true })).toBeVisible();
    await expect(
      confirmation.getByText(recipient.id, { exact: true }),
    ).toBeVisible();
  }

  try {
    await Promise.all([
      signIn(ownerPage, owner),
      signIn(adminPage, approver),
      signIn(recipientPage, recipient),
    ]);
    await recipientPage.goto("/equity");
    const shareLink = recipientPage.getByRole("link", {
      name: "Scenario sharing",
    });
    await expect(shareLink).toHaveAttribute("href", sharing);
    await expect(
      recipientPage
        .getByRole("navigation", { name: "Equity sections" })
        .getByRole("link"),
    ).toHaveText([
      "Plans and grants",
      "Open timeline",
      "Equity findings",
      "Open vault",
      "Equity downloads",
      "Scenario sharing",
    ]);
    await shareLink.press("Enter");
    await expect(recipientPage).toHaveURL(sharing);
    const ref = recipientPage.getByRole("textbox", {
      name: /Your recipient reference/u,
    });
    await expect(ref).toHaveValue(/"membershipUpdatedAt":/u);
    const reference = await ref.inputValue();

    // Drop one server action response after the real browser request completes.
    await ownerPage.addInitScript((path) => {
      const browserFetch = window.fetch.bind(window);
      window.fetch = async (...args) => {
        const response = await browserFetch(...args);
        if (
          window.location.pathname === path &&
          args[1]?.method === "POST" &&
          document.documentElement.dataset.loseShareReceipt === "yes"
        ) {
          delete document.documentElement.dataset.loseShareReceipt;
          await response.arrayBuffer();
          throw new Error("Fictional browser lost the share response.");
        }
        return response;
      };
    }, library);
    await prepareRequest(snapshot, reference);
    expect(
      query(`
        select count(*) from opencharter_private.scenario_share_requests
        where company_id = '${companyId}';
      `),
    ).toBe("0");

    await ownerPage.evaluate(() => {
      document.documentElement.dataset.loseShareReceipt = "yes";
    });
    await confirm(ownerPage, "Confirm share request");
    await expect(ownerPage.getByText(/The outcome is unknown/u)).toBeVisible();
    expect(
      query(`
        select count(*) from opencharter_private.scenario_share_requests
        where company_id = '${companyId}' and scenario_id = '${snapshot}';
      `),
    ).toBe("1");
    await ownerPage.getByRole("button", { name: "Check receipt" }).click();
    await expect(
      ownerPage.getByText("The matching receipt was verified."),
    ).toBeVisible();
    await expect(
      ownerPage.getByText("Awaiting administrator approval."),
    ).toBeVisible();

    const requestId = await ownerPage
      .getByLabel("Verified request ID")
      .inputValue();
    expect(/^[0-9a-f-]{36}$/u.test(requestId)).toBe(true);
    const href = `/equity/shared?companyId=${companyId}&requestId=${requestId}`;
    await recipientPage.goto(href);
    await expect(recipientPage.getByText(unavailable)).toBeVisible();

    await findShare(adminPage, requestId);
    await adminPage.getByRole("button", { name: "Review approval" }).click();
    const approval = adminPage.getByRole("form", {
      name: "Approve read-only access",
    });
    await expect(approval.getByText(snapshot, { exact: true })).toBeVisible();
    await expect(approval.getByText(sameTitle, { exact: true })).toHaveCount(0);
    await confirm(adminPage, "Approve read-only access");
    await expect(
      adminPage.getByText("Approved and eligible to open."),
    ).toBeVisible();

    await findShare(ownerPage, requestId);
    await ownerPage.getByRole("button", { name: "Copy approved link" }).click();
    await expect(ownerPage.getByText("Approved link copied.")).toBeVisible();
    const copied = await ownerPage.evaluate(() =>
      navigator.clipboard.readText(),
    );
    expect(copied).toBe(new URL(href, baseURL).href);

    await recipientPage.goto(copied);
    const shared = recipientPage.getByRole("region", {
      name: "Shared scenario",
      exact: true,
    });
    await expect(shared.getByText(name)).toBeVisible();
    const totals = shared
      .getByRole("table", { name: "Ownership by holder" })
      .getByRole("row", { name: /Fully diluted total/u });
    await expect(totals.getByRole("cell").nth(1)).toHaveText("110");
    await expect(
      shared.locator("button, form, input, select, textarea"),
    ).toHaveCount(0);
    await recipientPage.goto(library + "?id=" + snapshot + "&edit=duplicate");
    await expect(
      recipientPage.getByText(/requested private scenarios are unavailable/u),
    ).toBeVisible();
    await adminPage.goto(copied);
    await expect(adminPage.getByText(unavailable)).toBeVisible();

    await ownerPage.getByRole("button", { name: "Review revocation" }).click();
    await confirm(ownerPage, "Revoke access permanently");
    await expect(ownerPage.getByText("Revoked permanently.")).toBeVisible();
    await expect(
      ownerPage.getByText("Approved and eligible to open."),
    ).toHaveCount(0);
    const approvedLink = ownerPage.getByLabel("Approved recipient link");
    await expect(approvedLink).toHaveCount(0);
    await recipientPage.goto(copied);
    await expect(recipientPage.getByText(unavailable)).toBeVisible();

    // Seed expired receipts directly to keep the browser test deterministic.
    const expiredPending = randomUUID();
    const expiredApproved = randomUUID();
    query(`
      insert into opencharter_private.scenario_share_requests (
        company_id, id, scenario_id, owner_id, owner_membership_id,
        owner_membership_updated_at, engine_version, ledger_revision,
        recipient_id, recipient_membership_id, recipient_membership_updated_at,
        created_at, expires_at
      )
      select s.company_id, fixture.id, s.id, s.owner_id, s.owner_membership_id,
        s.owner_membership_updated_at, s.envelope ->> 'engine_version', s.ledger_revision,
        m.user_id, m.id, m.updated_at, s.created_at, statement_timestamp()
      from public.scenarios s
      join public.memberships m on m.company_id = s.company_id
      cross join (values ('${expiredPending}'::uuid), ('${expiredApproved}'::uuid)) as fixture(id)
      where s.company_id = '${companyId}' and s.id = '${snapshot}'
        and m.user_id = '${recipient.id}';

      insert into opencharter_private.scenario_share_decisions (
        company_id, request_id, decision, actor_id, membership_id,
        membership_updated_at, decided_at
      )
      select r.company_id, r.id, 'approve', m.user_id, m.id, m.updated_at, r.created_at
      from opencharter_private.scenario_share_requests r
      join public.memberships m on m.company_id = r.company_id
      where r.company_id = '${companyId}' and r.id = '${expiredApproved}'
        and m.user_id = '${approver.id}';
    `);

    for (const expired of [expiredPending, expiredApproved]) {
      await findShare(adminPage, expired);
      const receipt = adminPage.getByRole("region", { name: "Share receipt" });
      const status = receipt.getByText("Expired.", { exact: true });
      await expect(status).toBeVisible();
      await expect(
        receipt.getByRole("button", { name: "Review approval" }),
      ).toHaveCount(0);
      await expect(
        receipt.getByRole("button", { name: "Copy approved link" }),
      ).toHaveCount(0);
    }

    await recipientPage.goto(
      `/equity/shared?companyId=${companyId}&requestId=${expiredApproved}`,
    );
    await expect(recipientPage.getByText(unavailable)).toBeVisible();

    // Change a live grant after the admin sees the second exact confirmation.
    await prepareRequest(sameTitle, reference);
    await confirm(ownerPage, "Confirm share request");
    await expect(
      ownerPage.getByText("Awaiting administrator approval."),
    ).toBeVisible();
    const stale = await ownerPage
      .getByLabel("Verified request ID")
      .inputValue();
    expect(/^[0-9a-f-]{36}$/u.test(stale)).toBe(true);
    await findShare(adminPage, stale);
    await adminPage.getByRole("button", { name: "Review approval" }).click();
    await expect(approval.getByText(sameTitle, { exact: true })).toBeVisible();
    query(`
      update public.memberships set workspace_scopes = '{}'
      where company_id = '${companyId}' and user_id = '${recipient.id}';
    `);
    await confirm(adminPage, "Approve read-only access");
    await expect(
      adminPage.getByText(
        /The outcome is unknown|This scenario share is unavailable/u,
      ),
    ).toBeVisible();

    const audit = (action: string, actorId: string) =>
      query(`
        select count(*) from public.audit_log
        where company_id = '${companyId}' and resource_id = '${requestId}'
          and created_by = '${actorId}' and action = 'equity.scenario.share.${action}'
          and details = '{}';
      `);
    expect(audit("requested", owner.id)).toBe("1");
    expect(Number(audit("reviewed", approver.id))).toBeGreaterThanOrEqual(2);
    expect(audit("approved", approver.id)).toBe("1");
    expect(audit("opened", recipient.id)).toBe("2");
    expect(audit("revoked", owner.id)).toBe("1");
    expect(
      query(`
        select count(*) from opencharter_private.scenario_share_decisions
        where company_id = '${companyId}' and request_id = '${stale}';
      `),
    ).toBe("0");
    expect(ledgerFingerprint() === ledger).toBe(true);
  } finally {
    await adminPage.close();
    await recipientPage.close();
  }
});
