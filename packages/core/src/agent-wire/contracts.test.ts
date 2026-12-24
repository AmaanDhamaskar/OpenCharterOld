/// <reference types="node" />

import { describe, expect, it } from "vitest";
import {
  readExtractionPayloads,
  serializeExtractionPayloads,
} from "../../../../apps/worker/src/documents/extraction-payloads.ts";
import {
  extractTermProposals,
  validateTermProposals,
} from "../../../../apps/worker/src/documents/proposals.ts";
import {
  openTermDecisionPayload,
  sealTermDecisionPayload,
  TermDecisionPayloadError,
} from "../../../../apps/worker/src/documents/term-decision-payloads.ts";
import { draftRecordSummary } from "../../../agent/src/skills/drafts/record-summary.ts";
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
  encodeAgentRequest,
  parseAgentRequest,
  projectLedgerWireSubjectLabel,
  projectVaultWireEvidence,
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

const nonbreakingSpace = "\u00a0";
const maxOcfIdentifier = "🦉".repeat(128);
const invalidOcfIdentifiers = ["", "\0", "\ud800", maxOcfIdentifier + "x"];

async function readLedger(
  request: AgentWireRequest,
  quantities: readonly string[],
  {
    commonId = "common",
    classLabel = "Fictional Common",
    holderId = "holder",
    holderLabel = "Fictional holder",
  } = {},
) {
  // Reuse the Equity class fixture's original 3:2 conversion right.
  const asOf = "2024-03-01";
  // Imported JSON's inferred union adds optional undefined keys. Equity validates
  // the actual OCF objects when the skill reads the fixture.
  const [issuer, common, preferred] = classes.records;
  const rights = preferred.conversion_rights;
  if (!rights) throw new Error("Expected a fictional conversion right");
  const incorporation = [
    issuer,
    {
      ...common,
      id: commonId,
      name: classLabel,
      initial_shares_authorized: "UNLIMITED",
    },
    {
      ...preferred,
      conversion_rights: rights.map((right) => ({
        ...right,
        converts_to_stock_class_id: commonId,
      })),
    },
    {
      id: holderId,
      object_type: "STAKEHOLDER",
      stakeholder_type: "INSTITUTION",
      name: { legal_name: holderLabel },
    },
  ] as unknown as Payload[];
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
    stakeholder_id: holderId,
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
      issuance(commonId, "future-2", "1", "2024-04-01"),
      issuance(commonId, "common-lot", quantities[0], asOf),
    ],
    ...Array.from({ length: 7 }, (_, index) => [
      issuance(commonId, `future-${index + 3}`, "1", "2024-04-01"),
    ]),
    [issuance("preferred", "preferred-lot", quantities[1], asOf)],
  ];
  if (request.command.task !== "equity_cap_table") {
    throw new Error("Expected an equity cap table request");
  }
  const { revision, question, output } = request.command;
  const grant = issuedGrant(request);
  const result = await answerLedger(
    grant,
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

  if (output === "record_summary") {
    const draft = draftRecordSummary(grant, {
      ledger: { grant, answer: result, revision, asOf },
    });
    if (draft.status !== "draft" || !draft.capitalization) {
      throw new Error("Expected a T25 record draft with ledger evidence");
    }
    expect(draft.capitalization.measure).toBe(result.question.kind);
    return {
      question: result.question,
      value: draft.capitalization.value,
      evidence: draft.capitalization.citation,
    };
  }

  const subjectLabel = result.presentation
    ? projectLedgerWireSubjectLabel(result.presentation.subjectLabel)
    : undefined;
  return {
    question: result.question,
    value: result.value,
    evidence: result.evidence,
    ...(subjectLabel === undefined ? {} : { subjectLabel }),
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
        field: "party",
        value: source.quote,
        source,
      })),
      decisions: terms.map(({ quote }, index) => ({
        decisionId: id(document * 1000 + index),
        proposalIndex: index,
        action: "confirm",
        actorId: scope.userId,
        createdAt: "2026-12-01T00:00:00Z",
        reviewedValue: quote,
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
        ({ review }) =>
          review.versionId === target.versionId && review.page === target.page,
      )?.review,
    }),
  };
  const grant = issuedGrant(request);
  const answer = await answerVaultQuestion(readers, grant, {
    tool: "read_vault",
    input: { query },
  });
  expect(answer.status).toBe("grounded");
  return { answer, grant };
}

function projectRead(
  output: "answer" | "record_summary",
  { answer, grant }: Awaited<ReturnType<typeof readVault>>,
) {
  let projected;
  if (output === "record_summary") {
    const currentVersions = new Map([
      [id(6), id(16)],
      [id(7), id(17)],
    ]);
    const draft = draftRecordSummary(grant, {
      vault: { grant, answer, currentVersions },
    });
    if (draft.status !== "draft" || !draft.documents) {
      throw new Error("Expected a T25 record draft with vault evidence");
    }
    projected = projectVaultWireEvidence(draft.documents);
  } else {
    projected = projectVaultWireEvidence(answer);
  }
  if (!projected) throw new Error("Expected valid wire evidence");
  return projected;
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
  const read = await readVault(
    request,
    pages,
    [hit, overlap, pages[1].hit],
    "Fee",
  );
  expect(read.answer.original).toHaveLength(3);
  expect(read.answer.reviewed).toHaveLength(256);
  return read;
}

async function repeatedVault(request: AgentWireRequest) {
  const { hit, review } = reviewedPage(6);
  const quote = "A🦉A🦉";
  const pageText = "A🦉A🦉A🦉|A🦉A🦉|A🦉A🦉";
  const hits = [
    { start: 0, end: 3 },
    { start: 0, end: 6 },
    { start: 3, end: 9 },
    { start: 17, end: 23 },
  ].map(({ start, end }) => ({
    ...hit,
    source: { ...hit.source, start, end },
    snippet: "🦉",
    snippetStart: start + 1,
  }));
  const audited = {
    ...review,
    pageCount: 17,
    pageText,
    proposalCount: 2,
    proposals: [3, 17].map((start) => ({
      field: "party",
      value: quote,
      source: { page: 1, start, end: start + quote.length, quote },
    })),
    decisions: [
      { ...review.decisions[0], reviewedValue: quote },
      {
        ...review.decisions[1],
        action: "correct",
        reviewedValue: "Fictional 🦉",
      },
    ],
  };
  const sparseHit = {
    ...hit,
    source: { ...hit.source, page: 17, start: 0, end: 3 },
    snippet: "🦉",
    snippetStart: 1,
  };
  const sparseReview = { ...audited, page: 17, pageText: "X🦉" };
  return readVault(
    request,
    [
      { hit, review: audited },
      { hit: sparseHit, review: sparseReview },
    ],
    [...hits, sparseHit],
    "🦉",
  );
}

async function gappedVault(
  request: AgentWireRequest,
  quote: string,
  pageText: string,
) {
  const { hit, review } = reviewedPage(6);
  const last = pageText.lastIndexOf(quote);
  const hits = [0, last].map((start) => ({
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
        field: "party",
        value: quote,
        source: { page: 1, start: last, end: last + quote.length, quote },
      },
    ],
    decisions: [{ ...review.decisions[0], reviewedValue: quote }],
  };
  return readVault(request, [{ hit, review: audited }], hits, quote);
}

function vaultEvent(
  output: "answer" | "record_summary",
  vault: ReturnType<typeof projectRead>,
): AgentWireEvent {
  return {
    type: "final",
    result:
      output === "answer"
        ? { kind: "vault_answer", vault }
        : { kind: "record_draft", ledger: null, vault, partialSearch: false },
  };
}

async function rejectVaultEvidence(
  request: AgentWireRequest,
  output: "answer" | "record_summary",
  evidence: ReturnType<typeof projectRead>,
) {
  expect(projectVaultWireEvidence(evidence)).toBeUndefined();
  await rejectFrame(request, vaultEvent(output, evidence));
}

describe("ledger subject answers", () => {
  it.each([
    {
      kind: "holder",
      selector: nonbreakingSpace,
      label: "",
      expectedLabel: "",
    },
    {
      kind: "class",
      selector: nonbreakingSpace,
      label: nonbreakingSpace,
      expectedLabel: nonbreakingSpace,
    },
    {
      kind: "holder",
      selector: maxOcfIdentifier,
      label: "🦉".repeat(100),
      expectedLabel: "🦉".repeat(100),
    },
    {
      kind: "class",
      selector: maxOcfIdentifier,
      label: "x".repeat(199) + "🦉",
      expectedLabel: "x".repeat(199),
    },
  ] as const)(
    "preserves the selected $kind identifier and valid label text",
    async ({ kind, selector, label, expectedLabel }) => {
      const request = {
        version: 1,
        binding: bind("equity_cap_table"),
        command: {
          task: "equity_cap_table",
          output: "answer",
          revision: "10",
          asOf: "2024-03-01",
          question: { kind, id: selector },
        },
      } satisfies AgentWireRequest;
      const encoded = encodeAgentRequest(request);
      if (!encoded) throw new Error("Expected a valid typed selection");
      expect(parseAgentRequest(encoded)).toEqual(request);

      const fixture =
        kind === "holder"
          ? { holderId: selector, holderLabel: label }
          : { commonId: selector, classLabel: label };
      const ledger = await readLedger(request, ["10", "3"], fixture);
      expect(ledger).toMatchObject({
        question: { kind, id: selector },
        subjectLabel: expectedLabel,
      });
      expect(ledger.evidence.lines).toContainEqual(
        expect.objectContaining({ ocfId: selector, kind: "answer" }),
      );
      await roundTrip(request, ledgerEvent("answer", ledger));

      for (const invalidId of invalidOcfIdentifiers) {
        const invalid = {
          ...request,
          command: { ...request.command, question: { kind, id: invalidId } },
        };
        expect(encodeAgentRequest(invalid)).toBeUndefined();
        const raw = new TextEncoder().encode(JSON.stringify(invalid));
        expect(parseAgentRequest(raw)).toBeUndefined();
      }

      for (const subjectLabel of [
        "x".repeat(201),
        "\0",
        "\ud800",
        "x".repeat(199) + "\ud800",
      ]) {
        await rejectFrame(
          request,
          ledgerEvent("answer", { ...ledger, subjectLabel }),
        );
      }
    },
  );
});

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
        invalidShares: [
          "29/0",
          "29/02",
          "29/-2",
          "029",
          "14.5",
          `${"1".repeat(513)}/2`,
        ],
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

    it.each([nonbreakingSpace, maxOcfIdentifier])(
      "preserves the T23 reporting basis and exact OCF citations",
      async (commonId) => {
        const request = {
          version: 1,
          binding: bind("equity_cap_table"),
          command: {
            task: "equity_cap_table",
            output,
            revision: "10",
            asOf: "2024-03-01",
            question: { kind: "fully_diluted" },
          },
        } satisfies AgentWireRequest;
        const ledger = await readLedger(request, ["10", "3"], { commonId });
        expect(ledger.value).toEqual({
          unit: "common-equivalent shares",
          shares: "29/2",
          basisClassId: commonId,
        });
        expect(ledger.evidence.lines).toContainEqual(
          expect.objectContaining({
            ocfId: commonId,
            objectType: "STOCK_CLASS",
            kind: "answer",
          }),
        );
        await roundTrip(request, ledgerEvent(output, ledger));

        const [first, ...rest] = ledger.evidence.lines;
        for (const invalidId of invalidOcfIdentifiers) {
          await rejectFrame(
            request,
            ledgerEvent(output, {
              ...ledger,
              evidence: {
                ...ledger.evidence,
                lines: [{ ...first, ocfId: invalidId }, ...rest],
              },
            }),
          );
          await rejectFrame(
            request,
            ledgerEvent(output, {
              ...ledger,
              value: {
                unit: "common-equivalent shares",
                shares: "29/2",
                basisClassId: invalidId,
              },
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
        [first, { ...second, rowId: "🦉".repeat(129) }, ...rest],
        [first, { ...second, ocfId: "🦉".repeat(129) }, ...rest],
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

    it("projects T24 Unicode spans across sparse pages", async () => {
      const request = {
        version: 1,
        binding: bind("vault_read"),
        command: { task: "vault_read", question: "🦉", output },
      } satisfies AgentWireRequest;
      const read = await repeatedVault(request);
      const vault = projectRead(output, read);
      expect(
        vault.original.map(({ page, start, end, quote }) => [
          page,
          start,
          end,
          quote,
        ]),
      ).toEqual([
        [1, 0, 3, "A🦉"],
        [1, 0, 6, "A🦉A🦉"],
        [1, 3, 9, "A🦉A🦉"],
        [1, 17, 23, "A🦉A🦉"],
        [17, 0, 3, "X🦉"],
      ]);
      const { original, reviewed } = read.answer;
      const originalCounts = original.map(({ occurrence }) => occurrence);
      expect(originalCounts).toEqual([1, 1, 2, 4, 1]);
      expect(vault.original).toEqual(
        original.map(({ occurrence, ...source }) => {
          expect(occurrence).toBeGreaterThan(0);
          return source;
        }),
      );
      expect(reviewed.map(({ occurrence }) => occurrence)).toEqual([2, 4]);
      expect(vault.reviewed).toEqual(
        reviewed.map(({ occurrence, ...review }) => {
          expect(occurrence).toBeGreaterThan(0);
          return review;
        }),
      );
      expect(vault.reviewed[1]).toMatchObject({
        quote: "A🦉A🦉",
        action: "correct",
        reviewedValue: "Fictional 🦉",
      });
      await roundTrip(request, vaultEvent(output, vault));
    });

    it.each([
      { quote: "aa", pages: ["aaXaa", "aaaaa"], counts: [2, 4] },
      { quote: "ab", pages: ["abXXXab", "abXabab"], counts: [2, 3] },
    ])(
      "projects the same $quote spans from pages with different counts",
      async ({ quote, pages, counts }) => {
        const request = {
          version: 1,
          binding: bind("vault_read"),
          command: { task: "vault_read", question: quote, output },
        } satisfies AgentWireRequest;
        const sparse = await gappedVault(request, quote, pages[0]);
        const dense = await gappedVault(request, quote, pages[1]);
        for (const [index, { answer }] of [sparse, dense].entries()) {
          expect(answer.original.map(({ occurrence }) => occurrence)).toEqual([
            1,
            counts[index],
          ]);
          expect(answer.reviewed.map(({ occurrence }) => occurrence)).toEqual([
            counts[index],
          ]);
        }

        const vault = projectRead(output, dense);
        const sparseVault = projectRead(output, sparse);
        expect(sparseVault).toEqual(vault);
        await roundTrip(request, vaultEvent(output, sparseVault));
        await roundTrip(request, vaultEvent(output, vault));

        const [first, last] = vault.original;
        const [term] = vault.reviewed;
        const event = (evidence: typeof vault) => vaultEvent(output, evidence);
        for (const occurrence of [1, 2, 3, 4, null, "2"]) {
          const original = [first, { ...last, occurrence }];
          const reviewed = [{ ...term, occurrence }];
          await rejectFrame(request, event({ ...vault, original }));
          await rejectFrame(request, event({ ...vault, reviewed }));
        }
      },
    );

    it("preserves stored titles and exact T24 citation text", async () => {
      const request = {
        version: 1,
        binding: bind("vault_read"),
        command: { task: "vault_read", question: "Fee", output },
      } satisfies AgentWireRequest;
      const { hit, review } = reviewedPage(6);
      const title = "\u00A0";
      const quote = "\u00A0Fee 🦉\u200B ";
      const reviewedValue = quote.trim();
      const source = { ...hit.source, end: quote.length };
      const termSource = {
        page: source.page,
        start: 1,
        end: source.end - 1,
        quote: reviewedValue,
      };
      const excerpt = { ...hit, title, source, snippetStart: 1 };
      const audited = {
        ...review,
        pageText: quote,
        proposalCount: 1,
        proposals: [
          {
            ...review.proposals[0],
            value: reviewedValue,
            source: termSource,
          },
        ],
        decisions: [{ ...review.decisions[0], reviewedValue }],
      };
      const read = await readVault(
        request,
        [{ hit: excerpt, review: audited }],
        [excerpt],
        "Fee",
      );
      const original = { ...source, title, quote };
      const reviewed = {
        ...original,
        ...termSource,
        field: "party",
        decisionId: review.decisions[0].decisionId,
        action: "confirm",
        reviewedValue,
      } as const;
      expect(read.answer.original).toMatchObject([original]);
      expect(read.answer.reviewed).toMatchObject([reviewed]);

      const vault = projectRead(output, read);
      expect(vault).toEqual({ original: [original], reviewed: [reviewed] });
      await roundTrip(request, vaultEvent(output, vault));

      for (const invalid of [
        { ...vault, reviewed: [{ ...reviewed, title: " " + title }] },
        {
          ...vault,
          reviewed: [
            {
              ...reviewed,
              action: "correct" as const,
              quote: title,
              start: 0,
              end: 1,
            },
          ],
        },
        { original: [{ ...original, quote: title, end: 1 }], reviewed: [] },
      ]) {
        expect(projectVaultWireEvidence(invalid)).toBeUndefined();
        await rejectFrame(request, vaultEvent(output, invalid));
      }
    });

    it("enforces T24 title, quote and excerpt bounds", async () => {
      const request = {
        version: 1,
        binding: bind("vault_read"),
        command: { task: "vault_read", question: "🦉", output },
      } satisfies AgentWireRequest;
      const { hit, review } = reviewedPage(6);
      const title = "🦉".repeat(255);
      const quote = "🦉".repeat(255) + "AB";
      const reviewedValue = "🦉".repeat(255) + "CD";
      const page = 256;
      const end = 65_536;
      const start = end - 2_048;
      const excerpt = {
        ...hit,
        title,
        source: { ...hit.source, page, start, end },
        snippet: "🦉",
        snippetStart: start,
      };
      const audited = {
        ...review,
        page,
        pageCount: page,
        pageText: "x".repeat(start) + quote.padEnd(2_048, "x"),
        proposalCount: 1,
        proposals: [
          {
            ...review.proposals[0],
            value: quote,
            source: { page, start, end: start + quote.length, quote },
          },
        ],
        decisions: [
          { ...review.decisions[0], action: "correct", reviewedValue },
        ],
      };
      const read = await readVault(
        request,
        [{ hit: excerpt, review: audited }],
        [excerpt],
        "🦉",
      );
      const vault = projectRead(output, read);
      const [original] = vault.original;
      const [reviewed] = vault.reviewed;
      expect(original).toMatchObject({ title, page, start, end });
      expect(original.quote).toHaveLength(2_048);
      expect(reviewed).toMatchObject({ action: "correct", reviewedValue });
      expect(reviewed.quote).toHaveLength(512);
      expect(reviewed.reviewedValue).toHaveLength(512);
      await roundTrip(request, vaultEvent(output, vault));

      const oversizedReview = {
        ...vault,
        reviewed: [
          {
            ...reviewed,
            quote: original.quote.slice(0, 513),
            end: reviewed.start + 513,
          },
        ],
      };
      const oversizedOriginal = {
        ...vault,
        original: [
          { ...original, start: start - 1, quote: "x" + original.quote },
        ],
      };
      const invalidTitles = ["", "x\0", "\uD800", "x".repeat(256)];
      const invalidValues = [quote + "x", "", "\u00A0", "\uD800"];
      for (const invalid of [
        oversizedReview,
        oversizedOriginal,
        ...invalidValues.map((reviewedValue) => ({
          ...vault,
          reviewed: [{ ...reviewed, reviewedValue }],
        })),
        ...invalidTitles.map((title) => ({
          original: [{ ...original, title }],
          reviewed: [{ ...reviewed, title }],
        })),
      ]) {
        expect(projectVaultWireEvidence(invalid)).toBeUndefined();
        await rejectFrame(request, vaultEvent(output, invalid));
      }
    });

    it("enforces unique reviewed terms and visible corrections", async () => {
      const request = {
        version: 1,
        binding: bind("vault_read"),
        command: { task: "vault_read", question: "Fee", output },
      } satisfies AgentWireRequest;
      const { hit, review } = reviewedPage(6);
      const [proposal] = review.proposals;
      const [confirmation, correction] = review.decisions;
      const invisible = "\u200B";
      const correctedValue = "Fictional jurisdiction";
      const audited = {
        ...review,
        proposalCount: 2,
        proposals: [proposal, { ...proposal, field: "governingLaw" }],
        decisions: [
          confirmation,
          { ...correction, action: "correct", reviewedValue: correctedValue },
        ],
      };
      const vault = projectRead(
        output,
        await readVault(request, [{ hit, review: audited }], [hit], "Fee"),
      );
      expect(vault.reviewed).toMatchObject([
        { action: "confirm", reviewedValue: proposal.value },
        { action: "correct", reviewedValue: correctedValue },
      ]);
      await roundTrip(request, vaultEvent(output, vault));

      const [confirmed, corrected] = vault.reviewed;
      for (const reviewed of [
        [confirmed, { ...corrected, field: confirmed.field }],
        [confirmed, { ...corrected, decisionId: confirmed.decisionId }],
        [confirmed, { ...corrected, reviewedValue: invisible }],
      ]) {
        const invalid = { ...vault, reviewed };
        expect(projectVaultWireEvidence(invalid)).toBeUndefined();
        await rejectFrame(request, vaultEvent(output, invalid));
      }
    });

    it("matches M1 proposals and both review actions through T24", async () => {
      const request = {
        version: 1,
        binding: bind("vault_read"),
        command: { task: "vault_read", question: "Party", output },
      } satisfies AgentWireRequest;
      const terms: {
        source: string;
        expected: string;
        correct?: true;
        denied?: string[];
        mismatchedConfirmations?: string[];
        invalidQuotes?: string[];
      }[] = [
        {
          source: "Party: Fictional\u0000Party 🦉",
          expected: "Fictional\u0000Party 🦉",
          mismatchedConfirmations: ["Fictional\u0000Party 🦅"],
          invalidQuotes: ["\u00A0Fictional 🦉", "🦉\u200B"],
        },
        {
          source: "Party: Fictional Reviewer",
          expected: "\u00A0Fictional\u0000Party 🦉\u200B ",
          correct: true,
          denied: ["", "\u0085\u200B\u0000", "\uD800", "🦉".repeat(256) + "x"],
        },
        {
          source: "Governing Law: 架空の管轄",
          expected: "架空の管轄",
        },
        { source: "Notice Period: 30 days", expected: "30 days" },
        { source: "Renewal: Option A", expected: "Option A" },
        { source: "Termination: By notice", expected: "By notice" },
        { source: "Assignment: With consent", expected: "🦉", correct: true },
        { source: "Discount: 12.5%", expected: "12.5%" },
        {
          source: "Effective Date: February 29, 2024",
          expected: "2024-02-29",
          mismatchedConfirmations: ["2024-03-01", "February 29, 2024"],
          invalidQuotes: [
            "February 29, 2025",
            "Feb 29, 2024",
            "0000-01-01",
            "2024-2-29",
            " 2024-02-29",
          ],
        },
        {
          source: "Effective Date: 2024-03-01",
          expected: "2028-02-29",
          correct: true,
          denied: [
            "2025-02-29",
            "0000-02-29",
            "February 29, 2028",
            "2028-02-29\n",
          ],
        },
        {
          source: "Execution Date: aPrIl\t5,\t2024",
          expected: "2024-04-05",
        },
        {
          source: "Execution Date: 2024-03-02",
          expected: "0001-01-01",
          correct: true,
          denied: ["2028-2-29"],
        },
        {
          source: "Expiration Date: 2024-03-08",
          expected: "2024-03-08",
        },
        {
          source: "Expiration Date: 2024-03-03",
          expected: "9999-12-31",
          correct: true,
          denied: ["10000-01-01"],
        },
        {
          source: "Renewal Date: 2024-03-04",
          expected: "2029-03-04",
          correct: true,
          denied: ["\u200B2029-03-04"],
        },
        {
          source: "Amount: USD\t1,200.0500",
          expected: "USD 1200.0500",
          mismatchedConfirmations: ["USD 1200.0501", "USD\t1,200.0500"],
          invalidQuotes: ["Fee", "USD 01", "usd 1", "USD 12,00", "USD 1\0"],
        },
        {
          source: "Amount: USD 1",
          expected: "USD -123456789012345678901234.123456789012",
          correct: true,
          denied: [
            "USD 1234567890123456789012345",
            "USD 0.1234567890123",
            "USD 1,000",
            "USD 2e3",
          ],
        },
        {
          source: "Liability Cap: USD 2",
          expected: "JPY -0.00",
          correct: true,
          denied: ["\u200BUSD 2", "USD  2", "USD\t2", "USD 2\n", "USD 2\0"],
        },
        {
          source: "Valuation Cap: USD 3",
          expected: "EUR 2.000",
          correct: true,
          denied: ["EUR 02", "eur 2", "CHF 2", "EUR +2"],
        },
      ];
      const pageText = terms.map(({ source }) => source).join("\n");
      const pages = [{ page: 1, text: pageText }];
      const payload = serializeExtractionPayloads(
        pages,
        extractTermProposals(pages),
        "text",
      );
      const { proposals } = readExtractionPayloads(
        payload.textBytes,
        payload.suggestionsBytes,
        payload.metadata,
      );
      expect(proposals).toHaveLength(terms.length);

      const { hit, review } = reviewedPage(6);
      const excerpt = {
        ...hit,
        source: { ...hit.source, end: pageText.length },
        snippet: "Party",
      };
      const key = new Uint8Array(32).fill(7);
      const { documentId, versionId } = excerpt.source;
      const contexts = terms.map(({ correct }, proposalIndex) => ({
        companyId: scope.companyId,
        documentId,
        versionId,
        purpose: "decision" as const,
        action: correct ? ("correct" as const) : ("confirm" as const),
        actorId: scope.userId,
        decisionId: id(6000 + proposalIndex),
        proposalIndex,
      }));
      try {
        const decisions = contexts.map((context, index) => {
          const { action, actorId, decisionId, proposalIndex } = context;
          const submission =
            action === "confirm"
              ? { action }
              : { action, correction: terms[index].expected };
          const sealed = sealTermDecisionPayload(
            key,
            context,
            proposals,
            submission,
          );
          const { reviewedValue } = openTermDecisionPayload(
            key,
            context,
            proposals,
            sealed,
          );
          if (reviewedValue === null) {
            throw new Error("Expected a reviewed value");
          }
          return {
            action,
            actorId,
            decisionId,
            proposalIndex,
            reviewedValue,
            createdAt: review.decisions[0].createdAt,
          };
        });
        const audited = {
          ...review,
          pageText,
          proposalCount: proposals.length,
          proposals: [...proposals],
          decisions,
        };
        const read = await readVault(
          request,
          [{ hit: excerpt, review: audited }],
          [excerpt],
          "Party",
        );
        const vault = projectRead(output, read);
        expect(vault.original[0].quote).toBe(pageText);
        expect(vault.reviewed).toMatchObject(
          proposals.map(({ field, source }, index) => ({
            ...source,
            field,
            action: decisions[index].action,
            reviewedValue: terms[index].expected,
          })),
        );
        await roundTrip(request, vaultEvent(output, vault));

        for (const [index, fixture] of terms.entries()) {
          const term = vault.reviewed[index];
          for (const reviewedValue of fixture.denied ?? []) {
            expect(() =>
              sealTermDecisionPayload(key, contexts[index], proposals, {
                action: "correct",
                correction: reviewedValue,
              }),
            ).toThrow(TermDecisionPayloadError);
            await rejectVaultEvidence(request, output, {
              ...vault,
              reviewed: [{ ...term, reviewedValue }],
            });
          }
          for (const reviewedValue of fixture.mismatchedConfirmations ?? []) {
            await rejectVaultEvidence(request, output, {
              ...vault,
              reviewed: [{ ...term, reviewedValue }],
            });
          }
          for (const quote of fixture.invalidQuotes ?? []) {
            const source = {
              page: term.page,
              start: 0,
              end: quote.length,
              quote,
            };
            const value = term.field === "party" ? quote : term.reviewedValue;
            expect(() =>
              validateTermProposals(
                [{ page: source.page, text: quote }],
                JSON.stringify([{ field: term.field, value, source }]),
              ),
            ).toThrow("Invalid term proposal response");
            for (const action of ["confirm", "correct"] as const) {
              const reviewedValue =
                action === "confirm" ? value : term.reviewedValue;
              await rejectVaultEvidence(request, output, {
                original: [{ ...vault.original[0], ...source }],
                reviewed: [{ ...term, ...source, action, reviewedValue }],
              });
            }
          }
        }
      } finally {
        key.fill(0);
      }
    });

    it("round-trips T24 reviews and rejects forged evidence", async () => {
      const request = {
        version: 1,
        binding: bind("vault_read"),
        command: { task: "vault_read", question: "Fee", output },
      } satisfies AgentWireRequest;
      const vault = projectRead(output, await reviewedVault(request));
      const event = (evidence: typeof vault) => vaultEvent(output, evidence);
      await roundTrip(request, event(vault));

      const [first, overlapping, second] = vault.original;
      const invalidSpan = {
        ...vault,
        original: [{ ...first, end: first.end + 1 }, overlapping, second],
      };
      expect(projectVaultWireEvidence(invalidSpan)).toBeUndefined();
      await rejectFrame(request, event(invalidSpan));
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
              field: "governingLaw",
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
