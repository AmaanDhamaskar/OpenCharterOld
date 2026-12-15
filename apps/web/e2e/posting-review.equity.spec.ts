import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import {
  equitySubmissionSha256,
  matchesEquityResponse,
  parseEquityResponse,
  type EquityCommand,
} from "@opencharter/core";
import { createClient } from "@supabase/supabase-js";
import { authBrowserSettings, localAuthEnvironment } from "./auth-environment";
import {
  expect,
  signIn,
  test as base,
  type AuthFixtureUser,
} from "./auth.fixture";

const reviewPath = "/equity/review";
const fixtureIssuance = {
  object_type: "TX_STOCK_ISSUANCE",
  id: "fictional-issuance",
  date: "2026-01-02",
  security_id: "fictional-certificate",
  custom_id: "C-1",
  stakeholder_id: "fictional-holder",
  stock_class_id: "fictional-common",
  share_price: { amount: "1.2300", currency: "USD" },
  quantity: "9007199254740993.000",
  stock_legend_ids: [],
  security_law_exemptions: [],
};

const fixtureObjects = [
  {
    object_type: "ISSUER",
    id: "fictional-issuer",
    legal_name: "Fictional Issuer",
    formation_date: "2026-01-01",
    country_of_formation: "US",
  },
  {
    object_type: "STOCK_CLASS",
    id: "fictional-common",
    name: "Fictional Common",
    class_type: "COMMON",
    default_id_prefix: "C-",
    initial_shares_authorized: "9007199254741000",
    board_approval_date: "2026-01-01",
    votes_per_share: "1",
    seniority: "1",
  },
  {
    object_type: "STAKEHOLDER",
    id: "fictional-holder",
    name: { legal_name: "Fictional Holder" },
    stakeholder_type: "INSTITUTION",
  },
  fixtureIssuance,
];

type Query = ReturnType<typeof localAuthEnvironment>["query"];
type ProposalFixture = {
  objects: readonly object[];
  evidence: Extract<EquityCommand, { command: "propose_native" }>["evidence"];
};

async function propose(
  query: Query,
  companyId: string,
  member: AuthFixtureUser,
  grant: string,
  fixture: ProposalFixture = { objects: fixtureObjects, evidence: [] },
) {
  try {
    const { api, anonKey, worker } = authBrowserSettings();
    const client = createClient(api, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await client.auth.signInWithPassword({
      email: member.email,
      password: member.password,
    });
    if (error || !data.session || data.session.user.id !== member.id)
      throw new Error("Could not authenticate the member fixture.");
    const draft = {
      command: "propose_native" as const,
      intent: "post_native" as const,
      company_id: companyId,
      actor_id: member.id,
      membership_id: grant,
      membership_updated_at: query(`
        select to_json(updated_at) #>> '{}' from public.memberships
        where company_id = '${companyId}' and id = '${grant}';
      `),
      expected_revision: "0",
      submission_id: randomUUID(),
      evidence: fixture.evidence,
      objects_base64url: Buffer.from(JSON.stringify(fixture.objects)).toString(
        "base64url",
      ),
    };
    const command = {
      ...draft,
      submission_sha256: await equitySubmissionSha256(draft),
    };
    const response = await fetch(new URL("/equity", worker), {
      method: "POST",
      headers: {
        authorization: `Bearer ${data.session.access_token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(command),
      redirect: "error",
      signal: AbortSignal.timeout(28_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("The worker did not accept the member fixture.");
    }
    const result = parseEquityResponse(
      new Uint8Array(await response.arrayBuffer()),
    );
    if (
      result?.command !== "propose_native" ||
      !matchesEquityResponse(result, command)
    )
      throw new Error("The worker proposal receipt did not match.");
    return result.receipt.request_id;
  } catch {
    throw new Error("Could not stage the fictional Equity proposal.");
  }
}

const test = base.extend<{
  company: {
    id: string;
    admin: AuthFixtureUser;
    adminGrant: string;
    member: AuthFixtureUser;
    propose: (fixture?: ProposalFixture) => Promise<string>;
    untouched: () => boolean;
  };
}>({
  company: async ({ authEnvironment, createCompany, createUser }, use) => {
    const id = await createCompany("Fictional Posting Review Company");
    const memberGrant = randomUUID();
    const adminGrant = randomUUID();
    const member = await createUser({
      id: memberGrant,
      companyId: id,
      role: "member",
      workspaceScopes: ["equity"],
    });
    const admin = await createUser({
      id: adminGrant,
      companyId: id,
      role: "admin",
      workspaceScopes: [],
    });
    const { query } = authEnvironment;
    await use({
      id,
      admin,
      adminGrant,
      member,
      propose: (fixture) => propose(query, id, member, memberGrant, fixture),
      untouched: () =>
        query(`
        select not exists (select 1 from public.equity_decisions where company_id = '${id}')
          and not exists (select 1 from public.equity_postings where company_id = '${id}')
          and not exists (select 1 from public.ocf_objects where company_id = '${id}');
      `) === "t",
    });
  },
});

test.describe.configure({ timeout: 90_000 });

async function openRequest(page: Page, requestId: string) {
  await page.goto(reviewPath);
  const request = page.getByRole("button", {
    name: `Review request ${requestId}`,
    exact: true,
  });
  await expect(request).toBeVisible({ timeout: 15_000 });
  await request.focus();
  await page.keyboard.press("Enter");
  const review = page.getByRole("region", { name: "Posting review result" });
  await expect(
    review.getByRole("heading", { name: "Exact posting request" }),
  ).toBeVisible();
  await expect(review).toBeFocused();
  return review;
}

async function decide(page: Page, choice: "approve" | "reject") {
  const option = page.getByRole("radio", {
    name:
      choice === "approve"
        ? "Approve and post ledger revision 1."
        : "Reject and close this request without posting changes.",
    exact: true,
  });
  await option.focus();
  await page.keyboard.press("Space");
  await expect(option).toBeChecked();
  await page.keyboard.press("Tab");
  const confirmation = page.getByRole("button", { name: "Confirm decision" });
  await expect(confirmation).toBeFocused();
  await page.keyboard.press("Enter");
}

test("the review denial omits Equity navigation for a member without Equity scope", async ({
  page,
  createCompany,
  createUser,
}) => {
  const companyId = await createCompany("Fictional Posting Review Company");
  const member = await createUser({
    companyId,
    role: "member",
    workspaceScopes: ["record"],
  });

  await signIn(page, member);
  await page.goto(reviewPath);
  await expect(page.getByText("Administrator access required")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Back to Equity", exact: true }),
  ).toHaveCount(0);
});

test("a scoped member can propose and an admin can review and approve the exact posting by keyboard", async ({
  page,
  company,
  authEnvironment,
}) => {
  const request = await company.propose();
  await signIn(page, company.member);
  await page.goto(reviewPath);
  await expect(page.getByText("Administrator access required")).toBeVisible();
  await expect(page.getByText(request, { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Confirm decision" }),
  ).toHaveCount(0);
  expect(company.untouched()).toBe(true);

  await page.getByRole("link", { name: "Back to Equity", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Equity", exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/sign-in");
  await signIn(page, company.admin);
  const review = await openRequest(page, request);
  await expect(
    review.getByText(company.member.id, { exact: true }),
  ).toBeVisible();
  await expect(
    review.getByText("Prior revision", { exact: false }),
  ).toBeVisible();
  const consequences = review.getByRole("region", {
    name: "Ledger consequences",
  });
  await expect(
    consequences.getByText("9007199254740993", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    review.getByText("Missing instrument evidence", { exact: true }),
  ).toBeVisible();
  await expect(
    review.getByText("Missing corporate consent", { exact: true }),
  ).toBeVisible();
  const object = review.getByText("TX_STOCK_ISSUANCE fictional-issuance", {
    exact: true,
  });
  await object.focus();
  await page.keyboard.press("Enter");
  await expect(review.getByText(/9007199254740993\.000/u)).toBeVisible();

  await expect(
    page.getByRole("radio", { name: /Approve and post/u }),
  ).not.toBeChecked();
  await expect(
    page.getByRole("radio", { name: /Reject and close/u }),
  ).not.toBeChecked();
  expect(company.untouched(), "review reads leave the journals untouched").toBe(
    true,
  );
  const url = new URL(page.url());
  expect(url.pathname + url.search).toBe(reviewPath);
  await decide(page, "approve");
  await expect(
    page.getByText("Posting confirmed. Ledger revision 1.", { exact: true }),
  ).toBeVisible({ timeout: 40_000 });
  expect(
    authEnvironment.query(`
    select count(*) = 1 and count(*) filter (where d.decision = 'approve'
      and p.request_id = '${request}' and p.ledger_revision = 1
      and (select o.payload ->> 'quantity' from public.ocf_objects o
        where o.company_id = p.company_id and o.posting_id = p.id
          and o.ocf_id = 'fictional-issuance') = '9007199254740993.000') = 1
    from public.equity_postings p join public.equity_decisions d
      on d.company_id = p.company_id and d.request_id = p.request_id
    where p.company_id = '${company.id}';
    `),
    "the durable posting matches the displayed exact issuance",
  ).toBe("t");
});

test("an administrator can distinguish transactions that differ only in whitespace and review their evidence", async ({
  page,
  company,
  authEnvironment,
}) => {
  const documentId = randomUUID();
  const earlier = randomUUID();
  const later = randomUUID();
  authEnvironment.query(`
    insert into public.company_keys (company_id, wrapped_key) values (
      '${company.id}', jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
        'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
    );
    insert into public.documents (id, company_id, title, folder, workspace_scope, privileged, created_by)
    values ('${documentId}', '${company.id}', 'Fictional evidence', 'formation', 'equity', false, '${company.admin.id}');
    insert into public.document_versions (
      id, company_id, document_id, version_number, media_type, size_bytes,
      content_sha256, encrypted_payload, created_by
    )
    select id, '${company.id}', '${documentId}', version_number, 'application/pdf', 0, repeat('0', 64),
      jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22)),
      '${company.admin.id}'
    from (values ('${earlier}'::uuid, 1), ('${later}'::uuid, 2)) as fixture(id, version_number);
  `);

  const first = {
    ...fixtureIssuance,
    id: "fictional issuance",
    security_id: "fictional certificate",
    quantity: "2",
  };
  const second = {
    ...first,
    id: "fictional  issuance",
    security_id: "fictional\ncertificate",
    date: "2026-01-03",
    custom_id: "C-2",
    quantity: "3",
  };
  const versions = [
    { transaction: first, instrument: earlier, consent: later },
    { transaction: second, instrument: later, consent: earlier },
  ];
  const request = await company.propose({
    objects: [...fixtureObjects.slice(0, -1), first, second],
    evidence: versions.flatMap(({ transaction, instrument, consent }) =>
      (["instrument", "consent"] as const).map((kind) => ({
        kind,
        transaction_id: transaction.id,
        document_id: documentId,
        document_version_id: kind === "instrument" ? instrument : consent,
      })),
    ),
  });

  await signIn(page, company.admin);
  const review = await openRequest(page, request);
  const proposed = review.getByRole("region", { name: "Proposed OCF objects" });
  const identifiers = [
    "fictional\\u0020issuance",
    "fictional\\u0020\\u0020issuance",
  ];
  await expect(
    proposed.getByRole("list").first().getByRole("listitem"),
  ).toHaveText(identifiers);
  const evidence = review.getByRole("region", { name: "Transaction evidence" });
  const consequences = review.getByRole("region", {
    name: "Ledger consequences",
  });
  const checks = review.getByRole("region", {
    name: "Ledger checks and exceptions",
  });

  for (const [index, links] of versions.entries()) {
    const { transaction, instrument, consent } = links;
    const identifier = identifiers[index]!;
    const summary = proposed.getByText(`TX_STOCK_ISSUANCE ${identifier}`, {
      exact: true,
    });
    await summary.focus();
    await expect(summary).toBeFocused();
    await page.keyboard.press("Enter");
    const exactObject = summary.locator("..").locator("pre");
    await expect(exactObject).toBeVisible();
    expect(JSON.parse((await exactObject.textContent()) ?? "")).toEqual(
      transaction,
    );

    const row = evidence.getByRole("listitem").filter({
      has: page.getByText(identifier, { exact: true }),
    });
    await expect(row).toHaveCount(1);
    const instrumentEntry = row.locator("dl > div").filter({
      hasText: "Instrument",
    });
    const consentEntry = row.locator("dl > div").filter({
      hasText: "Corporate consent",
    });
    await expect(
      instrumentEntry.getByText(instrument, { exact: true }),
    ).toBeVisible();
    await expect(
      consentEntry.getByText(consent, { exact: true }),
    ).toBeVisible();
    await expect(
      consequences.getByText(identifier, { exact: true }),
    ).toBeVisible();
    await expect(
      checks.getByText(identifier, { exact: true }).first(),
    ).toBeVisible();
  }

  await expect(
    consequences
      .getByText("fictional\\u0020certificate", { exact: true })
      .first(),
  ).toBeVisible();
  await expect(
    consequences
      .getByText("fictional\\u000acertificate", { exact: true })
      .first(),
  ).toBeVisible();

  expect(company.untouched()).toBe(true);
  await decide(page, "reject");
  await expect(
    page.getByText("Rejection recorded.", { exact: true }),
  ).toBeVisible({ timeout: 25_000 });
});

test("rejection closes the request without posting it", async ({
  page,
  company,
  authEnvironment,
}) => {
  const request = await company.propose();
  await signIn(page, company.admin);
  await openRequest(page, request);
  await decide(page, "reject");
  await expect(
    page.getByText("Rejection recorded.", { exact: true }),
  ).toBeVisible({ timeout: 25_000 });
  await page.reload();
  await expect(
    page.getByText("No pending posting requests at this revision."),
  ).toBeVisible();
  expect(
    authEnvironment.query(`
    select exists (select 1 from public.equity_decisions where company_id = '${company.id}'
      and request_id = '${request}' and decision = 'reject')
      and not exists (select 1 from public.equity_postings where company_id = '${company.id}')
      and not exists (select 1 from public.ocf_objects where company_id = '${company.id}');
    `),
    "only the rejection was recorded",
  ).toBe("t");
});

test("a displayed proposal becomes unconfirmable when another posting advances the ledger", async ({
  page,
  company,
  authEnvironment,
}) => {
  const staleRequest = await company.propose();
  const currentRequest = await company.propose();
  await signIn(page, company.admin);
  await openRequest(page, staleRequest);

  const current = await page.context().newPage();
  await openRequest(current, currentRequest);
  await decide(current, "approve");
  await expect(
    current.getByText("Posting confirmed. Ledger revision 1.", { exact: true }),
  ).toBeVisible({ timeout: 40_000 });

  await decide(page, "approve");
  await expect(
    page.getByText(/The Equity review is unavailable or has changed/u),
  ).toBeVisible({ timeout: 25_000 });
  expect(
    authEnvironment.query(`
    select not exists (select 1 from public.equity_decisions
      where company_id = '${company.id}' and request_id = '${staleRequest}');
    `),
    "the stale confirmation recorded no decision",
  ).toBe("t");
});

test("a changed administrator grant invalidates the displayed confirmation", async ({
  page,
  company,
  authEnvironment,
}) => {
  const request = await company.propose();
  await signIn(page, company.admin);
  await openRequest(page, request);
  authEnvironment.query(`
    update public.memberships set role = 'member', workspace_scopes = '{equity}'
    where company_id = '${company.id}' and id = '${company.adminGrant}';
  `);
  await decide(page, "approve");
  await expect(
    page.getByText("Equity review access was denied.", { exact: true }),
  ).toBeVisible({ timeout: 25_000 });
  expect(company.untouched()).toBe(true);
});

test("an administrator from another company cannot confirm a previously displayed proposal", async ({
  page,
  company,
  createCompany,
  createUser,
}) => {
  const request = await company.propose();
  await signIn(page, company.admin);
  await openRequest(page, request);
  const otherCompany = await createCompany("Fictional Separate Review Company");
  const outsider = await createUser({
    companyId: otherCompany,
    role: "admin",
    workspaceScopes: [],
  });

  const sessionTab = await page.context().newPage();
  await sessionTab.goto(reviewPath);
  await sessionTab.getByRole("button", { name: "Sign out" }).click();
  await sessionTab.waitForURL("**/sign-in");
  await signIn(sessionTab, outsider);
  await sessionTab.goto(reviewPath);
  await expect(
    sessionTab.getByText("No pending posting requests at this revision."),
  ).toBeVisible();
  await expect(sessionTab.getByText(request, { exact: true })).toHaveCount(0);

  await decide(page, "approve");
  await expect(
    page.getByText("Equity review access was denied.", { exact: true }),
  ).toBeVisible({ timeout: 25_000 });
  expect(company.untouched()).toBe(true);
});

test("a lost acknowledgement is recovered from committed receipts", async ({
  page,
  company,
  authEnvironment,
}) => {
  const request = await company.propose();
  await signIn(page, company.admin);
  await openRequest(page, request);
  let acknowledgementLost = false;
  await page.route(
    "**/equity/review",
    async (route) => {
      try {
        if (route.request().method() !== "POST") {
          await route.continue();
          return;
        }
        const response = await route.fetch({ timeout: 45_000 });
        acknowledgementLost = response.ok();
        await response.dispose();
      } catch {
        acknowledgementLost = false;
      }
      await route.abort().catch(() => undefined);
    },
    { times: 1 },
  );
  await decide(page, "approve");

  await expect(
    page.getByText("Decision unconfirmed.", { exact: true }),
  ).toBeVisible({ timeout: 50_000 });
  expect(
    acknowledgementLost,
    "the browser lost the response after the real server action completed",
  ).toBe(true);
  const checkReceipt = page.getByRole("button", {
    name: "Check recorded outcome",
  });
  await checkReceipt.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText(
      "Recorded approval and posting confirmed. Ledger revision 1.",
      { exact: true },
    ),
  ).toBeVisible({ timeout: 25_000 });
  expect(
    authEnvironment.query(`
    select (select count(*) from public.equity_decisions where company_id = '${company.id}') = 1
      and (select count(*) from public.equity_postings where company_id = '${company.id}') = 1;
    `),
    "receipt recovery leaves one decision and one posting",
  ).toBe("t");
});
