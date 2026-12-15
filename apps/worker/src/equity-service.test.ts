import { readdir, readFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { equitySubmissionSha256, type EquityCommand } from "@opencharter/core";
import {
  computeProposalIdentity,
  type ProposalIdentityInput,
} from "@opencharter/equity/server";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createEquityRoute } from "./equity.ts";
import { createWorkerEquityOptions } from "./worker-equity.ts";

const uuid = (value: number) =>
  "20000000-0000-4000-8000-" + String(value).padStart(12, "0");
const company_id = uuid(1);
const request_id = uuid(2);
const decision_id = uuid(3);
const proposed_at = "2026-12-14T04:00:00.123456+00:00";
const member = {
  company_id,
  actor_id: uuid(4),
  membership_id: uuid(5),
  membership_updated_at: "2026-12-13T04:00:00.123456+00:00",
};
const admin = {
  ...member,
  actor_id: uuid(6),
  membership_id: uuid(7),
};
const submission_id = uuid(8);
const instrument = { document_id: uuid(9), document_version_id: uuid(10) };

const issuer = {
  object_type: "ISSUER",
  id: "fictional-issuer",
  legal_name: "Fictional Issuer",
  formation_date: "2026-01-01",
  country_of_formation: "US",
};
const common = {
  object_type: "STOCK_CLASS",
  id: "fictional-common",
  name: "Fictional Common",
  class_type: "COMMON",
  default_id_prefix: "C-",
  initial_shares_authorized: "100",
  board_approval_date: "2026-01-01",
  votes_per_share: "1",
  seniority: "1",
};
const holder = {
  object_type: "STAKEHOLDER",
  id: "fictional-holder",
  name: { legal_name: "Fictional Holder" },
  stakeholder_type: "INSTITUTION",
};
const issuance = {
  object_type: "TX_STOCK_ISSUANCE",
  id: "fictional-issuance",
  date: "2026-01-02",
  security_id: "fictional-certificate",
  custom_id: "C-1",
  stakeholder_id: holder.id,
  stock_class_id: common.id,
  share_price: { amount: "1.2300", currency: "USD" },
  quantity: "10.000",
  stock_legend_ids: [],
  security_law_exemptions: [],
};
const prior = [issuer, common, holder, issuance];
const next = {
  ...issuance,
  id: "fictional-next-issuance",
  security_id: "fictional-next-certificate",
  custom_id: "C-2",
};
const evidence = [
  { transaction_id: next.id, kind: "instrument" as const, ...instrument },
];

type Native = Extract<EquityCommand, { command: "propose_native" }>;
type Execution = Extract<EquityCommand, { command: "execute_approved" }>;
type PostingReceipt = Omit<Execution, "command"> & {
  posting_id: string;
  ledger_revision: string;
  posted_at: string;
};
type ObjectPayload = ProposalIdentityInput["objects"][number] & {
  id: string;
  object_type: string;
};
type Evidence = Native["evidence"];
type ProposalArgs = {
  p_expected_revision: string;
  p_intent: Execution["intent"];
  p_objects: ObjectPayload[];
  p_evidence: Evidence;
  p_import_context: ProposalIdentityInput["importContext"];
};

function row(
  payload: ObjectPayload,
  revision: string,
  position: number,
  source: "native" | "external" = "native",
) {
  return {
    company_id,
    id: uuid(Number(revision) * 1000 + position),
    ledger_revision: revision,
    position,
    source,
    object_type: payload.object_type,
    ocf_id: payload.id,
    payload,
  };
}

function approved(args: ProposalArgs) {
  const { p_expected_revision: expected_revision, p_intent: intent } = args;
  const digests = computeProposalIdentity({
    companyId: company_id,
    requestId: request_id,
    submissionId: submission_id,
    actorId: member.actor_id,
    membershipId: member.membership_id,
    membershipUpdatedAt: member.membership_updated_at,
    expectedRevision: expected_revision,
    proposedAt: proposed_at,
    intent,
    objects: args.p_objects,
    evidence: args.p_evidence,
    importContext: args.p_import_context,
  });
  if (!digests.ok) throw new Error("Invalid synthetic proposal");
  const source: "native" | "external" =
    intent === "post_native" ? "native" : "external";
  return {
    receipt: {
      ...member,
      request_id,
      submission_id,
      proposed_at,
      intent,
      expected_revision,
      batch_sha256: digests.value.batchSha256,
      review_sha256: digests.value.reviewSha256,
    },
    detail: {
      company_id,
      request_id,
      submission_id,
      proposed_at,
      intent,
      expected_revision,
      batch_sha256: digests.value.batchSha256,
      review_sha256: digests.value.reviewSha256,
      proposed_by: member.actor_id,
      proposer_membership_id: member.membership_id,
      proposer_membership_updated_at: member.membership_updated_at,
      source,
      batch_size: args.p_objects.length,
      objects: args.p_objects,
      evidence_count: args.p_evidence.length,
      evidence: args.p_evidence,
      import_context: args.p_import_context,
      approval: {
        ...admin,
        request_id,
        decision_id,
        intent,
        expected_revision,
        review_sha256: digests.value.reviewSha256,
        decision: "approve",
        decided_at: "2026-12-14T04:01:00.123456+00:00",
      },
    },
  };
}

function token(role: string, index: number) {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 60;
  const signature = Buffer.alloc(32, index).toString("base64url");
  return [encode({ alg: "HS256" }), encode({ role, exp }), signature].join(".");
}

function json(res: ServerResponse, value: unknown, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}

function rows(res: ServerResponse, page: unknown[], total = page.length) {
  res.setHeader(
    "Content-Range",
    page.length ? "0-" + (page.length - 1) + "/" + total : "*/0",
  );
  res.setHeader(
    "Preference-Applied",
    "handling=strict, count=exact, timezone=UTC",
  );
  json(res, page, page.length < total ? 206 : 200);
}

function missing(res: ServerResponse) {
  json(res, { code: "P0002", message: "", details: null, hint: null }, 400);
}

let server: ReturnType<typeof createServer>;
let origin: string;
let memberToken: string;
let adminToken: string;
let ledger: ReturnType<typeof row>[];
let calls: string[];
let writes: ObjectPayload[][];
let proposal: ReturnType<typeof approved> | undefined;
let posting: PostingReceipt | undefined;
let allowExecution: boolean;
let badEvidence: boolean;
let badRead: boolean;
let loseAcknowledgement: boolean;
let badReceipt: boolean;
let revokeAt: number;
let env: NodeJS.ProcessEnv;
let route: ReturnType<typeof createEquityRoute>;

beforeEach(async () => {
  ledger = prior.map((payload, index) => row(payload, "1", index + 1));
  calls = [];
  writes = [];
  proposal = undefined;
  posting = undefined;
  allowExecution = true;
  badEvidence = false;
  badRead = false;
  loseAcknowledgement = false;
  badReceipt = false;
  revokeAt = Infinity;
  let membershipReads = 0;
  memberToken = token("authenticated", 1);
  adminToken = token("authenticated", 2);

  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", origin);
    if (url.pathname === "/equity") return route(req, res);

    const operation = url.pathname.split("/").at(-1) ?? "";
    calls.push(operation);
    const isAdmin = req.headers.authorization === "Bearer " + adminToken;
    const actor = isAdmin ? admin : member;
    if (operation === "user")
      return json(res, { id: actor.actor_id, is_anonymous: false });
    if (operation === "memberships")
      return rows(res, [
        {
          company_id,
          user_id: actor.actor_id,
          id: actor.membership_id,
          updated_at:
            ++membershipReads < revokeAt
              ? actor.membership_updated_at
              : proposed_at,
          role: isAdmin ? "admin" : "member",
          workspace_scopes: ["equity"],
        },
      ]);
    if (operation === "ocf_objects") {
      if (url.searchParams.get("limit") !== "1") return rows(res, ledger);
      const last = ledger.at(-1);
      return rows(
        res,
        last
          ? [
              {
                company_id,
                id: last.id,
                ledger_revision: last.ledger_revision,
                position: last.position,
              },
            ]
          : [],
        ledger.length,
      );
    }

    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const args = JSON.parse(Buffer.concat(chunks).toString());
    if (operation === "read_posted_equity_evidence")
      return json(res, {
        ...actor,
        items: badEvidence
          ? []
          : (args.p_transaction_row_ids as string[]).map((id) => ({
              transaction_row_id: id,
              instrument,
              consent: null,
            })),
      });
    if (operation === "record_equity_proposal") {
      proposal ??= approved(args);
      res.setHeader("Content-Range", "0-0/*");
      return json(res, proposal.receipt);
    }
    if (operation === "read_approved_equity_proposal") {
      if (!allowExecution || !proposal || posting) return missing(res);
      res.setHeader("Content-Range", "0-0/*");
      return json(
        res,
        badRead ? { ...proposal.detail, objects: [issuer] } : proposal.detail,
      );
    }
    if (operation === "commit_equity_posting") {
      const objects: ObjectPayload[] | undefined = args.p_validated_objects;
      if (!objects) calls.push("recover");
      if (objects && !posting && proposal && allowExecution) {
        const { approval, batch_sha256, source } = proposal.detail;
        writes.push(objects);
        const ledger_revision = String(BigInt(approval.expected_revision) + 1n);
        posting = {
          ...admin,
          request_id,
          decision_id,
          intent: approval.intent,
          expected_revision: approval.expected_revision,
          review_sha256: approval.review_sha256,
          batch_sha256,
          ledger_revision,
          posting_id: uuid(11),
          posted_at: "2026-12-14T04:02:00.123456+00:00",
        };
        ledger.push(
          ...objects.map((payload, index) =>
            row(payload, ledger_revision, index + 1, source),
          ),
        );
        if (loseAcknowledgement) return res.destroy();
      }
      if (!posting) return missing(res);
      res.setHeader("Content-Range", "0-0/*");
      return json(
        res,
        badReceipt ? { ...posting, ledger_revision: "7" } : posting,
      );
    }
    return json(res, {}, 404);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("No test address");
  origin = "http://127.0.0.1:" + address.port;
  env = {
    WORKER_EQUITY_POSTING_ENABLED: "1",
    NEXT_PUBLIC_SUPABASE_URL: origin,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: token("anon", 3),
    SUPABASE_SERVICE_ROLE_KEY: token("service_role", 4),
  };
  route = createEquityRoute(createWorkerEquityOptions(env));
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function native(
  objects: unknown = [next],
  changes: Partial<Omit<Native, "submission_sha256">> = {},
): Promise<Native> {
  const frame = Buffer.from(JSON.stringify(objects)).toString("base64url");
  const command = {
    ...member,
    command: "propose_native" as const,
    intent: "post_native" as const,
    expected_revision: "1",
    submission_id,
    objects_base64url: frame,
    evidence,
    ...changes,
  };
  return {
    ...command,
    submission_sha256: await equitySubmissionSha256(command),
  };
}

function execute(args: Partial<ProposalArgs> = {}): Execution {
  proposal = approved({
    p_expected_revision: "1",
    p_intent: "post_native",
    p_objects: [next],
    p_evidence: evidence,
    p_import_context: null,
    ...args,
  });
  return executionCommand(proposal.detail);
}

function executionCommand(
  detail: ReturnType<typeof approved>["detail"],
): Execution {
  return {
    ...admin,
    command: "execute_approved",
    request_id,
    decision_id,
    expected_revision: detail.expected_revision,
    intent: detail.intent,
    batch_sha256: detail.batch_sha256,
    review_sha256: detail.review_sha256,
  };
}

function send(command: EquityCommand, bearer = memberToken) {
  return fetch(origin + "/equity", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + bearer,
    },
    body: JSON.stringify(command),
  });
}

it("records the same reviewed native proposal on duplicate delivery without posting", async () => {
  const command = await native();
  const first = await send(command);
  const duplicate = await send(command);
  expect(first.status).toBe(200);
  expect(duplicate.status).toBe(200);
  const review = await first.json();
  expect(await duplicate.json()).toEqual(review);
  expect(review).toEqual({
    command: "propose_native",
    submission_sha256: command.submission_sha256,
    receipt: proposal?.receipt,
  });
  expect(proposal?.detail).toMatchObject({
    objects: [next],
    evidence,
    source: "native",
  });
  expect(calls.indexOf("read_posted_equity_evidence")).toBeLessThan(
    calls.indexOf("record_equity_proposal"),
  );
  expect(calls).not.toContain("commit_equity_posting");
});

it("prepares and posts an approved OCF import with the exact manifest and batch", async () => {
  ledger = [];
  const directory = new URL(
    "../../../packages/equity/test/fixtures/lumen-labs-ocf/",
    import.meta.url,
  );
  const files = await Promise.all(
    (await readdir(directory)).map(async (name) => ({
      name,
      bytes_base64url: (await readFile(new URL(name, directory))).toString(
        "base64url",
      ),
    })),
  );
  const command = {
    ...member,
    command: "propose_import" as const,
    intent: "import_ocf" as const,
    expected_revision: "0",
    submission_id,
    files,
    evidence: [],
  };
  const response = await send({
    ...command,
    submission_sha256: await equitySubmissionSha256(command),
  });
  expect(response.status).toBe(200);
  expect(proposal?.detail).toMatchObject({
    source: "external",
    import_context: {
      issuer_id: "lumen-issuer",
      generated_at: "2026-01-01T09:30:00.012300-05:00",
    },
  });
  expect(writes).toEqual([]);
  if (!proposal) throw new Error("Expected a recorded import proposal");
  const executed = await send(executionCommand(proposal.detail), adminToken);
  expect(executed.status).toBe(200);
  expect(writes).toEqual([proposal.detail.objects]);
});

it("rejects malformed bytes, invalid official objects, unresolved references and stale snapshots", async () => {
  const submitted = [
    await native(undefined, {
      objects_base64url: Buffer.from('[{"id":').toString("base64url"),
    }),
    await native([{ id: next.id, object_type: next.object_type }]),
    await native([{ ...next, stakeholder_id: "missing-holder" }]),
    await native(undefined, { expected_revision: "0" }),
  ];
  const statuses: number[] = [];
  for (const command of submitted) statuses.push((await send(command)).status);
  expect(statuses).toEqual([400, 400, 400, 409]);
  expect(calls).not.toContain("record_equity_proposal");
});

it("fails closed when posted evidence is incomplete or authority changes before recording", async () => {
  const command = await native();
  badEvidence = true;
  expect((await send(command)).status).toBe(503);
  badEvidence = false;
  expect(calls.filter((call) => call === "memberships")).toHaveLength(2);
  revokeAt = 7;
  expect((await send(command)).status).toBe(403);
  expect(calls).not.toContain("record_equity_proposal");
});

it("rejects execution without the exact grant, decision and approved input", async () => {
  const command = execute();
  expect((await send(command)).status).toBe(403);
  expect(
    (await send({ ...command, company_id: uuid(80) }, adminToken)).status,
  ).toBe(403);
  allowExecution = false;
  expect((await send(command, adminToken)).status).toBe(404);
  allowExecution = true;
  expect(
    (await send({ ...command, decision_id: uuid(81) }, adminToken)).status,
  ).toBe(503);
  badRead = true;
  expect((await send(command, adminToken)).status).toBe(503);
  expect(writes).toEqual([]);
  const commitCalls = calls.filter((call) => call === "commit_equity_posting");
  expect(commitCalls).toEqual(["commit_equity_posting"]);
});

it("revalidates approved payloads and the history and evidence before any posting", async () => {
  const invalid = execute({
    p_objects: [{ ...next, stock_class_id: "missing-class" }],
  });
  expect((await send(invalid, adminToken)).status).toBe(409);

  const command = execute();
  badEvidence = true;
  expect((await send(command, adminToken)).status).toBe(503);
  badEvidence = false;
  ledger.push(row({ ...holder, id: "new-holder" }, "2", 1));
  expect((await send(command, adminToken)).status).toBe(409);
  expect(writes).toEqual([]);
});

it("blocks posting if the approving grant changes after validation", async () => {
  const command = execute();
  revokeAt = 7;
  expect((await send(command, adminToken)).status).toBe(403);
  expect(writes).toEqual([]);
  expect(calls).not.toContain("commit_equity_posting");
});

it("posts the same approved batch once across concurrent and later delivery", async () => {
  const command = execute();
  const responses = await Promise.all([
    send(command, adminToken),
    send(command, adminToken),
  ]);
  for (const response of responses) {
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      command: "execute_approved",
      receipt: posting,
    });
  }
  ledger.push(row({ ...holder, id: "later-holder" }, "3", 1));
  const recovered = await send(command, adminToken);
  expect(recovered.status).toBe(200);
  expect(await recovered.json()).toMatchObject({
    receipt: { ledger_revision: "2" },
  });
  expect(writes).toEqual([[next]]);
  expect(calls).toContain("recover");
});

it("recovers a lost acknowledgement and rejects a malformed recovery receipt", async () => {
  const command = execute();
  loseAcknowledgement = true;
  const response = await send(command, adminToken);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    receipt: { ledger_revision: "2" },
  });
  expect(calls).toContain("recover");
  badReceipt = true;
  const malformed = await send(command, adminToken);
  expect(malformed.status).toBe(503);
  expect(await malformed.text()).toBe("");
  expect(writes).toEqual([[next]]);
});

it.each([
  { WORKER_EQUITY_POSTING_ENABLED: undefined },
  { WORKER_EQUITY_POSTING_ENABLED: "true" },
  { SUPABASE_SERVICE_ROLE_KEY: undefined },
  { SUPABASE_SERVICE_ROLE_KEY: "malformed" },
  { NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined },
])("keeps posting handlers disabled with %j", async (overrides) => {
  const options = createWorkerEquityOptions({ ...env, ...overrides });
  route = createEquityRoute(options);
  const reply = await send(await native());
  expect(reply.status).toBe(503);
  expect(await reply.text()).toBe("");
  expect(calls.every((call) => call === "user" || call === "memberships")).toBe(
    true,
  );
});
