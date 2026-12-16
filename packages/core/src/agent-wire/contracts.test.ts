/// <reference types="node" />

import { describe, expect, it } from "vitest";
import {
  answerLedger,
  type LedgerSnapshot,
} from "../../../agent/src/skills/ledger/answer.ts";
import {
  answerVaultQuestion,
  type VaultAnswerReaders,
} from "../../../agent/src/skills/vault/answer.ts";
import classes from "../../../equity/test/golden/class-history.json" with { type: "json" };
import {
  deriveAgentRunGrant,
  encodeAgentFrame,
  readAgentStream,
  type AgentWireEvent,
  type AgentWireRequest,
} from "../index.ts";

const id = (number: number) =>
  "00000000-0000-4000-8000-" + String(number).padStart(12, "0");
const scope = {
  companyId: id(1),
  userId: id(2),
  membershipId: id(3),
  membershipUpdatedAt: "2026-12-01T00:00:00.000001Z",
  workspace: "equity",
} as const;
const authority = {
  companyId: scope.companyId,
  userId: scope.userId,
  access: "membership",
  membership: {
    id: scope.membershipId,
    companyId: scope.companyId,
    userId: scope.userId,
    updatedAt: scope.membershipUpdatedAt,
    role: "admin",
    workspace_scopes: [],
  },
};
const accepted = { type: "progress", step: "accepted" } as const;

function bind(task: "equity_cap_table" | "vault_read") {
  return {
    runId: id(4),
    requestId: id(5),
    run: { ...scope, kind: "interactive" as const, task },
  };
}

function issuedGrant(request: AgentWireRequest) {
  const grant = deriveAgentRunGrant(authority, request.binding.run);
  if (!grant) throw new Error("Expected a fictional run grant");
  return grant;
}

async function terminal(request: AgentWireRequest, frame: Uint8Array) {
  const progress = encodeAgentFrame(request, 0, accepted);
  if (!progress) throw new Error("Expected an accepted progress frame");
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(progress);
      controller.enqueue(frame);
      controller.close();
    },
  });
  const events = readAgentStream(stream, request);
  expect(await events.next()).toEqual({ done: false, value: accepted });
  return events.next();
}

async function roundTrip(request: AgentWireRequest, event: AgentWireEvent) {
  const frame = encodeAgentFrame(request, 1, event);
  if (!frame) throw new Error("Expected the encoder to accept the fixture");
  expect(await terminal(request, frame)).toEqual({ done: false, value: event });
}

async function rejectFrame(request: AgentWireRequest, event: AgentWireEvent) {
  expect(encodeAgentFrame(request, 1, event)).toBeUndefined();
  const raw = JSON.stringify({
    version: 1,
    binding: request.binding,
    sequence: 1,
    event,
  });
  await expect(
    terminal(request, new TextEncoder().encode(raw + "\n")),
  ).rejects.toMatchObject({ code: "invalid_stream" });
}

type Payload = LedgerSnapshot["objects"][number]["payload"];

async function readLedger(
  request: AgentWireRequest,
  quantities: readonly string[],
) {
  // Reuse the Equity class fixture's original 3:2 conversion right.
  const asOf = "2024-03-01";
  // Imported JSON's inferred union adds optional undefined keys. Equity validates
  // the actual OCF objects when the skill reads the fixture.
  const classRecords = classes.records.slice(0, 3) as unknown as Payload[];
  const incorporation: Payload[] = [
    ...classRecords.map((record) =>
      record.id === "common"
        ? { ...record, initial_shares_authorized: "UNLIMITED" }
        : record,
    ),
    {
      id: "holder",
      object_type: "STAKEHOLDER",
      stakeholder_type: "INSTITUTION",
      name: { legal_name: "Fictional holder" },
    },
  ];
  const issuance = (
    stockClass: string,
    lot: string,
    quantity: string,
    date: string,
  ): Payload => ({
    id: `issue-${lot}`,
    object_type: "TX_STOCK_ISSUANCE",
    security_id: lot,
    custom_id: lot,
    stakeholder_id: "holder",
    stock_class_id: stockClass,
    date,
    quantity,
    share_price: { amount: "1", currency: "USD" },
    security_law_exemptions: [],
    stock_legend_ids: [],
  });
  // The complete snapshot has a future-dated row at revision 2 position 1
  // and entire future-dated revisions between the two cited issuances.
  const postings = [
    incorporation,
    [
      issuance("common", "future-2", "1", "2024-04-01"),
      issuance("common", "common-lot", quantities[0], asOf),
    ],
    ...Array.from({ length: 7 }, (_, index) => [
      issuance("common", `future-${index + 3}`, "1", "2024-04-01"),
    ]),
    [issuance("preferred", "preferred-lot", quantities[1], asOf)],
  ];
  if (request.command.task !== "equity_cap_table") {
    throw new Error("Expected an equity cap table request");
  }
  const { revision, question } = request.command;
  const result = await answerLedger(
    issuedGrant(request),
    { tool: "read_cap_table", input: {} },
    { revision, asOf, question },
    async (selection) => ({
      complete: true,
      asOf,
      selection: {
        companyId: selection.companyId,
        userId: selection.userId,
        membershipId: selection.membershipId,
        membershipUpdatedAt: selection.membershipUpdatedAt,
        revision,
        role: "admin",
        workspaceScopes: [],
      },
      snapshot: {
        companyId: selection.companyId,
        revision,
        objects: postings.flatMap((batch, index) =>
          batch.map((payload, offset) => ({
            id: id(100 + index * 10 + offset),
            company_id: selection.companyId,
            ocf_id: payload.id,
            object_type: payload.object_type,
            source: "native" as const,
            ledger_revision: String(index + 1),
            position: offset + 1,
            payload,
          })),
        ),
      },
    }),
  );
  if (result.status !== "answered") throw new Error("Expected a ledger answer");
  return {
    question: result.question,
    value: result.value,
    evidence: result.evidence,
  };
}

function ledgerEvent(
  output: "answer" | "record_summary",
  ledger: Awaited<ReturnType<typeof readLedger>>,
): AgentWireEvent {
  return {
    type: "final",
    result:
      output === "answer"
        ? { kind: "ledger_answer", ledger }
        : { kind: "record_draft", ledger, vault: null, partialSearch: false },
  };
}

function reviewedPage(document: number) {
  const source = {
    documentId: id(document),
    versionId: id(document + 10),
    page: 1,
  };
  const terms = Array.from({ length: 128 }, (_, index) => {
    const quote = `Fee 🦉${document}-${String(index).padStart(3, "0")}`;
    const start = index * (quote.length + 1);
    return { page: source.page, start, end: start + quote.length, quote };
  });
  const pageText = terms.map(({ quote }) => quote).join("\n");
  return {
    hit: {
      title: `Fictional terms ${document}`,
      source: { ...source, start: 0, end: pageText.length },
      snippet: "Fee",
      snippetStart: 0,
      score: 1,
    },
    review: {
      ...source,
      companyId: scope.companyId,
      userId: scope.userId,
      isCurrent: true,
      hasPdf: false,
      status: "ready",
      pageCount: 1,
      pageText,
      proposalCount: terms.length,
      proposals: terms.map((source) => ({
        field: "amount",
        value: "USD 1",
        source,
      })),
      decisions: terms.map((_, index) => ({
        decisionId: id(document * 1000 + index),
        proposalIndex: index,
        action: "confirm",
        actorId: scope.userId,
        createdAt: "2026-12-01T00:00:00Z",
        reviewedValue: "USD 1",
      })),
    },
  };
}

async function readVault(
  request: AgentWireRequest,
  pages: ReturnType<typeof reviewedPage>[],
  hits: ReturnType<typeof reviewedPage>["hit"][],
  query: string,
) {
  const classification = {
    workspace: "equity",
    privileged: false,
    sealed: false,
  };
  const readers: VaultAnswerReaders = {
    checkAccess: async (scope, targets) => ({
      scope,
      authority,
      sources: targets.map((target) => ({
        ...target,
        ...classification,
        current: true,
        status: "ready",
      })),
    }),
    search: async (scope, query) => ({
      scope,
      query,
      partial: false,
      window: {
        companyId: scope.companyId,
        userId: scope.userId,
        afterDocumentId: null,
        nextAfterDocumentId: null,
        results: hits,
      },
    }),
    readPage: async (scope, target) => ({
      scope,
      ...classification,
      review: pages.find(
        ({ review }) => review.documentId === target.documentId,
      )?.review,
    }),
  };
  const { status, original, reviewed } = await answerVaultQuestion(
    readers,
    issuedGrant(request),
    { tool: "read_vault", input: { query } },
  );
  expect(status).toBe("grounded");
  return { original, reviewed };
}

async function reviewedVault(request: AgentWireRequest) {
  const pages = [reviewedPage(6), reviewedPage(7)];
  const [{ hit, review }] = pages;
  const start = review.pageText.indexOf("Fee", 1);
  const overlap = {
    ...hit,
    source: { ...hit.source, start },
    snippetStart: start,
  };
  const vault = await readVault(
    request,
    pages,
    [hit, overlap, pages[1].hit],
    "Fee",
  );
  expect(vault.original).toHaveLength(3);
  expect(vault.reviewed).toHaveLength(256);
  return vault;
}

async function repeatedVault(request: AgentWireRequest) {
  const { hit, review } = reviewedPage(6);
  const quote = "🦉🦉";
  const pageText = "🦉🦉🦉|🦉🦉|🦉🦉";
  const hits = [
    { start: 0, end: 2 },
    { start: 2, end: 6 },
    { start: 12, end: 16 },
  ].map(({ start, end }) => ({
    ...hit,
    source: { ...hit.source, start, end },
    snippet: "🦉",
    snippetStart: start,
  }));
  const audited = {
    ...review,
    pageText,
    proposalCount: 2,
    proposals: [2, 12].map((start) => ({
      field: "amount",
      value: "USD 1",
      source: { page: 1, start, end: start + quote.length, quote },
    })),
    decisions: review.decisions.slice(0, 2),
  };
  return readVault(request, [{ hit, review: audited }], hits, "🦉");
}

async function gappedVault(request: AgentWireRequest, pageText: string) {
  const { hit, review } = reviewedPage(6);
  const quote = "ab";
  const hits = [0, 5].map((start) => ({
    ...hit,
    source: { ...hit.source, start, end: start + quote.length },
    snippet: quote,
    snippetStart: start,
  }));
  const audited = {
    ...review,
    pageText,
    proposalCount: 1,
    proposals: [
      {
        field: "amount",
        value: "USD 1",
        source: { page: 1, start: 5, end: 7, quote },
      },
    ],
    decisions: review.decisions.slice(0, 1),
  };
  return readVault(request, [{ hit, review: audited }], hits, quote);
}

function vaultEvent(
  output: "answer" | "record_summary",
  vault: Awaited<ReturnType<typeof readVault>>,
): AgentWireEvent {
  return {
    type: "final",
    result:
      output === "answer"
        ? { kind: "vault_answer", vault }
        : { kind: "record_draft", ledger: null, vault, partialSearch: false },
  };
}

describe.each(["answer", "record_summary"] as const)(
  "%s wire contract",
  (output) => {
    it.each([
      {
        kind: "fully_diluted",
        quantities: ["10", "3"],
        value: {
          unit: "common-equivalent shares",
          shares: "29/2",
          basisClassId: "common",
        },
        invalidShares: ["29/0", "29/02", "29/-2", `${"1".repeat(513)}/2`],
      },
      {
        kind: "outstanding",
        quantities: ["5" + "0".repeat(127), "5" + "0".repeat(127)],
        value: { unit: "shares", shares: "1" + "0".repeat(128) },
        invalidShares: ["01", "1.0", "1/2", "-1", "1e5", "1".repeat(516)],
      },
    ] as const)(
      "round-trips the T23 $kind share count",
      async ({ kind, quantities, value, invalidShares }) => {
        const request = {
          version: 1,
          binding: bind("equity_cap_table"),
          command: {
            task: "equity_cap_table",
            output,
            revision: "10",
            asOf: "2024-03-01",
            question: { kind },
          },
        } satisfies AgentWireRequest;
        const ledger = await readLedger(request, quantities);
        expect(ledger.value).toEqual(value);

        await roundTrip(request, ledgerEvent(output, ledger));
        for (const shares of invalidShares) {
          await rejectFrame(
            request,
            ledgerEvent(output, {
              ...ledger,
              value: { ...ledger.value, shares },
            }),
          );
        }
      },
    );

    it("checks ledger identities and allows cutoff gaps", async () => {
      const request = {
        version: 1,
        binding: bind("equity_cap_table"),
        command: {
          task: "equity_cap_table",
          output,
          revision: "10",
          asOf: "2024-03-01",
          question: { kind: "outstanding" },
        },
      } satisfies AgentWireRequest;
      const ledger = await readLedger(request, ["10", "3"]);
      const lines = ledger.evidence.lines;
      expect(
        lines.map(({ postedRevision, position }) => [postedRevision, position]),
      ).toEqual([
        ["1", 1],
        ["1", 2],
        ["1", 3],
        ["1", 4],
        ["2", 2],
        ["10", 1],
      ]);
      await roundTrip(request, ledgerEvent(output, ledger));

      const [first, second, ...rest] = lines;
      const common = rest.at(-2)!;
      const preferred = rest.at(-1)!;
      for (const invalid of [
        [first, { ...second, rowId: first.rowId }, ...rest],
        [first, { ...second, ocfId: first.ocfId }, ...rest],
        [first, { ...second, position: first.position }, ...rest],
        [second, first, ...rest],
        [first, second, ...rest.slice(0, -2), preferred, common],
      ]) {
        await rejectFrame(
          request,
          ledgerEvent(output, {
            ...ledger,
            evidence: { ...ledger.evidence, lines: invalid },
          }),
        );
      }
    });

    it("checks T24 occurrences across overlapping and gapped text", async () => {
      const request = {
        version: 1,
        binding: bind("vault_read"),
        command: { task: "vault_read", question: "🦉", output },
      } satisfies AgentWireRequest;
      const vault = await repeatedVault(request);
      const [prefix, early, late] = vault.original;
      const [reviewedEarly, reviewedLate] = vault.reviewed;
      const citations = [early, late, reviewedEarly, reviewedLate];
      const occurrences = citations.map(({ occurrence }) => occurrence);
      expect(occurrences).toEqual([2, 4, 2, 4]);
      const event = (evidence: typeof vault) => vaultEvent(output, evidence);

      // T24 counts the match spanning the adjacent excerpts and one in the gap.
      await roundTrip(request, event(vault));
      await roundTrip(
        request,
        event({
          ...vault,
          original: [
            ...vault.original,
            { ...late, page: 2, start: 0, end: 4, occurrence: 1 },
          ],
        }),
      );
      for (const occurrence of [1, 3]) {
        // The lists agree with each other but disagree with the supplied text.
        await rejectFrame(
          request,
          event({
            original: [prefix, { ...early, occurrence }, late],
            reviewed: [{ ...reviewedEarly, occurrence }, reviewedLate],
          }),
        );
      }
      for (const occurrence of [2, 9]) {
        // The later span needs a larger count, within the available starts.
        await rejectFrame(
          request,
          event({
            original: [prefix, early, { ...late, occurrence }],
            reviewed: [reviewedEarly, { ...reviewedLate, occurrence }],
          }),
        );
      }
      await rejectFrame(
        request,
        event({
          ...vault,
          reviewed: [reviewedEarly, { ...reviewedLate, occurrence: 3 }],
        }),
      );
    });

    it("rejects mutually incompatible starts in a gap between citations", async () => {
      const request = {
        version: 1,
        binding: bind("vault_read"),
        command: { task: "vault_read", question: "ab", output },
      } satisfies AgentWireRequest;
      const sparse = await gappedVault(request, "abXXXab");
      const dense = await gappedVault(request, "abXabab");
      const sparseCounts = sparse.original.map(({ occurrence }) => occurrence);
      const denseCounts = dense.original.map(({ occurrence }) => occurrence);
      expect(sparseCounts).toEqual([1, 2]);
      expect(denseCounts).toEqual([1, 3]);
      await roundTrip(request, vaultEvent(output, sparse));
      await roundTrip(request, vaultEvent(output, dense));

      const [first, last] = dense.original;
      const [review] = dense.reviewed;
      // Starts 2 and 3 are each plausible but assign conflicting text at 3.
      await rejectFrame(
        request,
        vaultEvent(output, {
          original: [first, { ...last, occurrence: 4 }],
          reviewed: [{ ...review, occurrence: 4 }],
        }),
      );
    });

    it("round-trips T24 reviews and rejects forged evidence", async () => {
      const request = {
        version: 1,
        binding: bind("vault_read"),
        command: { task: "vault_read", question: "Fee", output },
      } satisfies AgentWireRequest;
      const vault = await reviewedVault(request);
      const event = (evidence: typeof vault) => vaultEvent(output, evidence);
      await roundTrip(request, event(vault));

      const [first, overlapping, second] = vault.original;
      await rejectFrame(
        request,
        event({
          ...vault,
          original: [
            first,
            // Keep the reviewed term quotes and change the separator between them.
            { ...overlapping, quote: overlapping.quote.replace("\n", " ") },
            second,
          ],
        }),
      );
      for (const source of [
        { ...first, documentId: id(8), versionId: id(18) },
        { ...first, versionId: id(18) },
        first,
      ]) {
        await rejectFrame(
          request,
          event({ ...vault, original: [...vault.original, source] }),
        );
      }
      const last = vault.reviewed.at(-1)!;
      await rejectFrame(
        request,
        event({
          ...vault,
          // Keep the total within 256 while exceeding the first document's 128.
          reviewed: [
            ...vault.reviewed.slice(0, -1),
            {
              ...vault.reviewed[0],
              decisionId: last.decisionId,
              field: "party",
            },
          ],
        }),
      );
      await rejectFrame(
        request,
        event({
          ...vault,
          original: [first, { ...second, versionId: first.versionId }],
          reviewed: [],
        }),
      );
    });
  },
);
