import * as React from "react";
import { createRoot } from "react-dom/client";
import { AssistantResults } from "../../../apps/web/components/agent/results";
import {
  encodeAssistantBrowserFrame,
  readAssistantBrowserStream,
} from "../../../apps/web/lib/agent/stream/browser";
import "./fixtures.css";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const day = "2027-01-14";
const hostile = '<img src=x onerror="alert(1)"> javascript:alert(1)';
const documentVersion = {
  documentId: id(1),
  versionId: id(2),
  title: hostile,
};
const originalAmount = "USD 1,000.00";
const firstQuote = `${originalAmount}\n🦉 ${hostile}`;
const sparseSpan = { page: 17, quote: "🦉", start: 30, end: 32 };
const vault = {
  original: [
    {
      ...documentVersion,
      page: 1,
      quote: firstQuote,
      start: 3,
      end: 3 + firstQuote.length,
    },
    { ...documentVersion, ...sparseSpan },
    {
      ...documentVersion,
      ...sparseSpan,
      documentId: id(12),
      versionId: id(13),
    },
  ],
  reviewed: [
    {
      ...documentVersion,
      page: 1,
      start: 3,
      end: 3 + originalAmount.length,
      quote: originalAmount,
      field: "amount",
      decisionId: id(3),
      action: "correct",
      reviewedValue: "USD 1100.25",
    },
    {
      ...documentVersion,
      page: 1,
      start: 7,
      end: 7 + originalAmount.length - 4,
      quote: originalAmount.slice(4),
      field: "party",
      decisionId: id(4),
      action: "confirm",
      reviewedValue: originalAmount.slice(4),
    },
  ],
};

const ledger = {
  question: { kind: "fully_diluted" },
  value: {
    unit: "common-equivalent shares",
    shares: "9007199254740993/7",
    basisClassId: hostile,
  },
  evidence: {
    revision: "9223372036854775807",
    asOf: day,
    lines: [
      {
        rowId: hostile,
        ocfId: "Example stock issuance",
        objectType: "TX_STOCK_ISSUANCE",
        postedRevision: "9007199254740994",
        position: 8,
        kind: "answer",
      },
      {
        rowId: id(5),
        ocfId: "Example stock repurchase",
        objectType: "TX_STOCK_REPURCHASE",
        postedRevision: "9007199254740994",
        position: 9,
        kind: "replay",
      },
    ],
  },
};

function ledgerWithBasis(basisClassId) {
  return {
    ...ledger,
    value: { unit: "common-equivalent shares", shares: "29/2", basisClassId },
    evidence: {
      ...ledger.evidence,
      lines: [
        {
          ...ledger.evidence.lines[0],
          ocfId: basisClassId,
          objectType: "STOCK_CLASS",
        },
        { ...ledger.evidence.lines[1], ocfId: "o".repeat(256) },
      ],
    },
  };
}

const invisibleBasisLedger = ledgerWithBasis("\u00a0");

const unicodeClassLedger = {
  ...ledger,
  value: {
    unit: "common-equivalent shares",
    shares: "29/2",
    basisClassId: "caf\u00e9",
  },
  evidence: {
    ...ledger.evidence,
    lines: [
      {
        ...ledger.evidence.lines[0],
        ocfId: "caf\u00e9",
        objectType: "STOCK_CLASS",
      },
      {
        ...ledger.evidence.lines[1],
        ocfId: "cafe\u0301",
        objectType: "STOCK_CLASS",
        kind: "answer",
      },
    ],
  },
};

const proposal = {
  cash: "9007199254740993.000001",
  valuation: null,
  valuationBasis: "pre-money",
  poolKind: "minimum",
  poolValue: "5.2500",
  poolTiming: "post-money",
  leadCash: null,
};

const results = {
  ledger: { kind: "ledger_answer", ledger },
  invisibleBasis: { kind: "ledger_answer", ledger: invisibleBasisLedger },
  invisibleBasisDraft: {
    kind: "record_draft",
    ledger: invisibleBasisLedger,
    vault: null,
    partialSearch: false,
  },
  literalBasis: {
    kind: "ledger_answer",
    ledger: ledgerWithBasis("ID code points (U+00A0)"),
  },
  mixedBasisDraft: {
    kind: "record_draft",
    ledger: ledgerWithBasis("A\u200bB"),
    vault: null,
    partialSearch: false,
  },
  spacedBasis: {
    kind: "ledger_answer",
    ledger: ledgerWithBasis(" A  B "),
  },
  unicodeBasis: { kind: "ledger_answer", ledger: unicodeClassLedger },
  unicodeBasisDraft: {
    kind: "record_draft",
    ledger: {
      ...unicodeClassLedger,
      value: { ...unicodeClassLedger.value, basisClassId: "cafe\u0301" },
    },
    vault: null,
    partialSearch: false,
  },
  invisibleHolder: {
    kind: "ledger_answer",
    ledger: {
      ...ledger,
      question: { kind: "holder", id: "\u2800\u{e0100}" },
      subjectLabel: "\u200b",
      value: { unit: "shares", shares: "7" },
    },
  },
  long: {
    kind: "ledger_answer",
    ledger: {
      ...ledger,
      question: { kind: "holder", id: "a".repeat(256) },
      value: { unit: "shares", shares: "9".repeat(515) },
      evidence: {
        ...ledger.evidence,
        lines: [{ ...ledger.evidence.lines[0], ocfId: "o".repeat(256) }],
      },
    },
  },
  vault: { kind: "vault_answer", vault },
  invisibleTitle: {
    kind: "vault_answer",
    vault: {
      original: [
        { ...vault.original[0], title: "\u00a0" },
        {
          ...vault.original[1],
          documentId: id(9),
          versionId: id(10),
          title: "\u200b",
        },
      ],
      reviewed: [{ ...vault.reviewed[0], title: "\u00a0" }],
    },
  },
  obligations: {
    kind: "obligations_answer",
    obligations: [
      {
        obligationId: id(6),
        revision: 7,
        title: hostile,
        dueOn: day,
        status: "open",
      },
      {
        obligationId: id(7),
        revision: 12,
        title: "Example completed obligation",
        dueOn: day,
        status: "completed",
      },
      {
        obligationId: id(11),
        revision: 3,
        title: "\u200b",
        dueOn: "2027-01-15",
        status: "open",
      },
      {
        obligationId: id(14),
        revision: 7,
        title: hostile,
        dueOn: "2027-01-16",
        status: "open",
      },
    ],
  },
  empty: { kind: "obligations_answer", obligations: [] },
  record: { kind: "record_draft", ledger: null, vault, partialSearch: true },
  ledgerDraft: {
    kind: "record_draft",
    ledger,
    vault: null,
    partialSearch: false,
  },
  financing: { kind: "financing_draft", requiresConfirmation: true, proposal },
  pending: {
    kind: "pending_action",
    actionId: id(8),
    obligationId: id(6),
    obligationRevision: 7,
    evidence: { document_id: id(1), document_version_id: id(2) },
    effect: "close_obligation",
    proposedAt: "2027-01-14T12:34:56.000001Z",
    expiresAt: "2027-01-15T12:34:56.000001Z",
  },
  missing: { kind: "incomplete", reason: "missing_evidence" },
  partial: { kind: "incomplete", reason: "partial_record", vault },
  partialWithoutExcerpts: { kind: "incomplete", reason: "partial_record" },
  unsupported: { kind: "incomplete", reason: "unsupported" },
  denied: { kind: "failure", code: "denied" },
  cancelled: { kind: "failure", code: "cancelled" },
  timeout: { kind: "failure", code: "timeout" },
  budget: { kind: "failure", code: "budget" },
  unavailable: { kind: "failure", code: "unavailable" },
};

function Fixture({ result, interactive }) {
  const [citation, setCitation] = React.useState();
  const [handoff, setHandoff] = React.useState();
  return (
    <main className="p-4">
      <AssistantResults
        result={result}
        onOpenCitation={interactive ? setCitation : undefined}
        onConfirmSimulatorHandoff={interactive ? setHandoff : undefined}
      />
      <output id="citation" hidden>
        {JSON.stringify(citation)}
      </output>
      <output id="handoff" hidden>
        {JSON.stringify(handoff)}
      </output>
    </main>
  );
}

async function mount() {
  const query = new globalThis.URLSearchParams(globalThis.location.search);
  const name = query.get("result") ?? "ledger";
  if (!Object.hasOwn(results, name)) throw new Error("Unknown result fixture");
  const result = results[name];
  const stream = new globalThis.ReadableStream({
    start(controller) {
      controller.enqueue(
        encodeAssistantBrowserFrame(id(90), 0, {
          type: "progress",
          step: "accepted",
        }),
      );
      controller.enqueue(
        encodeAssistantBrowserFrame(id(90), 1, { type: "final", result }),
      );
      controller.close();
    },
  });

  for await (const event of readAssistantBrowserStream(stream)) {
    if (event.type === "final") {
      const root = globalThis.document.getElementById("root");
      if (!root) throw new Error("Missing result mount");
      createRoot(root).render(
        <Fixture result={event.result} interactive={!query.has("readonly")} />,
      );
    }
  }
}

void mount();
