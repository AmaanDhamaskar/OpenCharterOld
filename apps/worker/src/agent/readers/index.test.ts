import { deriveAgentRunGrant, type AgentRunRequest } from "@opencharter/core";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:http";
import { expect, onTestFinished, test, vi } from "vitest";
import { draftRecordSummary } from "../../../../../packages/agent/src/skills/drafts/record-summary.ts";
import {
  answerLedger,
  type LedgerSelection,
  type LedgerSnapshot,
} from "../../../../../packages/agent/src/skills/ledger/answer.ts";
import { answerVaultQuestion } from "../../../../../packages/agent/src/skills/vault/answer.ts";
import { createAssistantHistoryResourceCheck } from "../history/resources/index.ts";
import { createAgentRunReaders } from "./index.ts";
import {
  document,
  fixture as vaultFixture,
  id,
  text,
} from "./vault/fixture.ts";

const run = {
  kind: "interactive",
  companyId: id(1),
  userId: id(2),
  membershipId: id(3),
  membershipUpdatedAt: "2026-12-01T00:00:00.123450Z",
  workspace: "equity",
  task: "equity_cap_table",
} satisfies AgentRunRequest;
const membership = {
  company_id: run.companyId,
  user_id: run.userId,
  id: run.membershipId,
  updated_at: "2026-12-01T00:00:00.12345+00:00",
  role: "finance",
  workspace_scopes: ["equity"],
};
const authority = {
  companyId: run.companyId,
  userId: run.userId,
  access: "membership",
  membership: {
    companyId: run.companyId,
    userId: run.userId,
    id: run.membershipId,
    updatedAt: run.membershipUpdatedAt,
    role: membership.role,
    workspace_scopes: membership.workspace_scopes,
  },
};
const grant = deriveAgentRunGrant(authority, run)!;
const asOf = "2025-12-31";
const ledgerSelection = {
  revision: "1",
  asOf,
  question: { kind: "fully_diluted" },
} as const;
const ledgerCall = { tool: "read_cap_table", input: {} };
const vaultCall = { tool: "read_vault", input: { query: "purchase amount" } };
const originalSessionId = id(4);
const runId = id(5);
const publicKey = "sb_publishable_synthetic_fixture_only";
type Payload = LedgerSnapshot["objects"][number]["payload"];

function lumenRows() {
  const root = new URL(
    "../../../../../packages/equity/test/fixtures/lumen-labs-ocf/",
    import.meta.url,
  );
  const read = (name: string) =>
    JSON.parse(readFileSync(new URL(`${name}.json`, root), "utf8"));
  const records: Payload[] = [
    read("manifest").issuer,
    ...[
      "financings",
      "stakeholders",
      "stock-classes",
      "stock-legend-templates",
      "stock-plans",
      "transactions",
      "valuations",
      "vesting-terms",
    ].flatMap((name) => (read(name) as { items: Payload[] }).items),
  ];
  return records.map((payload, index) => ({
    company_id: run.companyId,
    id: id(100 + index),
    ledger_revision: "1",
    position: index + 1,
    source: "native",
    object_type: payload.object_type,
    ocf_id: payload.id,
    payload,
  }));
}

async function equityFixture(
  change?:
    | "actor"
    | "grant"
    | "role"
    | "revision"
    | "late_revision"
    | "duplicate"
    | "omit"
    | "cancel"
    | "end"
    | "end_during_final_confirmation",
  rows = lumenRows(),
) {
  const controller = new AbortController();
  const accessToken = `e30.${Buffer.from(
    JSON.stringify({
      sub: run.userId,
      session_id: originalSessionId,
      role: "authenticated",
      is_anonymous: false,
      exp: Math.floor(Date.now() / 1000) + 60,
    }),
  ).toString("base64url")}.fixture`;
  let pages = 0;
  let heads = 0;
  let requests = 0;
  let runEnded = false;
  let advancedRevision = false;
  let afterPage = () => {};
  let requestsAtRefusal = 0;
  const server = createServer(async (request, response) => {
    requests++;
    const send = (body: unknown, status = 200) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    };
    const exact = (entries: unknown[], total: number, offset = 0) => {
      response.setHeader("Preference-Applied", "count=exact, timezone=UTC");
      response.setHeader(
        "Content-Range",
        `${offset}-${offset + entries.length - 1}/${total}`,
      );
      send(entries, entries.length < total ? 206 : 200);
    };
    const url = new URL(request.url ?? "", "http://127.0.0.1");
    if (
      request.headers.authorization !== `Bearer ${accessToken}` ||
      request.headers.apikey !== publicKey
    ) {
      send({}, 403);
      return;
    }
    if (url.pathname === "/rest/v1/rpc/read_agent_run") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const args = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (
        request.method !== "POST" ||
        args.p_company_id !== run.companyId ||
        args.p_actor_id !== run.userId ||
        args.p_membership_id !== run.membershipId ||
        args.p_membership_updated_at !== run.membershipUpdatedAt ||
        args.p_workspace_scope !== run.workspace ||
        args.p_task !== run.task ||
        args.p_run_id !== runId
      ) {
        send({}, 403);
        return;
      }
      send([
        {
          run_id: runId,
          workspace_scope: run.workspace,
          task: run.task,
          status: runEnded ? "cancelled" : "running",
          created_at: "2026-12-01T00:00:00Z",
        },
      ]);
      return;
    }
    if (url.pathname === "/auth/v1/user") {
      send({
        id: change === "actor" ? id(9) : run.userId,
        is_anonymous: false,
      });
      return;
    }
    const query = url.searchParams;
    if (query.get("company_id") !== `eq.${run.companyId}`) {
      send({}, 403);
      return;
    }
    if (
      url.pathname === "/rest/v1/memberships" &&
      query.get("user_id") === `eq.${run.userId}`
    ) {
      // Core confirms the head and membership on both sides of the run check.
      if (change === "end_during_final_confirmation" && heads === 3) {
        runEnded = true;
      }
      const current = {
        ...membership,
        ...(change === "grant" &&
          pages && { updated_at: "2026-12-01T00:00:00.123451+00:00" }),
        ...(change === "role" && {
          role: "member",
          workspace_scopes: ["legal"],
        }),
      };
      exact([current], 1);
      return;
    }
    if (url.pathname !== "/rest/v1/ocf_objects") {
      send({}, 404);
      return;
    }
    if (query.get("limit") === "1") {
      heads++;
      const last = rows.at(-1)!;
      const advanced =
        advancedRevision ||
        change === "revision" ||
        (change === "late_revision" && pages);
      exact(
        [
          {
            company_id: last.company_id,
            id: advanced ? id(999) : last.id,
            ledger_revision: advanced ? "2" : last.ledger_revision,
            position: advanced ? 1 : last.position,
          },
        ],
        rows.length + (advanced ? 1 : 0),
      );
      return;
    }
    const offset = Number(query.get("offset"));
    if (
      query.get("ledger_revision") !== "lte.1" ||
      query.get("limit") !== "250" ||
      query.get("offset") !== String(offset) ||
      offset < 0 ||
      offset >= rows.length ||
      offset % 250 !== 0
    ) {
      send({}, 403);
      return;
    }
    pages++;
    if (change === "end") runEnded = true;
    if (change === "cancel") controller.abort("private reason");
    const page = rows.slice(offset, offset + 250);
    const results =
      change === "omit"
        ? page.slice(0, -1)
        : change === "duplicate"
          ? [page[0], { ...page[0], position: 2 }, ...page.slice(2)]
          : page;
    afterPage();
    exact(results, rows.length, offset);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${address.port}`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
  };
  const input = {
    session: { run, runId, accessToken },
    originalSessionId,
    grant,
    ledgerRevision: "1",
  };
  const readers = createAgentRunReaders(env, input);
  if (!readers?.readLedger) throw new Error("Expected fixture ledger reader");
  return {
    readers,
    env,
    input,
    rows,
    controller,
    pages: () => pages,
    requests: () => requests,
    requestsAtRefusal: () => requestsAtRefusal,
    blockAfterNextPage() {
      afterPage = () => {
        vi.stubEnv("NODE_DEBUG", "http");
        requestsAtRefusal = requests;
      };
      onTestFinished(() => {
        vi.unstubAllEnvs();
      });
    },
    settle() {
      runEnded = true;
    },
    advanceRevision() {
      advancedRevision = true;
    },
  };
}

test("binds the Equity skill to a complete exact revision and its citation rows", async () => {
  const { readers, rows } = await equityFixture();
  const result = await answerLedger(
    grant,
    ledgerCall,
    ledgerSelection,
    readers.readLedger!,
  );
  expect(readers.vaultReaders).toBeNull();
  expect(result).toMatchObject({
    status: "answered",
    value: { shares: "10000000" },
    evidence: { companyId: run.companyId, revision: "1", asOf },
  });
  if (result.status !== "answered") throw new Error("Expected an answer");
  for (const line of result.evidence.lines) {
    expect(rows[line.position - 1]).toMatchObject({
      id: line.rowId,
      ledger_revision: line.postedRevision,
      ocf_id: line.ocfId,
    });
  }
  expect(
    draftRecordSummary(grant, {
      ledger: { grant, answer: result, revision: "1", asOf },
    }),
  ).toMatchObject({
    status: "draft",
    capitalization: { citation: result.evidence },
    documents: null,
  });
});

test.each([
  ["actor", "denied", 0],
  ["role", "denied", 0],
  ["grant", "incomplete", 1],
  ["revision", "incomplete", 0],
  ["late_revision", "incomplete", 1],
  ["duplicate", "incomplete", 1],
  ["omit", "incomplete", 1],
  ["cancel", "incomplete", 1],
  ["end", "denied", 1],
  ["end_during_final_confirmation", "denied", 1],
] as const)("withholds evidence after %s", async (change, status, pages) => {
  const f = await equityFixture(change);
  const result = await answerLedger(
    grant,
    ledgerCall,
    ledgerSelection,
    f.readers.readLedger!,
    f.controller.signal,
  );
  expect(result.status).toBe(status);
  expect(result).not.toHaveProperty("evidence");
  expect(f.pages()).toBe(pages);
});

test("rejects a later active ledger page when diagnostics change", async () => {
  const [first] = lumenRows();
  const rows = Array.from({ length: 251 }, (_, i) => ({
    ...first,
    id: id(100 + i),
    ocf_id: `fictional-${i}`,
    position: i + 1,
    payload: { ...first.payload, id: `fictional-${i}` },
  }));
  const f = await equityFixture(undefined, rows);
  const scope = {
    companyId: grant.companyId,
    userId: grant.userId,
    membershipId: grant.membershipId,
    membershipUpdatedAt: grant.membershipUpdatedAt,
    revision: ledgerSelection.revision,
    asOf,
  };
  await expect(f.readers.readLedger!(scope)).resolves.toMatchObject({
    complete: true,
    snapshot: { objects: rows },
  });
  expect(f.pages()).toBe(2);

  f.blockAfterNextPage();
  await expect(f.readers.readLedger!(scope)).rejects.toMatchObject({
    code: "unavailable",
    message: "The Equity ledger is unavailable.",
  });
  expect(f.pages()).toBe(3);
  expect(f.requests()).toBe(f.requestsAtRefusal());
});

test("rejects a substituted session, forged grant and model-selected source before access", async () => {
  const f = await equityFixture();
  expect(
    createAgentRunReaders(f.env, { ...f.input, originalSessionId: id(999) }),
  ).toBeNull();
  expect(
    createAgentRunReaders(f.env, { ...f.input, grant: { ...grant } }),
  ).toBeNull();
  await expect(
    answerLedger(
      grant,
      { ...ledgerCall, input: { revision: "2" } },
      ledgerSelection,
      f.readers.readLedger!,
    ),
  ).resolves.toEqual({ status: "denied" });
  await expect(
    answerLedger(
      grant,
      ledgerCall,
      { ...ledgerSelection, revision: "2" },
      f.readers.readLedger!,
    ),
  ).resolves.toMatchObject({ status: "incomplete" });
  expect(f.requests()).toBe(0);
});

test("uses audited page evidence and detects omitted vault lookahead under a row cap", async () => {
  const f = await vaultFixture([document(11), document(12), document(13)], {
    documentCap: 2,
  });
  const readers = createAgentRunReaders(f.env, {
    ...f,
    companyKeys: { unwrapCompanyKey: f.unwrapCompanyKey },
  });
  if (!readers?.vaultReaders) throw new Error("Expected a vault reader");
  expect(readers.readLedger).toBeNull();
  const answer = await answerVaultQuestion(
    readers.vaultReaders,
    f.grant,
    vaultCall,
  );
  expect(answer.status).toBe("incomplete");
  expect(answer.original.map(({ documentId }) => documentId)).toEqual([
    id(11),
    id(12),
  ]);
  expect(answer.original[0]).toMatchObject({
    documentId: id(11),
    versionId: id(111),
    page: 1,
    start: 0,
    end: text.length,
    quote: text,
  });
  expect(f.audits).toHaveLength(8);
  expect(f.audits.every(({ args }) => args.p_document_id !== id(13))).toBe(
    true,
  );

  f.state.runEnded = true;
  await expect(
    answerVaultQuestion(readers.vaultReaders, f.grant, vaultCall),
  ).resolves.toMatchObject({
    status: "incomplete",
    original: [],
    reviewed: [],
  });
  expect(f.audits).toHaveLength(8);
});

async function settledLedgerHistory(
  selection: LedgerSelection = ledgerSelection,
  rows?: ReturnType<typeof lumenRows>,
) {
  const f = await equityFixture(undefined, rows);
  const answer = await answerLedger(
    grant,
    ledgerCall,
    selection,
    f.readers.readLedger!,
  );
  if (answer.status !== "answered") throw new Error("Expected an answer");

  const binding = { run, runId, requestId: id(6) };
  const input = {
    registration: { binding, originalSessionId: id(7) },
    viewer: {
      sessionId: originalSessionId,
      accessToken: f.input.session.accessToken,
    },
    signal: f.controller.signal,
    projection: {
      kind: "assistant",
      revision: 8,
      complete: true,
      selection: null,
      route: {
        kind: "dispatch",
        call: { tool: "read_cap_table", input: { asOf: selection.asOf } },
      },
      verificationFailure: null,
      outputReference: undefined,
      request: {
        version: 1,
        binding,
        command: {
          task: "equity_cap_table",
          ...selection,
          output: "record_summary",
        },
      },
      result: {
        kind: "record_draft",
        ledger: {
          question: answer.question,
          value: answer.value,
          evidence: answer.evidence,
        },
        vault: null,
        partialSearch: false,
      },
    },
  } as const;
  const check = createAssistantHistoryResourceCheck({ env: f.env });
  if (!check) throw new Error("Expected a history resource checker");
  f.settle();
  return {
    f,
    input,
    check,
    checkLines(lines: typeof answer.evidence.lines) {
      const { projection } = input;
      const { result } = projection;
      return check({
        ...input,
        projection: {
          ...projection,
          result: {
            ...result,
            ledger: {
              ...result.ledger,
              evidence: { ...result.ledger.evidence, lines },
            },
          },
        },
      });
    },
  };
}

test("rechecks the dated ledger of a settled draft without enabling active readers", async () => {
  const { f, input, check, checkLines } = await settledLedgerHistory();
  await expect(check(input)).resolves.toBe(true);
  await expect(
    answerLedger(grant, ledgerCall, ledgerSelection, f.readers.readLedger!),
  ).resolves.toMatchObject({ status: "denied" });

  const { evidence } = input.projection.result.ledger;
  await expect(
    checkLines([
      { ...evidence.lines[0], rowId: id(999) },
      ...evidence.lines.slice(1),
    ]),
  ).resolves.toBe(false);

  const earlier = "2024-01-01";
  await expect(
    check({
      ...input,
      projection: {
        ...input.projection,
        request: {
          ...input.projection.request,
          command: { ...input.projection.request.command, asOf: earlier },
        },
        route: {
          kind: "dispatch",
          call: { tool: "read_cap_table", input: { asOf: earlier } },
        },
        result: {
          ...input.projection.result,
          ledger: {
            ...input.projection.result.ledger,
            evidence: { ...evidence, asOf: earlier },
          },
        },
      },
    }),
  ).resolves.toBe(false);

  f.advanceRevision();
  await expect(check(input)).resolves.toBe(false);
  await expect(
    check({
      ...input,
      projection: {
        ...input.projection,
        complete: false,
        route: undefined,
        verificationFailure: undefined,
        result: undefined,
      },
    }),
  ).resolves.toBe(false);
});

test("withholds settled ledger history when diagnostics change before confirmation", async () => {
  const { f, input, check } = await settledLedgerHistory();
  await expect(check(input)).resolves.toBe(true);
  expect(f.pages()).toBe(2);

  f.blockAfterNextPage();
  await expect(check(input)).resolves.toBe(false);
  expect(f.pages()).toBe(3);
  expect(f.requests()).toBe(f.requestsAtRefusal());
});

test("rejects an authentic issuer citation relabeled as replay", async () => {
  const { input, check, checkLines } = await settledLedgerHistory();
  await expect(check(input)).resolves.toBe(true);

  const { lines } = input.projection.result.ledger.evidence;
  expect(lines).toContainEqual(
    expect.objectContaining({ ocfId: "lumen-issuer", kind: "answer" }),
  );
  const relabeled = lines.map((line) =>
    line.ocfId === "lumen-issuer" ? { ...line, kind: "replay" as const } : line,
  );
  expect(relabeled.some(({ kind }) => kind === "answer")).toBe(true);
  await expect(checkLines(relabeled)).resolves.toBe(false);
});

test("rejects authentic later rows when the dated bundle replays by itself", async () => {
  const { f, input, check, checkLines } = await settledLedgerHistory({
    revision: "1",
    asOf: "2025-05-01",
    question: { kind: "outstanding" },
  });
  await expect(check(input)).resolves.toBe(true);

  const { lines } = input.projection.result.ledger.evidence;
  const dated = new Map(lines.map((line) => [line.rowId, line]));
  expect(lines).not.toContainEqual(
    expect.objectContaining({ ocfId: "lumen-tx-amend-pool" }),
  );
  const full = f.rows.map(
    (row) =>
      dated.get(row.id) ?? {
        rowId: row.id,
        ocfId: row.ocf_id,
        objectType: row.object_type,
        postedRevision: row.ledger_revision,
        position: row.position,
        kind: "replay" as const,
      },
  );
  await expect(checkLines(full)).resolves.toBe(false);
});

test("requires the later class when dated replay needs that reference", async () => {
  const rows = lumenRows()
    .filter(({ ocf_id }) =>
      ["lumen-issuer", "lumen-plan", "lumen-common"].includes(ocf_id),
    )
    .map((row, index) => ({
      ...row,
      position: index + 1,
      payload:
        row.ocf_id === "lumen-common"
          ? { ...row.payload, board_approval_date: "2026-01-01" }
          : row.payload,
    }));
  const { input, check, checkLines } = await settledLedgerHistory(
    { ...ledgerSelection, question: { kind: "outstanding" } },
    rows,
  );
  const { lines } = input.projection.result.ledger.evidence;
  expect(lines).toContainEqual(
    expect.objectContaining({ ocfId: "lumen-common", kind: "replay" }),
  );
  await expect(check(input)).resolves.toBe(true);
  await expect(
    checkLines(lines.filter(({ ocfId }) => ocfId !== "lumen-common")),
  ).resolves.toBe(false);
});
