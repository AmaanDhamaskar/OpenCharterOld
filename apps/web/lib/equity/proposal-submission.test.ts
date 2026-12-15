import { equityWireLimits, type EquityCommand } from "@opencharter/core";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSessionClient } from "../auth/supabase";
import {
  EquityProposalSubmissionError,
  submitEquityProposal,
} from "./proposal-submission";
import { postEquityWorker } from "./transport";

vi.mock("server-only", () => ({}));
vi.mock("../auth/config", () => ({
  supabaseConfig: () => ({
    url: "https://synthetic.example",
    key: "synthetic-public-key",
  }),
}));
vi.mock("../auth/supabase", () => ({ createSessionClient: vi.fn() }));
vi.mock("./transport", () => ({ postEquityWorker: vi.fn() }));

const uuid = (digit: number) => `00000000-0000-4000-8000-00000000000${digit}`;
const selection = {
  companyId: uuid(1),
  userId: uuid(2),
  membershipId: uuid(3),
  membershipUpdatedAt: "2026-12-14T10:11:12.123456+00:00",
  role: "member",
  workspaceScopes: ["equity"],
  revision: "0",
};
const identity = {
  company_id: selection.companyId,
  actor_id: selection.userId,
  membership_id: selection.membershipId,
  membership_updated_at: selection.membershipUpdatedAt,
  expected_revision: "0",
  submission_id: uuid(4),
};
const grant = {
  company_id: selection.companyId,
  user_id: selection.userId,
  id: selection.membershipId,
  updated_at: selection.membershipUpdatedAt,
  role: selection.role,
  workspace_scopes: selection.workspaceScopes,
};
const issuer = {
  object_type: "ISSUER",
  id: "sample-company",
  legal_name: "Fictional Paper Company",
  formation_date: "2024-02-29",
  country_of_formation: "US",
};
const transaction = {
  object_type: "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT",
  id: "sample-adjustment",
  date: "2026-12-14",
  issuer_id: issuer.id,
  new_shares_authorized: "9007199254740993.000",
};
const evidence = [
  {
    transaction_id: transaction.id,
    kind: "instrument",
    document_id: uuid(5),
    document_version_id: uuid(6),
  },
  {
    transaction_id: transaction.id,
    kind: "consent",
    document_id: uuid(7),
    document_version_id: uuid(8),
  },
];
const sharedInput = {
  selection,
  submissionId: identity.submission_id,
  evidence,
};
const native = {
  ...sharedInput,
  kind: "native",
  bytes: Buffer.from(
    ` [\n${JSON.stringify(issuer)},\n${JSON.stringify(transaction)}\n]\r\n`,
  ),
};

const transactions = {
  name: "Changes.json",
  bytes: Buffer.from(
    JSON.stringify(
      {
        file_type: "OCF_TRANSACTIONS_FILE",
        items: [transaction],
      },
      null,
      2,
    ) + "\n",
  ),
};
const manifest = {
  name: "Fictional.ocf.json",
  bytes: Buffer.from(
    JSON.stringify(
      {
        file_type: "OCF_MANIFEST_FILE",
        ocf_version: "1.2.1",
        issuer,
        as_of: "2026-12-14",
        generated_at: "2026-12-14T10:11:12+00:00",
        stock_plans_files: [],
        stock_legend_templates_files: [],
        stock_classes_files: [],
        vesting_terms_files: [],
        valuations_files: [],
        stakeholders_files: [],
        transactions_files: [
          {
            filepath: transactions.name,
            md5: createHash("md5").update(transactions.bytes).digest("hex"),
          },
        ],
      },
      null,
      2,
    ),
  ),
};
const imported = {
  ...sharedInput,
  kind: "import",
  files: [transactions, manifest],
};

type ProposalCommand = Exclude<EquityCommand, { command: "execute_approved" }>;
const getUser = vi.fn();
const getSession = vi.fn();
const rpc = vi.fn();
const maybeSingle = vi.fn();
const fetchMock = vi.fn<typeof fetch>();
const post = vi.mocked(postEquityWorker);

function response(rows: unknown[]) {
  return new Response(JSON.stringify(rows), {
    headers: {
      "Content-Type": "application/json",
      "Preference-Applied": "handling=strict, count=exact, timezone=UTC",
      "Content-Range": rows.length ? "0-0/1" : "*/0",
    },
  });
}

function jwt(signature: string) {
  const body = Buffer.from(
    JSON.stringify({
      exp: Math.floor(Date.now() / 1000) + 600,
      role: "authenticated",
    }),
  ).toString("base64url");
  return `synthetic.${body}.${signature}`;
}

function setGrant(current: typeof grant) {
  maybeSingle.mockImplementation(() =>
    Object.assign(
      Promise.resolve({
        data: { ...current, companies: { name: "Fictional Paper Company" } },
        error: null,
      }),
      { setHeader: vi.fn() },
    ),
  );
  fetchMock.mockImplementation(async (input) => {
    if (new URL(String(input)).pathname.endsWith("/memberships"))
      return response([current]);
    return response([]);
  });
}

function ack(command: ProposalCommand) {
  return {
    command: command.command,
    submission_sha256: command.submission_sha256,
    receipt: {
      ...identity,
      intent: command.intent,
      request_id: uuid(9),
      proposed_at: "2026-12-14T10:12:13.123456+00:00",
      batch_sha256: "a".repeat(64),
      review_sha256: "b".repeat(64),
    },
  };
}

function readCommand(body: Uint8Array): ProposalCommand {
  return JSON.parse(Buffer.from(body).toString()) as ProposalCommand;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VAULT_WORKER_ORIGIN", "http://127.0.0.1:4210");
  vi.stubGlobal("fetch", fetchMock);
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle,
  };
  vi.mocked(createSessionClient).mockResolvedValue({
    auth: { getUser, getSession },
    rpc,
    from: vi.fn().mockReturnValue(query),
  } as unknown as NonNullable<Awaited<ReturnType<typeof createSessionClient>>>);
  getUser.mockResolvedValue({
    data: { user: { id: selection.userId, is_anonymous: false } },
    error: null,
  });
  const token = jwt("fixture-token");
  getSession.mockResolvedValue({
    data: { session: { access_token: token } },
    error: null,
  });
  rpc.mockImplementation(() =>
    Object.assign(Promise.resolve({ data: selection.companyId, error: null }), {
      setHeader: vi.fn(),
    }),
  );
  setGrant(grant);
  post.mockImplementation(async (_endpoint, _bearer, body) =>
    Buffer.from(JSON.stringify(ack(readCommand(body)))),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  {
    input: native,
    command: "propose_native",
    intent: "post_native",
    source: native.bytes.toString("base64url"),
    frame: { objects_base64url: native.bytes.toString("base64url") },
  },
  {
    input: imported,
    command: "propose_import",
    intent: "import_ocf",
    source: imported.files.map(({ name, bytes }) => [
      name,
      bytes.toString("base64url"),
    ]),
    frame: {
      files: imported.files.map(({ name, bytes }) => ({
        name,
        bytes_base64url: bytes.toString("base64url"),
      })),
    },
  },
])(
  "submits $command once with an independently verified digest and exact frames",
  async ({ input, command, intent, source, frame }) => {
    const result = await submitEquityProposal(input);
    expect(post).toHaveBeenCalledTimes(1);
    const [, bearer, body] = post.mock.calls[0]!;
    const verifiedToken = getUser.mock.calls[1]?.[0] as string;
    expect(bearer === `Bearer ${verifiedToken}`).toBe(true);
    const expectedDigest = createHash("sha256")
      .update(
        JSON.stringify([
          "opencharter.equity.submission.v1",
          command,
          intent,
          identity.company_id,
          identity.actor_id,
          identity.membership_id,
          identity.membership_updated_at,
          identity.expected_revision,
          identity.submission_id,
          source,
          [
            [transaction.id, "instrument", uuid(5), uuid(6)],
            [transaction.id, "consent", uuid(7), uuid(8)],
          ],
        ]),
      )
      .digest("hex");
    const actual = readCommand(body);
    expect(actual).toEqual({
      ...identity,
      command,
      intent,
      evidence,
      submission_sha256: expectedDigest,
      ...frame,
    });
    expect(result).toEqual({
      status: "proposed",
      receipt: ack(actual).receipt,
    });
    expect(JSON.stringify(result).includes(verifiedToken)).toBe(false);
    expect(JSON.stringify(result)).not.toContain(transaction.id);
    expect(JSON.stringify(result)).not.toContain(issuer.legal_name);
  },
);

it("allows an admin with the exact selection", async () => {
  setGrant({ ...grant, role: "admin", workspace_scopes: [] });
  await expect(
    submitEquityProposal({
      ...native,
      selection: { ...selection, role: "admin", workspaceScopes: [] },
    }),
  ).resolves.toMatchObject({ status: "proposed" });
});

it.each([
  { role: "counsel", scopes: ["equity"] },
  { role: "finance", scopes: ["equity"] },
  { role: "advisor", scopes: ["fundraising"] },
  { role: "member", scopes: ["record"] },
])(
  "denies proposal dispatch for $role with $scopes",
  async ({ role, scopes }) => {
    setGrant({ ...grant, role, workspace_scopes: scopes });
    await expect(
      submitEquityProposal({
        ...native,
        selection: { ...selection, role, workspaceScopes: scopes },
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(post).not.toHaveBeenCalled();
  },
);

it.each([
  { expected: { companyId: uuid(9) }, code: "forbidden" },
  { expected: { userId: uuid(9) }, code: "forbidden" },
  { expected: { membershipId: uuid(9) }, code: "changed" },
  {
    expected: { membershipUpdatedAt: "2026-12-14T10:11:12.123457+00:00" },
    code: "changed",
  },
  { expected: { revision: "1" }, code: "changed" },
  { expected: { role: "admin" }, code: "changed" },
  { expected: { workspaceScopes: ["equity", "record"] }, code: "changed" },
])(
  "stops stale or substituted authority before transport (%j)",
  async ({ expected, code }) => {
    await expect(
      submitEquityProposal({
        ...native,
        selection: { ...selection, ...expected },
      }),
    ).rejects.toMatchObject({ code });
    expect(post).not.toHaveBeenCalled();
  },
);

it("blocks a bearer rotation between the bound read and dispatch", async () => {
  const initial = jwt("fixture-token");
  const rotated = jwt("rotated-token");
  const session = (access_token: string) => ({
    data: { session: { access_token } },
    error: null,
  });
  getSession
    .mockResolvedValueOnce(session(initial))
    .mockResolvedValueOnce(session(initial))
    .mockResolvedValue(session(rotated));
  await expect(submitEquityProposal(native)).rejects.toMatchObject({
    code: "unauthenticated",
  });
  expect(getSession).toHaveBeenCalledTimes(3);
  expect(post).not.toHaveBeenCalled();
});

it("denies an anonymous identity with a matching membership", async () => {
  getUser.mockResolvedValue({
    data: { user: { id: selection.userId, is_anonymous: true } },
    error: null,
  });
  await expect(submitEquityProposal(native)).rejects.toMatchObject({
    code: "unauthenticated",
  });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it.each([
  [
    "native byte ceiling",
    () => ({
      ...native,
      bytes: Buffer.alloc(equityWireLimits.sourceFrameBytes + 1),
    }),
  ],
  [
    "import byte ceiling",
    () => {
      const bytes = Buffer.alloc(equityWireLimits.sourceFrameBytes);
      return {
        ...imported,
        files: [
          ...imported.files,
          { name: "One.json", bytes },
          { name: "Two.json", bytes },
        ],
      };
    },
  ],
  [
    "import count ceiling",
    () => ({
      ...imported,
      files: Array(equityWireLimits.importFiles + 1).fill(manifest),
    }),
  ],
  [
    "evidence count ceiling",
    () => ({
      ...native,
      evidence: Array(equityWireLimits.evidenceLinks + 1).fill(evidence[0]),
    }),
  ],
  [
    "duplicate evidence",
    () => ({ ...native, evidence: [evidence[0], evidence[0]] }),
  ],
  [
    "unsupported evidence kind",
    () => ({ ...native, evidence: [{ ...evidence[0], kind: "resolution" }] }),
  ],
  [
    "evidence for a non-transaction",
    () => ({
      ...native,
      evidence: [{ ...evidence[0], transaction_id: issuer.id }],
    }),
  ],
  [
    "duplicate filename",
    () => ({
      ...imported,
      files: [
        ...imported.files,
        { ...manifest, name: manifest.name.toLowerCase() },
      ],
    }),
  ],
  [
    "unsupported filename",
    () => ({
      ...imported,
      files: [transactions, { ...manifest, name: "../Fictional.ocf.json" }],
    }),
  ],
  ["invalid UTF-8", () => ({ ...native, bytes: Uint8Array.of(0xc0, 0x80) })],
  [
    "duplicate JSON keys",
    () => ({ ...native, bytes: Buffer.from('[{"id":"x","id":"y"}]') }),
  ],
  [
    "truncated file",
    () => ({
      ...imported,
      files: [
        transactions,
        {
          ...manifest,
          bytes: manifest.bytes.subarray(0, manifest.bytes.length - 1),
        },
      ],
    }),
  ],
  [
    "invalid official object",
    () => ({
      ...native,
      bytes: Buffer.from('[{"object_type":"ISSUER","id":"x"}]'),
    }),
  ],
  ["execution input", () => ({ ...native, kind: "execute_approved" })],
])("rejects %s before authentication or dispatch", async (_case, makeInput) => {
  await expect(submitEquityProposal(makeInput())).rejects.toMatchObject({
    code: "invalid_request",
    message: "The Equity proposal is invalid.",
  });
  expect(createSessionClient).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it("keeps the validated selection, evidence and bytes when caller data changes", async () => {
  const input = {
    ...native,
    selection: { ...selection },
    bytes: Buffer.from(native.bytes),
    evidence: evidence.map((link) => ({ ...link })),
  };
  const outcome = submitEquityProposal(input);
  input.bytes.fill(0);
  input.evidence[0]!.document_id = uuid(9);
  input.selection.revision = "1";
  await expect(outcome).resolves.toMatchObject({ status: "proposed" });
  const body = readCommand(post.mock.calls[0]![2]);
  expect(body).toMatchObject({
    objects_base64url: native.bytes.toString("base64url"),
    evidence,
    expected_revision: "0",
  });
});

it("honors cancellation before dispatch", async () => {
  const controller = new AbortController();
  fetchMock.mockImplementationOnce(async () => {
    controller.abort(new Error("synthetic sensitive cancellation reason"));
    return response([grant]);
  });
  await expect(
    submitEquityProposal(native, controller.signal),
  ).rejects.toMatchObject({
    code: "cancelled",
    message: "The Equity proposal was cancelled before dispatch.",
  });
  expect(post).not.toHaveBeenCalled();
});

it.each(["malformed", "substituted", "transport", "cancelled"] as const)(
  "reports a %s acknowledgement as uncertain without retry or disclosure",
  async (failure) => {
    const controller = new AbortController();
    const privateDetail = "synthetic sensitive payload and credential detail";
    post.mockImplementationOnce(async (_endpoint, _bearer, body) => {
      if (failure === "transport") throw new Error(privateDetail);
      if (failure === "cancelled") {
        controller.abort(new Error(privateDetail));
        throw new Error(privateDetail);
      }
      if (failure === "malformed") return Buffer.from(privateDetail);
      const result = ack(readCommand(body));
      result.receipt.submission_id = uuid(7);
      return Buffer.from(JSON.stringify(result));
    });
    const outcome: unknown = await submitEquityProposal(
      native,
      controller.signal,
    ).catch((error: unknown) => error);
    expect(outcome).toBeInstanceOf(EquityProposalSubmissionError);
    expect(outcome).toMatchObject({
      code: "uncertain",
      message:
        "The Equity proposal result is unconfirmed. Check the authoritative record.",
    });
    const diagnostic = String(outcome) + JSON.stringify(outcome);
    expect(diagnostic).not.toContain(privateDetail);
    expect(diagnostic).not.toContain(transaction.id);
    expect(diagnostic).not.toContain(evidence[0]!.document_version_id);
    expect(diagnostic).not.toContain("fixture-token");
    expect(post).toHaveBeenCalledTimes(1);
  },
);

it("reuses the exact command when the caller explicitly retries the original submission", async () => {
  post.mockRejectedValueOnce(new Error("Synthetic transport failure"));
  await expect(submitEquityProposal(imported)).rejects.toMatchObject({
    code: "uncertain",
  });
  await expect(submitEquityProposal(imported)).resolves.toMatchObject({
    status: "proposed",
  });
  expect(post).toHaveBeenCalledTimes(2);
  expect(
    Buffer.from(post.mock.calls[0]![2]).equals(post.mock.calls[1]![2]),
  ).toBe(true);
});
