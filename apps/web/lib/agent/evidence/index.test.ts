import { readFileSync } from "node:fs";
import {
  agentRunRequestSchema,
  type AgentWireRequest,
  type WorkspaceScope,
} from "@opencharter/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  confirmClosureSelection,
  openClosureSelection,
} from "../closure-selection.ts";
import type { Command, Ledger, Pending, Vault } from "./contracts.ts";
import { authorizeAssistantSelection } from "./index.ts";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  obligation: vi.fn(),
  obligations: vi.fn(),
  version: vi.fn(),
  page: vi.fn(),
  ledger: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../../auth/config.ts", () => ({
  supabaseConfig: () => ({ url: "https://supabase.example", key: "test-key" }),
}));
vi.mock("../../auth/session.ts", () => ({
  getEquityWorkerSession: mocks.session,
}));
vi.mock("@opencharter/core/server/agent-verified-fetch", () => ({
  createAgentSupabaseFetch: () => (input: URL, init: RequestInit) =>
    fetch(input, { ...init, redirect: "error" }),
}));
vi.mock("../../compliance/operations.ts", () => ({
  getObligation: mocks.obligation,
  listObligations: mocks.obligations,
}));
vi.mock("../../vault/listing.ts", () => ({ getVaultVersion: mocks.version }));
vi.mock(import("../../vault/index.ts"), async (original) => ({
  ...(await original()),
  vaultJson: mocks.page,
}));
vi.mock(import("@opencharter/core/server/equity-ledger"), async (original) => ({
  ...(await original()),
  readBoundEquityLedgerSnapshot: mocks.ledger,
}));

const id = (value: number) =>
  "00000000-0000-4000-8000-" + String(value).padStart(12, "0");
const [company, actor, member, runId, requestId, obligation, doc, version] =
  Array.from({ length: 8 }, (_, index) => id(index + 1));
const action = id(9);
const bearer = "Bearer synthetic-evidence-test-session";
const timestamp = "2026-12-01T00:00:00.012300Z";
const signal = () => new AbortController().signal;
const membership = {
  id: member,
  company_id: company,
  user_id: actor,
  updated_at: "2026-12-01T00:00:00.0123+00:00",
  role: "member",
  workspace_scopes: ["equity", "compliance"],
};
const openObligation = {
  company_id: company,
  id: obligation,
  revision: 3,
  status: "open",
  title: "Fictional obligation",
  due_on: "2026-12-31",
} as const;
const openResult = {
  obligationId: obligation,
  revision: 3,
  status: "open",
  title: openObligation.title,
  dueOn: openObligation.due_on,
} as const;
const close: Command = {
  task: "compliance_close",
  obligationId: obligation,
  obligationRevision: 3,
  evidence: { document_id: doc, document_version_id: version },
};
const obligationCommand = {
  task: "compliance_obligations",
  question: "Which fictional obligations are due?",
} as const;
const exact = {
  kind: "exact",
  obligationId: obligation,
  revision: 3,
  status: "open",
} as const;

let grantRow: unknown;
let proposalReply: Response;
const fakeFetch = vi.fn(async (url: URL, init: RequestInit) => {
  expect(init.headers).toMatchObject({ Authorization: bearer });
  if (url.pathname === "/rest/v1/memberships") {
    expect(url.searchParams.get("company_id")).toBe("eq." + company);
    expect(url.searchParams.get("user_id")).toBe("eq." + actor);
    return Response.json(grantRow);
  }
  expect(url.pathname).toBe("/rest/v1/rpc/verify_agent_action_proposal");
  expect(JSON.parse(String(init.body))).toEqual({
    p_company_id: company,
    p_actor_id: actor,
    p_membership_id: member,
    p_membership_updated_at: timestamp,
    p_request_id: requestId,
    p_run_id: runId,
    p_action_id: action,
  });
  return proposalReply.clone();
});

const currentVersion = {
  document: { privileged: false, head: { id: version }, title: "Fictional" },
  version: { media_type: "application/pdf" },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fakeFetch);
  mocks.session.mockReturnValue({
    status: "authorized",
    bearer,
    expiry: Date.now() + 60_000,
    companyId: company,
    verified: { user: { id: actor } },
  });
  grantRow = [membership];
  proposalReply = Response.json({}, { status: 403 });
  mocks.obligation.mockResolvedValue(openObligation);
  mocks.obligations.mockResolvedValue({ items: [] });
  mocks.version.mockResolvedValue(currentVersion);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function registered(
  command: Command,
  workspace: WorkspaceScope,
): AgentWireRequest {
  return {
    version: 1,
    command,
    binding: {
      runId,
      requestId,
      run: agentRunRequestSchema.parse({
        kind: "interactive",
        companyId: company,
        userId: actor,
        membershipId: member,
        membershipUpdatedAt: timestamp,
        workspace,
        task: command.task,
      }),
    },
  };
}

it("binds the command, exact grant and bearer", async () => {
  const accepted = await authorizeAssistantSelection(
    {
      workspace: "compliance",
      command: obligationCommand,
      complianceSelection: exact,
    },
    signal(),
  );
  const request = registered(obligationCommand, "compliance");
  const substituted = {
    ...request,
    command: { ...obligationCommand, question: "A different question?" },
  };
  expect(() => accepted.bindRegistration(substituted, bearer)).toThrow(
    "forbidden",
  );
  expect(() => accepted.bindRegistration(request, "other session")).toThrow(
    "forbidden",
  );
  const forged = structuredClone(request);
  forged.binding.run.membershipUpdatedAt = "2026-12-01T00:00:00.012301Z";
  expect(() => accepted.bindRegistration(forged, bearer)).toThrow("forbidden");

  const check = accepted.bindRegistration(request, bearer);
  const result = {
    kind: "obligations_answer" as const,
    obligations: [openResult],
  };
  await expect(check(result, signal())).resolves.toBe(true);
  await expect(
    check(
      { kind: result.kind, obligations: [{ ...openResult, title: "Forged" }] },
      signal(),
    ),
  ).resolves.toBe(false);
  mocks.obligation.mockResolvedValueOnce({ ...openObligation, revision: 4 });
  await expect(check(result, signal())).resolves.toBe(false);
  grantRow = [{ ...membership, updated_at: "2026-12-01T00:00:00.012301Z" }];
  await expect(
    check({ kind: result.kind, obligations: [openResult] }, signal()),
  ).resolves.toBe(false);
});

it.each(["membership", "session"])(
  "refuses to register an accepted selection after a change to the %s",
  async (changed) => {
    const accepted = await authorizeAssistantSelection(
      {
        workspace: "compliance",
        command: obligationCommand,
        complianceSelection: exact,
      },
      signal(),
    );
    if (changed === "membership") {
      grantRow = [{ ...membership, updated_at: "2026-12-01T00:00:00.012301Z" }];
    } else {
      const originalSession = mocks.session.getMockImplementation()?.();
      mocks.session.mockReturnValue({
        ...originalSession,
        bearer: "Bearer different-synthetic-session",
      });
    }
    await expect(accepted.register()).rejects.toMatchObject({
      code: changed === "membership" ? "forbidden" : "unauthenticated",
    });
    expect(
      fakeFetch.mock.calls.every(
        ([url]) => url.pathname === "/rest/v1/memberships",
      ),
    ).toBe(true);
  },
);

it("checks explicit Compliance selections and list bounds", async () => {
  const input = { command: obligationCommand, workspace: "compliance" };
  await expect(authorizeAssistantSelection(input, signal())).rejects.toThrow(
    "invalid_request",
  );
  await expect(
    authorizeAssistantSelection(
      { ...input, complianceSelection: { ...exact, revision: 2 } },
      signal(),
    ),
  ).rejects.toThrow("forbidden");

  const accepted = await authorizeAssistantSelection(
    { ...input, complianceSelection: { kind: "list", status: "open" } },
    signal(),
  );
  const check = accepted.bindRegistration(
    registered(obligationCommand, "compliance"),
    bearer,
  );
  mocks.obligations
    .mockResolvedValueOnce({ items: [openObligation] })
    .mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce({ items: [openObligation] })
    .mockResolvedValueOnce({ items: [] });
  await expect(
    check({ kind: "obligations_answer", obligations: [openResult] }, signal()),
  ).resolves.toBe(true);
  expect(mocks.obligations).toHaveBeenCalledTimes(4);
  expect(mocks.obligations).toHaveBeenLastCalledWith(
    {
      limit: 24,
      status: "open",
      cursor: { dueOn: openResult.dueOn, id: obligation },
    },
    expect.objectContaining({ companyId: company, userId: actor, bearer }),
  );
});

const noncanonicalId = "00000000-0000-4000-8000-00000000000A";

it.each([
  ["omitted document ID", undefined, version],
  ["omitted version ID", doc, undefined],
  ["malformed document ID", "invalid", version],
  ["malformed version ID", doc, "invalid"],
  ["noncanonical document ID", noncanonicalId, version],
  ["noncanonical version ID", doc, noncanonicalId],
])(
  "rejects %s before looking up closure evidence",
  async (_, documentId, versionId) => {
    const target = {
      companyId: company,
      obligationId: obligation,
      revision: 3,
    };
    const opened = await openClosureSelection(obligation);
    if (!opened) throw new Error("Missing closure scope");
    mocks.obligation.mockClear();

    await expect(
      confirmClosureSelection(target, opened.authority, documentId, versionId),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(mocks.obligation).not.toHaveBeenCalled();
    expect(mocks.version).not.toHaveBeenCalled();
  },
);

it("confirms the exact pending closure receipt", async () => {
  const target = { companyId: company, obligationId: obligation, revision: 3 };
  const opened = await openClosureSelection(obligation);
  if (!opened) throw new Error("Missing closure scope");
  const confirm = () =>
    confirmClosureSelection(target, opened.authority, doc, version);
  const accepted = await authorizeAssistantSelection(
    {
      workspace: "compliance",
      command: close,
      closureConfirmation: await confirm(),
    },
    signal(),
  );
  const check = accepted.bindRegistration(
    registered(close, "compliance"),
    bearer,
  );
  const proposed = new Date(Date.now() - 60_000);
  const expires = new Date(proposed.getTime() + 86_400_000);
  const pending: Pending = {
    kind: "pending_action",
    actionId: action,
    effect: "close_obligation",
    obligationId: obligation,
    obligationRevision: 3,
    evidence: { document_id: doc, document_version_id: version },
    proposedAt: proposed.toISOString().replace("Z", "001Z"),
    expiresAt: expires.toISOString().replace("Z", "001Z"),
  };
  const row = {
    action_id: action,
    effect: "close_obligation",
    obligation_id: obligation,
    obligation_revision: 3,
    evidence_document_id: doc,
    evidence_document_version_id: version,
    proposed_at: pending.proposedAt.replace("Z", "+00:00"),
    expires_at: pending.expiresAt,
  };
  proposalReply = Response.json([row]);
  await expect(check(pending, signal())).resolves.toBe(true);
  await expect(
    check(
      {
        ...pending,
        evidence: { ...pending.evidence, document_version_id: id(90) },
      },
      signal(),
    ),
  ).resolves.toBe(false);
  proposalReply = Response.json([
    { ...row, expires_at: "2020-01-01T00:00:00Z" },
  ]);
  await expect(check(pending, signal())).resolves.toBe(false);
  proposalReply = Response.json({}, { status: 403 });
  await expect(check(pending, signal())).resolves.toBe(false);
  proposalReply = Response.json([row, row]);
  await expect(check(pending, signal())).rejects.toThrow("unavailable");
  const closureConfirmation = await confirm();
  mocks.version.mockResolvedValueOnce(null);
  await expect(
    authorizeAssistantSelection(
      { workspace: "compliance", command: close, closureConfirmation },
      signal(),
    ),
  ).rejects.toThrow("forbidden");
});

const quote = "Fictional party 😀";
const citation = {
  documentId: doc,
  versionId: version,
  page: 1,
  title: "Fictional",
  quote,
  start: 2,
  end: quote.length + 2,
};
const reviewed = {
  ...citation,
  field: "party",
  decisionId: id(10),
  action: "confirm",
  reviewedValue: quote,
} as const;
const vault: Vault = { original: [citation], reviewed: [reviewed] };
const decision = {
  proposalIndex: 0,
  actorId: actor,
  createdAt: timestamp,
  decisionId: reviewed.decisionId,
  action: reviewed.action,
  reviewedValue: reviewed.reviewedValue,
};
const review = {
  companyId: company,
  userId: actor,
  documentId: doc,
  versionId: version,
  page: 1,
  status: "ready",
  isCurrent: true,
  hasPdf: true,
  pageCount: 1,
  proposalCount: 1,
  pageText: "A " + quote,
  decisions: [decision],
  proposals: [
    {
      field: "party",
      value: quote,
      source: {
        page: citation.page,
        start: citation.start,
        end: citation.end,
        quote,
      },
    },
  ],
};

it("checks Vault evidence in answers, partial results and drafts", async () => {
  const command = {
    task: "vault_read",
    question: "Find Fictional",
    output: "answer",
  } as const;
  mocks.page.mockResolvedValue(review);
  const accepted = await authorizeAssistantSelection(
    { workspace: "compliance", command },
    signal(),
  );
  const check = accepted.bindRegistration(
    registered(command, "compliance"),
    bearer,
  );
  await expect(check({ kind: "vault_answer", vault }, signal())).resolves.toBe(
    true,
  );
  const partial = {
    kind: "incomplete",
    reason: "partial_record",
    vault,
  } as const;
  await expect(check(partial, signal())).resolves.toBe(true);

  const summary = { ...command, output: "record_summary" } as const;
  const draft = await authorizeAssistantSelection(
    { workspace: "compliance", command: summary },
    signal(),
  );
  const checkDraft = draft.bindRegistration(
    registered(summary, "compliance"),
    bearer,
  );
  await expect(
    checkDraft(
      { kind: "record_draft", ledger: null, vault, partialSearch: true },
      signal(),
    ),
  ).resolves.toBe(true);

  const original = [{ ...citation, quote: quote.replace("party", "index") }];
  await expect(
    check(
      { kind: "vault_answer", vault: { original, reviewed: [] } },
      signal(),
    ),
  ).resolves.toBe(false);
  await expect(
    check(
      {
        kind: "vault_answer",
        vault: { ...vault, reviewed: [{ ...reviewed, decisionId: id(99) }] },
      },
      signal(),
    ),
  ).resolves.toBe(false);
  const pageReads = mocks.page.mock.calls.length;
  const stale = {
    document: { privileged: false, head: { id: id(99) }, title: "Fictional" },
    version: { media_type: "application/pdf" },
  };
  mocks.version.mockResolvedValueOnce({ document: { privileged: true } });
  await expect(check(partial, signal())).resolves.toBe(false);
  mocks.version.mockResolvedValueOnce(stale);
  await expect(check(partial, signal())).resolves.toBe(false);
  mocks.version.mockResolvedValueOnce({
    ...currentVersion,
    version: { media_type: "text/plain" },
  });
  await expect(check(partial, signal())).resolves.toBe(false);
  expect(mocks.page).toHaveBeenCalledTimes(pageReads);

  mocks.version
    .mockResolvedValueOnce(currentVersion)
    .mockResolvedValueOnce(stale);
  await expect(check(partial, signal())).resolves.toBe(false);
  expect(mocks.page).toHaveBeenCalledTimes(pageReads + 1);
});

it("requires newly recorded Vault corrections inside cited spans", async () => {
  const command = {
    task: "vault_read",
    question: "Find Fictional",
    output: "answer",
  } as const;
  const accepted = await authorizeAssistantSelection(
    { workspace: "compliance", command },
    signal(),
  );
  const check = accepted.bindRegistration(
    registered(command, "compliance"),
    bearer,
  );
  const answer = {
    kind: "vault_answer" as const,
    vault: { original: [citation], reviewed: [] },
  };
  mocks.page.mockResolvedValue({ ...review, decisions: [] });
  await expect(check(answer, signal())).resolves.toBe(true);

  const correction = {
    action: "correct",
    reviewedValue: "Fictional corrected party",
  } as const;
  mocks.page.mockResolvedValue({
    ...review,
    decisions: [{ ...decision, ...correction }],
  });
  await expect(check(answer, signal())).resolves.toBe(false);
  await expect(
    check(
      {
        ...answer,
        vault: { ...vault, reviewed: [{ ...reviewed, ...correction }] },
      },
      signal(),
    ),
  ).resolves.toBe(true);
});

it("requires the complete Vault review state to agree across cited pages", async () => {
  const command = {
    task: "vault_read",
    question: "Find Fictional",
    output: "answer",
  } as const;
  const accepted = await authorizeAssistantSelection(
    { workspace: "compliance", command },
    signal(),
  );
  const check = accepted.bindRegistration(
    registered(command, "compliance"),
    bearer,
  );
  const pageText = "Another fictional page";
  const second = {
    ...citation,
    page: 2,
    quote: pageText,
    start: 0,
    end: pageText.length,
  };
  const result = {
    kind: "vault_answer",
    vault: { original: [citation, second], reviewed: [] },
  } as const satisfies { kind: "vault_answer"; vault: Vault };
  const firstPage = { ...review, pageCount: 2, decisions: [] };
  const secondPage = { ...firstPage, page: 2, pageText };

  mocks.page.mockResolvedValueOnce(firstPage).mockResolvedValueOnce(secondPage);
  await expect(check(result, signal())).resolves.toBe(true);

  const correction = {
    ...decision,
    action: "correct",
    reviewedValue: "Fictional corrected party",
  };
  mocks.page
    .mockResolvedValueOnce(firstPage)
    .mockResolvedValueOnce({ ...secondPage, decisions: [correction] });
  await expect(check(result, signal())).resolves.toBe(false);

  mocks.page.mockResolvedValueOnce(firstPage).mockResolvedValueOnce({
    ...secondPage,
    proposals: [{ ...review.proposals[0], value: "Changed fictional value" }],
  });
  await expect(check(result, signal())).resolves.toBe(false);
});

const lumen = new URL(
  "../../../../../packages/equity/test/fixtures/lumen-labs-ocf/",
  import.meta.url,
);

type LedgerFixtureObject = { id: string; object_type: string };

function lumenFixture<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(name + ".json", lumen), "utf8")) as T;
}

function lumenItems(name: string) {
  return lumenFixture<{ items: LedgerFixtureObject[] }>(name).items;
}
function postedRows(
  records: LedgerFixtureObject[],
  revision: string,
  firstId: number,
) {
  return records.map((payload, i) => ({
    id: id(firstId + i),
    company_id: company,
    ocf_id: payload.id,
    object_type: payload.object_type,
    position: i + 1,
    ledger_revision: revision,
    payload,
  }));
}

it.each(["outstanding", "fully_diluted"] as const)(
  "replays dated Lumen %s and verifies the ordered posting evidence",
  async (kind) => {
    const { issuer } = lumenFixture<{ issuer: LedgerFixtureObject }>(
      "manifest",
    );
    const transactions = lumenItems("transactions");
    const namedTransactions = (names: string[]) =>
      names.map((name) => {
        const transaction = transactions.find(
          ({ id }) => id === "lumen-tx-" + name,
        );
        if (!transaction) throw new Error("Missing dated Lumen transaction");
        return transaction;
      });
    const initial = postedRows(
      [
        issuer,
        ...lumenItems("stock-classes"),
        ...lumenItems("stakeholders"),
        ...lumenItems("stock-legend-templates"),
        ...namedTransactions(["issue-founder-a", "issue-founder-b"]),
      ],
      "1",
      20,
    );
    const later = postedRows(
      namedTransactions([
        "issue-warrant",
        "exercise-warrant",
        "issue-from-warrant",
      ]),
      "2",
      50,
    );
    const snapshot = {
      companyId: company,
      revision: "2",
      objects: [...initial, ...later],
    };
    const selection = {
      revision: snapshot.revision,
      membershipId: member,
      membershipUpdatedAt: membership.updated_at,
    };
    mocks.ledger.mockResolvedValue({ snapshot, selection });
    const command = {
      task: "equity_cap_table",
      output: "answer",
      revision: snapshot.revision,
      asOf: "2024-03-04",
      question: { kind },
    } as const;
    const accepted = await authorizeAssistantSelection(
      { workspace: "equity", command },
      signal(),
    );
    const check = accepted.bindRegistration(
      registered(command, "equity"),
      bearer,
    );
    const answerIds = new Set([
      "lumen-issuer",
      "lumen-tx-issue-founder-a",
      "lumen-tx-issue-founder-b",
      ...(kind === "fully_diluted" ? ["lumen-common"] : []),
    ]);
    const line = (
      row: (typeof initial)[number],
    ): Ledger["evidence"]["lines"][number] => ({
      rowId: row.id,
      ocfId: row.ocf_id,
      objectType: row.object_type,
      position: row.position,
      postedRevision: row.ledger_revision,
      kind: answerIds.has(row.ocf_id) ? "answer" : "replay",
    });
    const lines = initial.map(line);
    const ledger: Ledger = {
      question: command.question,
      value:
        kind === "outstanding"
          ? { unit: "shares", shares: "9175000" }
          : {
              unit: "common-equivalent shares",
              shares: "9175000",
              basisClassId: "lumen-common",
            },
      evidence: {
        companyId: company,
        revision: snapshot.revision,
        asOf: command.asOf,
        lines,
      },
    };
    const result = { kind: "ledger_answer", ledger } as const;
    await expect(check(result, signal())).resolves.toBe(true);
    for (const evidence of [
      { ...ledger.evidence, asOf: "2024-03-03" },
      {
        ...ledger.evidence,
        lines: [
          { ...lines[0], rowId: lines[1].rowId },
          { ...lines[1], rowId: lines[0].rowId },
          ...lines.slice(2),
        ],
      },
      { ...ledger.evidence, lines: [...lines, line(later[0])] },
    ]) {
      await expect(
        check({ ...result, ledger: { ...ledger, evidence } }, signal()),
      ).resolves.toBe(false);
    }

    // The 25,000 warrant shares are only issued after the selected cutoff.
    await expect(
      check(
        {
          ...result,
          ledger: { ...ledger, value: { ...ledger.value, shares: "9200000" } },
        },
        signal(),
      ),
    ).resolves.toBe(false);
    if (ledger.value.unit === "common-equivalent shares") {
      await expect(
        check(
          {
            ...result,
            ledger: {
              ...ledger,
              value: {
                ...ledger.value,
                basisClassId: "lumen-bridge-preferred",
              },
            },
          },
          signal(),
        ),
      ).resolves.toBe(false);
    }

    mocks.ledger.mockResolvedValueOnce({
      snapshot,
      selection: { ...selection, revision: "1" },
    });
    await expect(check(result, signal())).resolves.toBe(false);
    await expect(
      authorizeAssistantSelection(
        {
          workspace: "equity",
          command: { ...command, question: { kind: "holder", id: "missing" } },
        },
        signal(),
      ),
    ).rejects.toThrow("forbidden");
  },
);

it("checks financing terms against the offline interpreter", async () => {
  const command = {
    task: "equity_simulation",
    question: "Raise $1m at $10m pre-money",
  } as const;
  const accepted = await authorizeAssistantSelection(
    { workspace: "equity", command },
    signal(),
  );
  const check = accepted.bindRegistration(
    registered(command, "equity"),
    bearer,
  );
  const result = {
    kind: "financing_draft",
    requiresConfirmation: true,
    proposal: {
      cash: "1000000",
      valuation: "10000000",
      valuationBasis: "pre-money",
      poolKind: "fixed",
      poolValue: "0",
      poolTiming: "pre-money",
      leadCash: "0",
    },
  } as const;
  await expect(check(result, signal())).resolves.toBe(true);
  await expect(
    check(
      { ...result, proposal: { ...result.proposal, leadCash: "100" } },
      signal(),
    ),
  ).resolves.toBe(false);
});

it("bounds unresponsive reads and honors cancellation", async () => {
  const command = {
    task: "vault_read",
    question: "Find Fictional",
    output: "answer",
  } as const;
  const accepted = await authorizeAssistantSelection(
    { workspace: "compliance", command },
    signal(),
  );
  const check = accepted.bindRegistration(
    registered(command, "compliance"),
    bearer,
  );
  const payload = { kind: "vault_answer", vault } as const;
  const cancellation = new AbortController();
  mocks.page.mockImplementation(() => new Promise(() => {}));
  const checking = check(payload, cancellation.signal);
  await vi.waitFor(() => expect(mocks.page).toHaveBeenCalledTimes(1));
  cancellation.abort();
  await expect(checking).rejects.toThrow("cancelled");

  const deadline = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
  const timed = check(payload, signal());
  await vi.waitFor(() => expect(mocks.page).toHaveBeenCalledTimes(2));
  deadline.abort();
  await expect(timed).rejects.toThrow("timeout");
});
