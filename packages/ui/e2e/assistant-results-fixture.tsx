import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AssistantResults,
  type AssistantCitationLocator,
  type AssistantResult,
  type FinancingProposal,
} from "../../../apps/web/components/agent/results";
import {
  encodeAssistantBrowserFrame,
  readAssistantBrowserStream,
} from "../../../apps/web/lib/agent/stream/browser";
import "./fixtures.css";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const day = "2027-01-14";
const hostile = '<img src=x onerror="alert(1)"> javascript:alert(1)';
const documentVersion = {
  documentId: id(1),
  versionId: id(2),
  title: hostile,
};
const originalAmount = "USD 1,000.00";
const firstQuote = `${originalAmount}\n🦉 ${hostile}`;
const vault = {
  original: [
    {
      ...documentVersion,
      page: 1,
      quote: firstQuote,
      start: 3,
      end: 3 + firstQuote.length,
    },
    {
      ...documentVersion,
      page: 17,
      quote: "🦉",
      start: 30,
      end: 32,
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
} satisfies Extract<AssistantResult, { kind: "vault_answer" }>["vault"];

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
} satisfies Extract<AssistantResult, { kind: "ledger_answer" }>["ledger"];

const proposal = {
  cash: "9007199254740993.000001",
  valuation: null,
  valuationBasis: "pre-money",
  poolKind: "minimum",
  poolValue: "5.2500",
  poolTiming: "post-money",
  leadCash: null,
} satisfies FinancingProposal;

const results: Record<string, AssistantResult> = {
  ledger: { kind: "ledger_answer", ledger },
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

function Fixture({
  result,
  interactive,
}: {
  result: AssistantResult;
  interactive: boolean;
}) {
  const [citation, setCitation] = useState<AssistantCitationLocator>();
  const [handoff, setHandoff] = useState<Readonly<FinancingProposal>>();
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
  const query = new URLSearchParams(window.location.search);
  const name = query.get("result") ?? "ledger";
  if (!Object.hasOwn(results, name)) throw new Error("Unknown result fixture");
  const result = results[name];
  const stream = new ReadableStream<Uint8Array>({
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
      const root = document.getElementById("root");
      if (!root) throw new Error("Missing result mount");
      createRoot(root).render(
        <Fixture result={event.result} interactive={!query.has("readonly")} />,
      );
    }
  }
}

void mount();
