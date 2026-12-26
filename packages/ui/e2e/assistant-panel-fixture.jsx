import * as React from "react";
import { createRoot } from "react-dom/client";
import { AssistantPanel } from "../../../apps/web/components/agent";
import { createAssistantBrowserTransport } from "../../../apps/web/lib/agent/browser-transport";
import { assistantResultReferenceHeader } from "../../../apps/web/lib/agent/source/protocol";
import { encodeAssistantBrowserFrame } from "../../../apps/web/lib/agent/stream/browser";
import "./fixtures.css";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hostile = '<img src=x onerror="alert(1)"> javascript:alert(1)';
const evidence = { document_id: id(1), document_version_id: id(2) };
const closureLabels = {
  obligationLabel: "Annual report",
  evidenceLabel: "Fictional filing receipt",
};
const workspaces = [
  {
    workspace: "record",
    label: "Company record",
    requests: [
      {
        id: "document",
        label: "Find document evidence",
        command: { task: "vault_read", output: "answer" },
      },
    ],
  },
  {
    workspace: "equity",
    label: "Equity",
    requests: [
      {
        id: "outstanding",
        label: "Outstanding shares",
        command: {
          task: "equity_cap_table",
          revision: "4",
          asOf: "2027-01-14",
          question: { kind: "outstanding" },
          output: "answer",
        },
      },
      {
        id: "assumptions",
        label: "Draft financing assumptions",
        command: { task: "equity_simulation" },
      },
    ],
  },
  {
    workspace: "compliance",
    label: "Compliance",
    requests: [
      {
        id: "report",
        label: "Review the annual report obligation",
        command: { task: "compliance_obligations" },
        complianceSelection: {
          kind: "exact",
          obligationId: id(3),
          revision: 7,
          status: "open",
        },
      },
      {
        id: "closure",
        label: "Propose closing the annual report obligation",
        command: {
          task: "compliance_close",
          obligationId: id(3),
          obligationRevision: 7,
          evidence,
        },
        ...closureLabels,
      },
      {
        id: "other-closure",
        label: "Propose closing the other annual report obligation",
        command: {
          task: "compliance_close",
          obligationId: id(6),
          obligationRevision: 7,
          evidence: { document_id: id(7), document_version_id: id(8) },
        },
        ...closureLabels,
      },
    ],
  },
];

const results = {
  document: {
    kind: "vault_answer",
    vault: {
      original: [
        {
          documentId: id(1),
          versionId: id(2),
          title: "Fictional services agreement",
          page: 2,
          start: 11,
          end: 11 + hostile.length,
          quote: hostile,
        },
      ],
      reviewed: [],
    },
  },
  ledger: {
    kind: "ledger_answer",
    ledger: {
      question: { kind: "outstanding" },
      value: { unit: "shares", shares: "1250000" },
      evidence: {
        revision: "4",
        asOf: "2027-01-14",
        lines: [
          {
            rowId: id(4),
            ocfId: "fictional-stock-issuance",
            objectType: "TX_STOCK_ISSUANCE",
            postedRevision: "2",
            position: 1,
            kind: "answer",
          },
        ],
      },
    },
  },
  draft: {
    kind: "financing_draft",
    requiresConfirmation: true,
    proposal: {
      cash: "1200000",
      valuation: null,
      valuationBasis: null,
      poolKind: null,
      poolValue: null,
      poolTiming: null,
      leadCash: null,
    },
  },
  pending: {
    kind: "pending_action",
    actionId: id(5),
    obligationId: id(3),
    obligationRevision: 7,
    evidence,
    effect: "close_obligation",
    proposedAt: "2027-01-14T12:34:56.000001Z",
    expiresAt: "2027-01-15T12:34:56.000001Z",
  },
  missing: { kind: "incomplete", reason: "missing_evidence" },
  denied: { kind: "failure", code: "denied" },
};

const requests = [];
const params = new globalThis.URLSearchParams(globalThis.location.search);
const deferred = params.has("deferred");
const browser = params.has("browser")
  ? createAssistantBrowserTransport()
  : null;
const reference = "a".repeat(43);
const sourceRequests = [];
let sourceResult;
let resets = 0;

if (browser) {
  const fetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (path, init) => {
    if (path === "/api/agent") {
      const body = await transport(JSON.parse(init.body), init.signal);
      return new globalThis.Response(body, {
        headers: {
          "Content-Type": "application/x-ndjson",
          [assistantResultReferenceHeader]: reference,
        },
      });
    }
    if (path === "/api/agent/source") {
      return new Promise((resolve) => {
        sourceRequests.push({
          body: JSON.parse(init.body),
          signal: init.signal,
          resolve,
        });
      });
    }
    return fetch(path, init);
  };

  const reset = browser.transport.reset;
  browser.transport.reset = () => {
    resets++;
    reset();
  };
}

function transport(input, signal) {
  const call = { input, signal, reads: 0, cancelled: false, sequence: 0 };
  const body = new globalThis.ReadableStream(
    {
      start(controller) {
        call.controller = controller;
      },
      pull() {
        call.reads += 1;
      },
      cancel() {
        call.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );

  requests.push(call);
  return new Promise((resolve) => {
    call.deliver = () => resolve(body);
    if (!deferred) call.deliver();
  });
}

function frame(index, event) {
  const call = requests[index];
  call.controller.enqueue(
    encodeAssistantBrowserFrame(id(90 + index), call.sequence++, event),
  );
}

globalThis.assistantFixture = {
  requests() {
    return requests.map(({ input, signal, reads, cancelled }) => ({
      input,
      aborted: signal.aborted,
      reads,
      cancelled,
    }));
  },
  resetCount() {
    return resets;
  },
  sourceRequests() {
    return sourceRequests.map(({ body, signal }) => ({
      body,
      aborted: signal.aborted,
    }));
  },
  beginSource() {
    const { documentId, versionId, page, start, end } =
      results.document.vault.original[0];
    sourceResult = browser.loadSource(
      { kind: "document_span", documentId, versionId, page, start, end },
      new globalThis.AbortController().signal,
    );
  },
  finishSource() {
    const { body, resolve } = sourceRequests[0];
    const { title, quote } = results.document.vault.original[0];
    resolve(
      globalThis.Response.json({
        ...body.locator,
        title,
        quote,
        versionNumber: 2,
      }),
    );
  },
  sourceResult() {
    return sourceResult;
  },
  deliver(index) {
    requests[index].deliver();
  },
  progress(index, step) {
    frame(index, { type: "progress", step });
  },
  result(index, name) {
    frame(index, { type: "final", result: results[name] });
  },
  malformed(index) {
    requests[index].controller.enqueue(
      new globalThis.TextEncoder().encode('{"injected":"fake error"}\n'),
    );
  },
  close(index) {
    requests[index].controller.close();
  },
};

function Fixture() {
  const [identity, setIdentity] = React.useState("fictional-session-one");
  const [citation, setCitation] = React.useState();
  const [handoff, setHandoff] = React.useState();

  return (
    <main className="max-w-2xl p-4 text-text">
      <button
        className="oc-button"
        onClick={() => {
          setIdentity("fictional-session-two");
          setCitation(undefined);
          setHandoff(undefined);
        }}
      >
        Switch identity
      </button>
      <AssistantPanel
        contextKey={identity}
        workspaces={workspaces}
        transport={browser?.transport ?? transport}
        onOpenCitation={setCitation}
        onConfirmSimulatorHandoff={setHandoff}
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

const root = globalThis.document.getElementById("root");
createRoot(root).render(<Fixture />);
