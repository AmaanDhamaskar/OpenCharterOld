import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { fileURLToPath } from "node:url";
import { equitySubmissionSha256, type EquityCommand } from "@opencharter/core";
import {
  computeProposalIdentity,
  PROPOSAL_JSON_MAX_BYTES,
  type ProposalIdentityInput,
} from "@opencharter/equity/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EquityGrant } from "./equity-auth.ts";
import { createSupabaseEquityRpc } from "./equity-rpc.ts";

const uuid = (index: number) =>
  `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const company_id = uuid(1);
const request_id = uuid(2);
const submission_id = uuid(3);
const decision_id = uuid(4);
const expected_revision = "9007199254740993";
const proposed_at = "2026-12-14T01:02:03.456789+00:00";
const intent = "post_native" as const;

function syntheticToken(
  role: string,
  byte = 1,
  claims: { exp?: number; is_anonymous?: unknown } = {},
) {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 60;
  return `${encode({ alg: "HS256" })}.${encode({ role, exp, ...claims })}.${Buffer.alloc(32, byte).toString("base64url")}`;
}

const service = syntheticToken("service_role");
const anon = syntheticToken("anon");
function grant(role: "admin" | "member", index: number): EquityGrant {
  return {
    company_id,
    actor_id: uuid(index),
    membership_id: uuid(index + 1),
    membership_updated_at: `2026-12-14T01:02:03.00000${index}+00:00`,
    role,
    workspace_scopes: ["equity"],
    accessToken: syntheticToken("authenticated", index),
  };
}

let proposer: EquityGrant;
let admin: EquityGrant;
const objects: ProposalIdentityInput["objects"] = [
  {
    object_type: "TX_STOCK_ISSUANCE",
    id: "fictional-issuance",
    date: "2026-12-14",
    security_id: "fictional-security",
    custom_id: "fictional-certificate",
    stakeholder_id: "fictional-holder",
    stock_class_id: "fictional-common",
    share_price: { amount: "1.2300", currency: "USD" },
    quantity: "9007199254740993.1250",
    stock_legend_ids: [],
    security_law_exemptions: [],
  },
  {
    object_type: "STAKEHOLDER",
    id: "fictional-holder",
    stakeholder_type: "INSTITUTION",
    name: { legal_name: "Fictional Demo Holder" },
  },
];
const evidence = [
  {
    transaction_id: "fictional-issuance",
    kind: "instrument" as const,
    document_id: uuid(9),
    document_version_id: uuid(10),
  },
  {
    transaction_id: "fictional-issuance",
    kind: "consent" as const,
    document_id: uuid(11),
    document_version_id: uuid(12),
  },
];
const frame = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

function identity({
  actor_id,
  membership_id,
  membership_updated_at,
}: EquityGrant) {
  return {
    company_id,
    actor_id,
    membership_id,
    membership_updated_at,
    intent,
    expected_revision,
  };
}

function receipts(inputs = { objects, evidence, importContext: null }) {
  const result = computeProposalIdentity({
    companyId: company_id,
    requestId: request_id,
    submissionId: submission_id,
    actorId: proposer.actor_id,
    membershipId: proposer.membership_id,
    membershipUpdatedAt: proposer.membership_updated_at,
    proposedAt: proposed_at,
    intent,
    expectedRevision: expected_revision,
    ...inputs,
  });
  if (!result.ok) throw new Error("Invalid synthetic proposal fixture");
  const digests = {
    batch_sha256: result.value.batchSha256,
    review_sha256: result.value.reviewSha256,
  };
  const proposal = {
    ...identity(proposer),
    request_id,
    submission_id,
    proposed_at,
    ...digests,
  };
  const approval = {
    ...identity(admin),
    request_id,
    decision_id,
    review_sha256: digests.review_sha256,
  };
  const execution = { ...approval, batch_sha256: digests.batch_sha256 };
  return {
    proposal,
    command: { ...execution, command: "execute_approved" as const },
    approved: {
      company_id,
      intent,
      expected_revision,
      request_id,
      submission_id,
      proposed_at,
      ...digests,
      proposed_by: proposer.actor_id,
      proposer_membership_id: proposer.membership_id,
      proposer_membership_updated_at: proposer.membership_updated_at,
      source: "native",
      batch_size: objects.length,
      objects: inputs.objects,
      evidence: inputs.evidence,
      evidence_count: inputs.evidence.length,
      import_context: inputs.importContext,
      approval: {
        ...approval,
        decision: "approve",
        decided_at: "2026-12-14T01:02:04.000007+00:00",
      },
    },
    posting: {
      ...execution,
      posting_id: uuid(13),
      ledger_revision: "9007199254740994",
      posted_at: "2026-12-14T01:02:05.000001+00:00",
    },
  };
}

type NativeCommand = Extract<EquityCommand, { command: "propose_native" }>;
async function native(
  changes: Partial<Omit<NativeCommand, "submission_sha256">> = {},
) {
  const input = {
    ...identity(proposer),
    command: "propose_native" as const,
    submission_id,
    objects_base64url: frame(objects),
    evidence,
    ...changes,
  };
  return { ...input, submission_sha256: await equitySubmissionSha256(input) };
}

function send(res: ServerResponse, value: unknown, status = 200) {
  res
    .writeHead(status, { "Content-Type": "application/json; charset=utf-8" })
    .end(`\n${JSON.stringify(value, null, 1)}\n`);
}

function sendScalar(
  res: ServerResponse,
  value: unknown,
  preferences?: readonly string[],
) {
  const body = JSON.stringify(value);
  if (preferences) res.setHeader("Preference-Applied", preferences);
  res
    .writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
      "Content-Range": "0-0/*",
    })
    .end(body);
}

function sqlError(res: ServerResponse, status: number, code: string) {
  send(
    res,
    {
      code,
      message: service,
      details: proposer.accessToken,
      hint: "Fictional private upstream data",
    },
    status,
  );
}

let requests: {
  url: URL;
  method: string | undefined;
  headers: IncomingMessage["headers"];
  body: string;
}[];
let upstream: (res: ServerResponse) => void;
let current: (caller: EquityGrant) => EquityGrant;
let authStatus: number;
let signal: AbortSignal;
let config: NodeJS.ProcessEnv;
let server: ReturnType<typeof createServer>;

function adapter(timeout?: number) {
  const created = createSupabaseEquityRpc(config, timeout);
  if (!created) throw new Error("Synthetic configuration rejected");
  return created;
}

function unwrap<T>(
  result: { ok: true; data: T } | { ok: false; error: string },
) {
  if (!result.ok) throw new Error(`Unexpected synthetic error ${result.error}`);
  return result.data;
}

function privileged() {
  return requests.filter(({ url }) => url.pathname.startsWith("/rest/v1/rpc/"));
}

beforeEach(async () => {
  proposer = grant("member", 5);
  admin = grant("admin", 7);
  requests = [];
  current = (caller) => caller;
  signal = new AbortController().signal;
  authStatus = 200;
  upstream = (res) => send(res, receipts().proposal);
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({
      url,
      method: req.method,
      headers: req.headers,
      body: Buffer.concat(chunks).toString(),
    });
    const caller =
      req.headers.authorization === `Bearer ${admin.accessToken}`
        ? admin
        : proposer;
    if (url.pathname === "/auth/v1/user")
      return send(
        res,
        { id: caller.actor_id, is_anonymous: false },
        authStatus,
      );
    if (url.pathname === "/rest/v1/memberships") {
      const membership = current(caller);
      return send(res, [
        {
          company_id: membership.company_id,
          user_id: membership.actor_id,
          id: membership.membership_id,
          updated_at: membership.membership_updated_at,
          role: membership.role,
          workspace_scopes: membership.workspace_scopes,
        },
      ]);
    }
    upstream(res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing synthetic server address");
  config = {
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${address.port}`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anon,
    SUPABASE_SERVICE_ROLE_KEY: service,
  };
});

afterEach(async () => {
  if (!server) return;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("worker Equity proposal RPC", () => {
  it("records the verified native batch and evidence under the separate proposer grant", async () => {
    const rpc = adapter();
    const command = await native();
    const input = unwrap(await rpc.prepareProposal(command, signal));
    expect(Object.isFrozen(input.objects[0])).toBe(true);
    command.evidence = [];
    await expect(
      rpc.writes.recordProposal(input, proposer, signal),
    ).resolves.toEqual({
      ok: true,
      data: {
        command: "propose_native",
        submission_sha256: command.submission_sha256,
        receipt: receipts().proposal,
      },
    });
    expect(requests.map(({ url }) => url.pathname)).toEqual([
      "/auth/v1/user",
      "/rest/v1/memberships",
      "/rest/v1/rpc/record_equity_proposal",
    ]);
    for (const call of requests.slice(0, 2)) {
      expect(call.headers).toMatchObject({
        authorization: `Bearer ${proposer.accessToken}`,
        apikey: anon,
        "cache-control": "no-store",
      });
    }
    expect(requests[1].url.searchParams.get("company_id")).toBe(
      `eq.${company_id}`,
    );
    expect(requests[1].url.searchParams.get("user_id")).toBe(
      `eq.${proposer.actor_id}`,
    );
    const [call] = privileged();
    expect(call.method).toBe("POST");
    expect(call.url.search).toBe("");
    expect(call.headers).toMatchObject({
      authorization: `Bearer ${service}`,
      apikey: service,
      "cache-control": "no-store",
      "accept-encoding": "identity",
    });
    expect(JSON.parse(call.body)).toEqual({
      p_company_id: company_id,
      p_actor_id: proposer.actor_id,
      p_membership_id: proposer.membership_id,
      p_membership_updated_at: proposer.membership_updated_at,
      p_expected_revision: expected_revision,
      p_submission_id: submission_id,
      p_intent: intent,
      p_objects: objects,
      p_evidence: evidence,
      p_import_context: null,
    });
  });

  it("decodes an import and sends the original manifest context and validated order", async () => {
    const fixture = new URL(
      "../../../packages/equity/test/fixtures/lumen-labs-ocf/",
      import.meta.url,
    );
    const files = await Promise.all(
      (await readdir(fixture)).map(async (name) => ({
        name,
        bytes_base64url: (await readFile(new URL(name, fixture))).toString(
          "base64url",
        ),
      })),
    );
    const input = {
      ...identity(proposer),
      intent: "import_ocf" as const,
      command: "propose_import" as const,
      files,
      evidence: [],
      submission_id,
    };
    const rpc = adapter();
    const prepared = unwrap(
      await rpc.prepareProposal(
        { ...input, submission_sha256: await equitySubmissionSha256(input) },
        signal,
      ),
    );
    const result = computeProposalIdentity({
      companyId: company_id,
      requestId: request_id,
      submissionId: submission_id,
      actorId: proposer.actor_id,
      membershipId: proposer.membership_id,
      membershipUpdatedAt: proposer.membership_updated_at,
      proposedAt: proposed_at,
      intent: input.intent,
      expectedRevision: expected_revision,
      ...prepared,
    });
    if (!result.ok) throw new Error("Invalid synthetic import");
    upstream = (res) =>
      send(res, {
        ...receipts().proposal,
        intent: input.intent,
        batch_sha256: result.value.batchSha256,
        review_sha256: result.value.reviewSha256,
      });
    expect(
      (await rpc.writes.recordProposal(prepared, proposer, signal)).ok,
    ).toBe(true);
    expect(JSON.parse(privileged()[0].body)).toMatchObject({
      p_intent: input.intent,
      p_objects: prepared.objects,
      p_import_context: {
        issuer_id: "lumen-issuer",
        generated_at: "2026-01-01T09:30:00.012300-05:00",
      },
    });
  });

  it("rejects changed source and evidence, unknown targets, and oversized or incomplete source before dispatch", async () => {
    const rpc = adapter();
    const command = await native();
    const invalid = [
      { ...command, evidence: [...evidence].reverse() },
      { ...command, objects_base64url: frame([...objects].reverse()) },
      await native({
        evidence: [{ ...evidence[0], transaction_id: "unrelated" }],
      }),
      await native({
        objects_base64url: Buffer.from('[{"id":').toString("base64url"),
      }),
      {
        ...command,
        objects_base64url: "A".repeat(Math.ceil((8 * 1024 * 1024 * 4) / 3) + 1),
      },
    ];
    for (const input of invalid) {
      await expect(rpc.prepareProposal(input, signal)).resolves.toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(requests).toHaveLength(0);
  });

  it("rejects an unknown prepared value, new grant version and body credential echo", async () => {
    const rpc = adapter();
    const input = unwrap(await rpc.prepareProposal(await native(), signal));
    await expect(
      rpc.writes.recordProposal({ ...input }, proposer, signal),
    ).resolves.toEqual({ ok: false, error: "invalid" });
    current = (caller) => ({ ...caller, membership_updated_at: proposed_at });
    await expect(
      rpc.writes.recordProposal(input, proposer, signal),
    ).resolves.toEqual({ ok: false, error: "denied" });
    const echoed = unwrap(
      await rpc.prepareProposal(
        await native({
          objects_base64url: frame([{ ...objects[1], comments: [service] }]),
          evidence: [],
        }),
        signal,
      ),
    );
    await expect(
      rpc.writes.recordProposal(echoed, proposer, signal),
    ).resolves.toEqual({ ok: false, error: "invalid" });
    expect(privileged()).toHaveLength(0);
  });

  it.each([
    { actor_id: uuid(99) },
    { membership_updated_at: "2026-12-14T01:02:03.000006+00:00" },
    { review_sha256: "f".repeat(64) },
    { batch_sha256: "a".repeat(64) },
    { intent: "import_ocf" },
    { submission_id: uuid(99) },
    { upstream: "sensitive" },
  ])(
    "treats an independently mismatched proposal receipt as ambiguous %#",
    async (change) => {
      const rpc = adapter();
      const input = unwrap(await rpc.prepareProposal(await native(), signal));
      upstream = (res) => send(res, { ...receipts().proposal, ...change });
      await expect(
        rpc.writes.recordProposal(input, proposer, signal),
      ).resolves.toEqual({ ok: false, error: "ambiguous" });
      expect(privileged()).toHaveLength(1);
    },
  );
});

describe("worker Equity execution RPCs", () => {
  it("loads for the exact original approver, then commits only the immutable approved batch", async () => {
    admin = {
      ...admin,
      accessToken: syntheticToken("authenticated", 7, { is_anonymous: false }),
    };
    const rpc = adapter();
    const { approved, command, posting } = receipts();
    upstream = (res) => send(res, approved);
    const input = unwrap(
      await rpc.reads.readExecutionInput(command, admin, signal),
    );
    expect(input).toEqual(approved);
    expect(Object.isFrozen(input.objects[0])).toBe(true);
    expect(Object.isFrozen(input.evidence[0])).toBe(true);
    expect(Object.isFrozen(input.approval)).toBe(true);
    const [read] = privileged();
    expect(read.url.pathname).toBe(
      "/rest/v1/rpc/read_approved_equity_proposal",
    );
    const ids = {
      p_company_id: company_id,
      p_actor_id: admin.actor_id,
      p_membership_id: admin.membership_id,
      p_membership_updated_at: admin.membership_updated_at,
      p_expected_revision: expected_revision,
      p_request_id: request_id,
      p_decision_id: decision_id,
      p_review_sha256: command.review_sha256,
    };
    expect(JSON.parse(read.body)).toEqual(ids);
    upstream = (res) => send(res, posting);
    await expect(
      rpc.writes.commitPosting({ ...input }, admin, signal),
    ).resolves.toEqual({ ok: false, error: "invalid" });
    await expect(
      rpc.writes.commitPosting(
        input,
        { ...admin, accessToken: syntheticToken("authenticated", 40) },
        signal,
      ),
    ).resolves.toEqual({ ok: false, error: "denied" });
    await expect(
      rpc.writes.commitPosting(input, admin, signal),
    ).resolves.toEqual({
      ok: true,
      data: { command: "execute_approved", receipt: posting },
    });
    expect(privileged()[1].url.pathname).toBe(
      "/rest/v1/rpc/commit_equity_posting",
    );
    expect(JSON.parse(privileged()[1].body)).toEqual({
      ...ids,
      p_intent: intent,
      p_batch_sha256: command.batch_sha256,
      p_validated_objects: objects,
    });
  });

  it.each([
    { company_id: uuid(99) },
    { intent: "import_ocf" },
    { batch_size: 1 },
    { evidence_count: 1 },
    { objects: [...objects].reverse() },
    { evidence: [...evidence].reverse() },
    {
      evidence: [
        { ...evidence[0], document_version_id: uuid(99) },
        evidence[1],
      ],
    },
    { proposed_by: uuid(99) },
    { proposer_membership_updated_at: proposed_at },
  ])("denies a substituted full execution input %#", async (change) => {
    const { approved, command } = receipts();
    upstream = (res) => send(res, { ...approved, ...change });
    await expect(
      adapter().reads.readExecutionInput(command, admin, signal),
    ).resolves.toEqual({ ok: false, error: "unavailable" });
    expect(privileged()).toHaveLength(1);
  });

  it.each([
    { decision_id: uuid(99) },
    { actor_id: uuid(5) },
    { membership_id: uuid(99) },
    { membership_updated_at: proposed_at },
    { decision: "reject" },
    { review_sha256: "a".repeat(64) },
  ])("independently rejects a substituted approval %#", async (change) => {
    const { approved, command } = receipts();
    upstream = (res) =>
      send(res, { ...approved, approval: { ...approved.approval, ...change } });
    await expect(
      adapter().reads.readExecutionInput(command, admin, signal),
    ).resolves.toEqual({ ok: false, error: "unavailable" });
  });

  it("withholds input if the exact membership changes while the read is in flight", async () => {
    const { approved, command } = receipts();
    upstream = (res) => {
      current = (caller) => ({ ...caller, workspace_scopes: [] });
      send(res, approved);
    };
    await expect(
      adapter().reads.readExecutionInput(command, admin, signal),
    ).resolves.toEqual({ ok: false, error: "denied" });
    expect(privileged()).toHaveLength(1);
  });

  it("does not automatically recover a consumed request or post during explicit recovery", async () => {
    const { command, posting } = receipts();
    const rpc = adapter();
    upstream = (res) => sqlError(res, 500, "P0002");
    await expect(
      rpc.reads.readExecutionInput(command, admin, signal),
    ).resolves.toEqual({ ok: false, error: "inaccessible" });
    expect(privileged()).toHaveLength(1);
    await expect(
      rpc.reads.recoverPosting(command, admin, signal),
    ).resolves.toEqual({ ok: false, error: "inaccessible" });
    upstream = (res) => sendScalar(res, posting, ["tx=rollback"]);
    await expect(
      rpc.reads.recoverPosting(command, admin, signal),
    ).resolves.toEqual({
      ok: true,
      data: { command: "execute_approved", receipt: posting },
    });
    for (const call of privileged().slice(1)) {
      expect(call.url.pathname).toBe("/rest/v1/rpc/commit_equity_posting");
      expect(JSON.parse(call.body)).not.toHaveProperty("p_validated_objects");
    }
    upstream = (res) => send(res, { ...posting, decision_id: uuid(99) });
    await expect(
      rpc.reads.recoverPosting(command, admin, signal),
    ).resolves.toEqual({ ok: false, error: "unavailable" });
  });

  it("requires the live approver grant independently before commit and recovery", async () => {
    const { command, approved } = receipts();
    const rpc = adapter();
    upstream = (res) => send(res, approved);
    const input = unwrap(
      await rpc.reads.readExecutionInput(command, admin, signal),
    );
    current = (caller) => ({ ...caller, membership_updated_at: proposed_at });
    await expect(
      rpc.writes.commitPosting(input, admin, signal),
    ).resolves.toEqual({ ok: false, error: "denied" });
    await expect(
      rpc.reads.recoverPosting(command, admin, signal),
    ).resolves.toEqual({ ok: false, error: "denied" });
    expect(privileged()).toHaveLength(1);
  });

  it.each([
    [
      "truncated",
      (res: ServerResponse) =>
        res
          .writeHead(200, {
            "Content-Type": "application/json",
            "Content-Length": "100",
          })
          .end('{"posting_id":'),
    ],
    [
      "oversized",
      (res: ServerResponse) =>
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(" ".repeat(3000)),
    ],
    [
      "redirected",
      (res: ServerResponse) => res.writeHead(307, { Location: "/wrong" }).end(),
    ],
    [
      "duplicate fields",
      (res: ServerResponse) =>
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(
            JSON.stringify(receipts().posting).replace(
              /^\{/,
              '{"posting_id":"duplicate",',
            ),
          ),
    ],
    [
      "wrong resulting revision",
      (res: ServerResponse) =>
        send(res, {
          ...receipts().posting,
          ledger_revision: expected_revision,
        }),
    ],
  ] as const)(
    "reports a %s acknowledgement as ambiguous with no retry",
    async (_name, reply) => {
      const { command, approved } = receipts();
      const rpc = adapter();
      upstream = (res) => send(res, approved);
      const input = unwrap(
        await rpc.reads.readExecutionInput(command, admin, signal),
      );
      upstream = reply;
      await expect(
        rpc.writes.commitPosting(input, admin, signal),
      ).resolves.toEqual({ ok: false, error: "ambiguous" });
      expect(privileged()).toHaveLength(2);
      expect(requests.some(({ url }) => url.pathname === "/wrong")).toBe(false);
    },
  );
});

describe("worker Equity RPC transport", () => {
  it.each([
    ["default commit", undefined, true],
    ["explicit commit", ["tx=commit"], true],
    ["unrelated preference", ["handling=strict"], true],
    ["repeated commit", ["handling=strict, tx=commit", "tx=COMMIT"], true],
    ["rollback", ["tx=rollback"], false],
    ["combined rollback", ['handling=strict, TX = "ROLLBACK"'], false],
    ["combined conflict", ["tx=rollback, tx=commit"], false],
    ["repeated conflict", ["tx=commit", "tx=rollback"], false],
    ["unknown transaction outcome", ["tx=unknown"], false],
  ] as const)(
    "handles %s for both scalar write receipts",
    async (_name, preferences, committed) => {
      const rpc = adapter();
      const proposalCommand = await native();
      const prepared = unwrap(
        await rpc.prepareProposal(proposalCommand, signal),
      );
      const { approved, command, posting, proposal } = receipts();
      const expected = (data: unknown) =>
        committed ? { ok: true, data } : { ok: false, error: "ambiguous" };

      upstream = (res) => sendScalar(res, proposal, preferences);
      await expect(
        rpc.writes.recordProposal(prepared, proposer, signal),
      ).resolves.toEqual(
        expected({
          command: "propose_native",
          submission_sha256: proposalCommand.submission_sha256,
          receipt: proposal,
        }),
      );

      upstream = (res) => sendScalar(res, approved);
      const input = unwrap(
        await rpc.reads.readExecutionInput(command, admin, signal),
      );
      upstream = (res) => sendScalar(res, posting, preferences);
      await expect(
        rpc.writes.commitPosting(input, admin, signal),
      ).resolves.toEqual(
        expected({ command: "execute_approved", receipt: posting }),
      );
      expect(privileged().map(({ url }) => url.pathname)).toEqual([
        "/rest/v1/rpc/record_equity_proposal",
        "/rest/v1/rpc/read_approved_equity_proposal",
        "/rest/v1/rpc/commit_equity_posting",
      ]);
      expect(
        privileged().every(({ headers }) => headers.prefer === undefined),
      ).toBe(true);
    },
  );

  it.each([true, "true", "false", null, 0])(
    "denies all privileged operations with is_anonymous=%j despite matching grants",
    async (is_anonymous) => {
      const rpc = adapter();
      const { approved, command, posting, proposal } = receipts();
      const prepared = unwrap(
        await rpc.prepareProposal(await native(), signal),
      );
      // Commit requires an input issued to the exact original bearer.
      upstream = (res) => send(res, approved);
      const input = unwrap(
        await rpc.reads.readExecutionInput(command, admin, signal),
      );
      requests = [];
      proposer = {
        ...proposer,
        accessToken: syntheticToken("authenticated", 5, { is_anonymous }),
      };
      admin = {
        ...admin,
        accessToken: syntheticToken("authenticated", 7, { is_anonymous }),
      };
      const denied = { ok: false, error: "denied" };
      await expect(
        rpc.reads.readExecutionInput(command, admin, signal),
      ).resolves.toEqual(denied);
      upstream = (res) => send(res, posting);
      await expect(
        rpc.reads.recoverPosting(command, admin, signal),
      ).resolves.toEqual(denied);
      await expect(
        rpc.writes.commitPosting(input, admin, signal),
      ).resolves.toEqual(denied);
      upstream = (res) => send(res, proposal);
      await expect(
        rpc.writes.recordProposal(prepared, proposer, signal),
      ).resolves.toEqual(denied);
      expect(requests).toHaveLength(0);
    },
  );

  it("refuses missing credentials, credential crossover, and non-origin or insecure URL forms", async () => {
    for (const bad of [
      { SUPABASE_SERVICE_ROLE_KEY: undefined },
      { NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined },
      { SUPABASE_SERVICE_ROLE_KEY: anon },
      { NEXT_PUBLIC_SUPABASE_ANON_KEY: service },
      { NEXT_PUBLIC_SUPABASE_ANON_KEY: syntheticToken("service_role", 43) },
      { NEXT_PUBLIC_SUPABASE_URL: "http://example.invalid" },
      { NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid/a" },
      { NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid?path=wrong" },
      { NEXT_PUBLIC_SUPABASE_URL: "https://user@example.invalid" },
      { NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid\n" },
    ])
      expect(createSupabaseEquityRpc({ ...config, ...bad })).toBeNull();
    const { command } = receipts();
    const rpc = adapter();
    await expect(
      rpc.reads.readExecutionInput(
        command,
        { ...admin, accessToken: service },
        signal,
      ),
    ).resolves.toEqual({ ok: false, error: "denied" });
    await expect(
      rpc.reads.readExecutionInput(
        command,
        {
          ...admin,
          accessToken: syntheticToken("authenticated", 1, { exp: 1 }),
        },
        signal,
      ),
    ).resolves.toEqual({ ok: false, error: "denied" });
    expect(requests).toHaveLength(0);
  });

  it("rejects a huge or truncated execution input and an unauthenticated sender", async () => {
    const { command } = receipts();
    const rpc = adapter();
    upstream = (res) =>
      res
        .writeHead(200, {
          "Content-Type": "application/json",
          "Content-Length": PROPOSAL_JSON_MAX_BYTES + 1,
        })
        .end();
    await expect(
      rpc.reads.readExecutionInput(command, admin, signal),
    ).resolves.toEqual({ ok: false, error: "unavailable" });
    upstream = (res) =>
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end('{"objects":[');
    await expect(
      rpc.reads.readExecutionInput(command, admin, signal),
    ).resolves.toEqual({ ok: false, error: "unavailable" });
    authStatus = 401;
    await expect(
      rpc.reads.readExecutionInput(command, admin, signal),
    ).resolves.toEqual({ ok: false, error: "denied" });
    expect(privileged()).toHaveLength(2);
  });

  it("stops on a caller abort and times out an unanswered RPC", async () => {
    const { command } = receipts();
    const controller = new AbortController();
    upstream = () => controller.abort();
    await expect(
      adapter().reads.recoverPosting(command, admin, controller.signal),
    ).resolves.toEqual({ ok: false, error: "unavailable" });
    expect(privileged()).toHaveLength(1);
    upstream = () => undefined;
    await expect(
      adapter(150).reads.recoverPosting(command, admin, signal),
    ).resolves.toEqual({ ok: false, error: "unavailable" });
    expect(privileged()).toHaveLength(2);
  });

  it("imports the worker and Node-only contracts under native Node 24", () => {
    const path = fileURLToPath(new URL("./equity-rpc.ts", import.meta.url));
    expect(() =>
      execFileSync(process.execPath, [path], { stdio: "pipe" }),
    ).not.toThrow();
  });
});
