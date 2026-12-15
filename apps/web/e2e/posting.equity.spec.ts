import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  equityCommandSchema,
  equitySubmissionSha256,
  matchesEquityResponse,
  parseEquityResponse,
  type EquityCommand,
} from "@opencharter/core";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { authBrowserSettings } from "./auth-environment";
import { expect, test, type AuthFixtureUser } from "./auth.fixture";

const workerDeadline = 28_000;
const fixtureIssuance = {
  object_type: "TX_STOCK_ISSUANCE",
  id: "fictional-issuance",
  date: "2026-01-02",
  security_id: "fictional-certificate",
  custom_id: "C-1",
  stakeholder_id: "fictional-holder",
  stock_class_id: "fictional-common",
  share_price: { amount: "1.2300", currency: "USD" },
  quantity: "10.000",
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
    initial_shares_authorized: "100",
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

async function signIn(user?: AuthFixtureUser) {
  try {
    const { api, anonKey } = authBrowserSettings();
    const client = createClient(api, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = user
      ? await client.auth.signInWithPassword({
          email: user.email,
          password: user.password,
        })
      : await client.auth.signInAnonymously();
    if (
      !error &&
      data.session &&
      (user
        ? data.session.user.id === user.id
        : data.session.user.is_anonymous === true)
    ) {
      const actorId = z.uuid().safeParse(data.session.user.id);
      if (actorId.success)
        return { actorId: actorId.data, bearer: data.session.access_token };
    }
  } catch {
    // Keep Auth errors and credentials within the test process.
  }
  throw new Error("Could not start a disposable Equity session.");
}

async function request(
  url: string,
  bearer: string,
  body?: unknown,
  key?: string,
) {
  try {
    const response = await fetch(url, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${bearer}`,
        ...(key ? { apikey: key } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(workerDeadline),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { status: response.status };
    }
    return {
      status: response.status,
      bytes: new Uint8Array(await response.arrayBuffer()),
    };
  } catch {
    throw new Error("A disposable Equity request could not complete.");
  }
}

async function send(command: EquityCommand, bearer: string) {
  const { worker } = authBrowserSettings();
  return request(`${worker}/equity`, bearer, command);
}

async function receipt(command: EquityCommand, bearer: string) {
  const { status, bytes } = await send(command, bearer);
  expect(status, "worker acknowledgement status").toBe(200);
  const result = bytes && parseEquityResponse(bytes);
  if (!result || !matchesEquityResponse(result, command))
    throw new Error("The worker acknowledgement did not match the command.");
  return result;
}

function decode(bytes: Uint8Array | undefined): unknown {
  if (!bytes) return;
  try {
    return JSON.parse(Buffer.from(bytes).toString());
  } catch {
    throw new Error("The disposable Equity response was not valid JSON.");
  }
}

const decisionReceipt = z.object({ decision_id: z.uuid() });

async function importFiles() {
  const directory = "packages/equity/test/fixtures/lumen-labs-ocf";
  return Promise.all(
    (await readdir(directory)).map(async (name) => ({
      name,
      bytes_base64url: (await readFile(join(directory, name))).toString(
        "base64url",
      ),
    })),
  );
}

for (const intent of ["post_native", "import_ocf"] as const) {
  test(`the production worker durably records and posts ${intent}`, async ({
    authEnvironment,
    createCompany,
    createUser,
  }) => {
    test.setTimeout(90_000);
    const { api, anonKey } = authBrowserSettings();
    const companyId = await createCompany("Fictional Worker Equity Company");
    const memberGrant = randomUUID();
    const adminGrant = randomUUID();
    const member = await createUser({
      companyId,
      id: memberGrant,
      role: "member",
      workspaceScopes: ["equity"],
    });
    const admin = await createUser({
      companyId,
      id: adminGrant,
      role: "admin",
      workspaceScopes: [],
    });
    const memberSession = await signIn(member);
    const adminSession = await signIn(admin);
    const query = authEnvironment.query;
    function context(actorId: string, grantId: string) {
      return {
        company_id: companyId,
        actor_id: actorId,
        membership_id: grantId,
        membership_updated_at: query(`
          select to_json(updated_at) #>> '{}'
          from public.memberships where company_id = '${companyId}' and id = '${grantId}';
        `),
        expected_revision: "0",
      };
    }

    const source =
      intent === "post_native"
        ? {
            command: "propose_native" as const,
            intent,
            objects_base64url: Buffer.from(
              JSON.stringify(fixtureObjects),
            ).toString("base64url"),
          }
        : {
            command: "propose_import" as const,
            intent,
            files: await importFiles(),
          };
    const draft = {
      ...context(member.id, memberGrant),
      ...source,
      submission_id: randomUUID(),
      evidence: [],
    };
    async function submission(
      changes: Partial<Pick<typeof draft, "company_id" | "membership_id">> = {},
    ) {
      const input = { ...draft, ...changes };
      return {
        ...input,
        submission_sha256: await equitySubmissionSha256(input),
      };
    }

    if (intent === "post_native") {
      const foreignCompany = await createCompany("Fictional Other Company");
      const wrongCompany = await submission({ company_id: foreignCompany });
      expect(
        (await send(wrongCompany, memberSession.bearer)).status,
        "wrong company",
      ).toBe(403);
      const drifted = await submission({ membership_id: randomUUID() });
      expect(
        (await send(drifted, memberSession.bearer)).status,
        "different grant metadata",
      ).toBe(403);
      const invalid = {
        ...draft,
        intent,
        command: "propose_native" as const,
        objects_base64url: Buffer.from('[{"object_type":"ISSUER"}]').toString(
          "base64url",
        ),
      };
      expect(
        (
          await send(
            {
              ...invalid,
              submission_sha256: await equitySubmissionSha256(invalid),
            },
            memberSession.bearer,
          )
        ).status,
        "invalid OCF contents",
      ).toBe(400);
      expect(
        query(`
          select count(*) from public.equity_proposals where company_id = '${companyId}';
        `),
        "denials wrote no proposals",
      ).toBe("0");
    }

    const proposalCommand = await submission();
    const submitted = await receipt(proposalCommand, memberSession.bearer);
    if (submitted.command === "execute_approved")
      throw new Error("The worker returned an unexpected acknowledgement.");
    const proposal = submitted.receipt;
    const { request_id, review_sha256, batch_sha256 } = proposal;
    expect(
      query(`
        select count(*) = 1 and count(*) filter (where
          id = '${request_id}' and submission_id = '${proposal.submission_id}'
          and proposed_by = '${member.id}' and expected_revision = 0
          and intent = '${intent}' and proposed_at = '${proposal.proposed_at}'::timestamptz
          and encode(batch_sha256, 'hex') = '${batch_sha256}'
          and encode(review_sha256, 'hex') = '${review_sha256}'
        ) = 1 and not exists (
          select 1 from public.ocf_objects where company_id = '${companyId}'
        ) from public.equity_proposals where company_id = '${companyId}';
      `),
      "committed proposal and untouched ledger on a separate connection",
    ).toBe("t");

    const approver = context(admin.id, adminGrant);
    const reviewArgs = {
      p_company_id: companyId,
      p_request_id: request_id,
      p_membership_id: adminGrant,
      p_membership_updated_at: approver.membership_updated_at,
    };
    const review = await request(
      `${api}/rest/v1/rpc/read_pending_equity_proposal`,
      adminSession.bearer,
      {
        ...reviewArgs,
        p_expected_revision: "0",
        p_review_sha256: review_sha256,
      },
      anonKey,
    );
    expect(review.status, "authorized review after proposal commit").toBe(200);
    const reviewed = z
      .object({ request_id: z.uuid(), review_sha256: z.string() })
      .safeParse(decode(review.bytes));
    expect(
      reviewed.success &&
        reviewed.data.request_id === request_id &&
        reviewed.data.review_sha256 === review_sha256,
      "the published proposal matches the persisted review",
    ).toBe(true);

    const decision = await request(
      `${api}/rest/v1/rpc/record_equity_decision`,
      adminSession.bearer,
      { ...reviewArgs, p_review_sha256: review_sha256, p_decision: "approve" },
      anonKey,
    );
    expect(decision.status, "explicit admin approval").toBe(200);
    const decisionBody = decode(decision.bytes);
    const parsedDecision = decisionReceipt.safeParse(decisionBody);
    if (!parsedDecision.success)
      throw new Error("The disposable decision receipt is invalid.");
    const { decision_id } = parsedDecision.data;
    const execution = equityCommandSchema.parse({
      ...approver,
      command: "execute_approved",
      intent,
      request_id,
      decision_id,
      review_sha256,
      batch_sha256,
    });

    let anonymous: Awaited<ReturnType<typeof signIn>> | undefined;
    if (intent === "post_native") {
      const rpc = await request(
        `${api}/rest/v1/rpc/commit_equity_posting`,
        adminSession.bearer,
        {
          ...reviewArgs,
          p_actor_id: admin.id,
          p_decision_id: decision_id,
          p_expected_revision: "0",
          p_intent: intent,
          p_review_sha256: review_sha256,
          p_batch_sha256: batch_sha256,
          p_validated_objects: fixtureObjects,
        },
        anonKey,
      );
      expect(rpc.status, "browser-role direct posting denied").toBe(403);
      anonymous = await signIn();
      const grantId = randomUUID();
      query(`
        insert into public.memberships (id, company_id, user_id, role, workspace_scopes)
        values ('${grantId}', '${companyId}', '${anonymous.actorId}', 'admin', '{}');
      `);
      const anonymousContext = context(anonymous.actorId, grantId);
      const anonymousExecution = { ...execution, ...anonymousContext };
      expect(
        (await send(anonymousExecution, anonymous.bearer)).status,
        "anonymous Auth administrator denied by the worker",
      ).toBe(401);
      expect(
        query(`
          select count(*) from public.equity_postings where company_id = '${companyId}';
        `),
        "denials wrote no postings",
      ).toBe("0");
    }

    const [first, concurrent] = await Promise.all([
      receipt(execution, adminSession.bearer),
      receipt(execution, adminSession.bearer),
    ]);
    const later = await receipt(execution, adminSession.bearer);
    expect(
      JSON.stringify(concurrent) === JSON.stringify(first) &&
        JSON.stringify(later) === JSON.stringify(first),
      "concurrent and later calls return the original acknowledgement",
    ).toBe(true);
    if (first.command !== "execute_approved")
      throw new Error("The worker returned an unexpected acknowledgement.");
    const { posting_id, posted_at } = first.receipt;
    expect(
      query(`
        select count(*) = 1 and count(*) filter (where
          s.id = '${posting_id}' and s.request_id = '${request_id}'
          and s.approval_id = '${decision_id}' and s.ledger_revision = 1
          and s.approved_by = '${admin.id}' and s.posted_at = '${posted_at}'::timestamptz
          and p.objects = (
            select jsonb_agg(o.payload order by o.position) from public.ocf_objects o
            where o.company_id = s.company_id and o.posting_id = s.id
          )
          and (select count(*) from public.audit_log a
            where a.company_id = s.company_id and a.resource_id = s.id
              and a.action = 'equity.posting.committed') = 1
        ) = 1 from public.equity_postings s
        join public.equity_proposals p on p.company_id = s.company_id and p.id = s.request_id
        where s.company_id = '${companyId}';
      `),
      "one committed exact posting and audit on a separate connection",
    ).toBe("t");

    if (anonymous) {
      const nextIssuance = {
        ...fixtureIssuance,
        id: "fictional-next-issuance",
        security_id: "fictional-next-certificate",
        custom_id: "C-2",
      };
      const nextBytes = Buffer.from(JSON.stringify([nextIssuance]));
      const nextProposal = {
        ...context(member.id, memberGrant),
        command: "propose_native" as const,
        intent: "post_native" as const,
        submission_id: randomUUID(),
        expected_revision: "1",
        objects_base64url: nextBytes.toString("base64url"),
        evidence: [],
      };
      const nextDigest = await equitySubmissionSha256(nextProposal);
      await receipt(
        { ...nextProposal, submission_sha256: nextDigest },
        memberSession.bearer,
      );

      const ledgerUrl = `${api}/rest/v1/ocf_objects?select=id&company_id=eq.${companyId}`;
      const authorizedRows = await request(
        ledgerUrl,
        adminSession.bearer,
        undefined,
        anonKey,
      );
      const anonymousRows = await request(
        ledgerUrl,
        anonymous.bearer,
        undefined,
        anonKey,
      );
      expect(
        authorizedRows.status === 200 &&
          z
            .array(z.object({ id: z.uuid() }))
            .length(fixtureObjects.length)
            .safeParse(decode(authorizedRows.bytes)).success,
        "the active admin can read the committed ledger",
      ).toBe(true);
      expect(
        anonymousRows.status === 200 &&
          z.tuple([]).safeParse(decode(anonymousRows.bytes)).success,
        "RLS hides ledger rows from the anonymous Auth admin",
      ).toBe(true);
    }

    query(`
      update public.memberships set role = 'member', workspace_scopes = '{}'
      where company_id = '${companyId}' and id = '${adminGrant}';
    `);
    expect(
      (await send(execution, adminSession.bearer)).status,
      "lost admin grant blocks receipt recovery",
    ).toBe(403);
  });
}
