import { agentHistoryDetailSchema } from "@opencharter/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import {
  approval,
  capitalizationRun,
  closureRun,
  edited,
  execution,
  financingRun,
  obligation,
  obligationsRun,
  proposal,
  replacement,
  type Result,
  sampleRun,
  sampleVault,
  vaultRun,
} from "./fixtures";
import { AgentHistoryDetailView } from "./index";

function render(input: unknown) {
  const detail = agentHistoryDetailSchema.parse(input);
  const html = renderToStaticMarkup(<AgentHistoryDetailView detail={detail} />);
  expect(html).not.toMatch(
    /<(?:a|button|form|img|script|iframe)\b| (?:href|src|action)="/u,
  );
  return html;
}

function timestamps(html: string) {
  return Array.from(
    html.matchAll(/<time datetime="([^"]+)"/giu),
    ([, timestamp]) => timestamp,
  );
}

it.each([
  ["queued", "Queued"],
  ["running", "Running"],
  ["succeeded", "Succeeded"],
  ["failed", "Failed"],
  ["cancelled", "Cancelled"],
])("renders %s with status-only authority", (status, label) => {
  const html = render({ ...sampleRun, status });
  expect(html).toContain('aria-label="Agent run details"');
  expect(html).toContain(sampleRun.runId);
  expect(html).toContain("<dt>Task</dt><dd>Document search</dd>");
  expect(html).toContain("<dt>Workspace</dt><dd>Legal</dd>");
  expect(html).toContain(`<dt>Observed run status</dt><dd>${label}</dd>`);
  expect(html).toContain("No additional history is available.");
  expect(html).not.toMatch(/Original input|Recorded tool|Decision record/u);
});

it("separates the accepted command, tool selection and output", () => {
  const accepted = render(vaultRun(null));
  expect(accepted).toContain("<h2>Original input</h2>");
  expect(accepted).toContain("No tool selection is shown in this history.");
  expect(accepted).toContain("No assistant output is shown in this history.");
  const selected = render(vaultRun("selected"));
  expect(selected).toContain("read_vault");
  expect(selected).toContain("<dt>Recorded tool state</dt><dd>Selected</dd>");
  expect(selected).toContain("No assistant output is shown in this history.");
  expect(selected).not.toMatch(/<dd>Completed<\/dd>|Original excerpts/u);
});

const vaultOutputs = [
  ["Document answer", { kind: "vault_answer", vault: sampleVault }],
  [
    "Incomplete answer",
    { kind: "incomplete", reason: "partial_record", vault: sampleVault },
  ],
  [
    "Record summary",
    {
      kind: "record_draft",
      ledger: null,
      vault: sampleVault,
      partialSearch: true,
    },
  ],
] satisfies [string, Result][];

it.each(vaultOutputs)("renders %s with inert citations", (heading, output) => {
  const html = render(vaultRun("completed", output));
  const source = sampleVault.original[0];
  expect(html).toContain("<dt>Recorded tool state</dt><dd>Completed</dd>");
  expect(html).toContain(`>${heading}</h2>`);
  expect(html).toContain(source.versionId);
  expect(html).toContain(`Offset ${source.start}–${source.end}`);
  expect(html).toContain("&lt;Example agreement&gt;");
  const escaped =
    "&lt;a href=&quot;https://example.invalid&quot;&gt;Example&lt;/a&gt;\n  Keep  this";
  expect(html.split(escaped)).toHaveLength(4);
});

it("renders the exact Compliance selection and the cited obligation", () => {
  const html = render(obligationsRun("exact"));
  expect(html).toContain("<dd>Exact obligation</dd>");
  expect(html).toContain("<dt>Obligation revision</dt><dd>3</dd>");
  expect(html).toContain("<dt>Status filter</dt><dd>Open</dd>");
  expect(html).toContain("Example review");
  expect(html.split(obligation.obligationId)).toHaveLength(3);

  const list = render(obligationsRun("list"));
  expect(list).toContain("<dd>Obligation list</dd>");
  expect(list).toContain("<dt>Status filter</dt><dd>Any status</dd>");
  expect(list).not.toContain(obligation.obligationId);
});

it("preserves the capitalization cutoff, revision and OCF ID", () => {
  const html = render(capitalizationRun);
  expect(html).toContain("<dt>Holder ID</dt>");
  expect(html).toContain("holder\\u200b");
  expect(html).toContain(
    "<dt>Ledger revision</dt><dd>9223372036854775807</dd>",
  );
  expect(timestamps(html)).toEqual(["2026-01-31", "2026-01-31"]);
});

it("renders financing assumptions as a draft without handing them off", () => {
  const html = render(financingRun);
  expect(html).toContain("draft_simulation");
  expect(html).toContain("<dt>Tool question</dt>");
  expect(html).toContain("oc-draft");
  expect(html).toContain("USD 100,000.25");
});

it("shows closure evidence, decision lineage and execution", () => {
  const html = render(
    closureRun(
      [
        edited,
        { ...replacement, status: "executed", decision: approval, execution },
      ],
      "succeeded",
    ),
  );
  const [input, versions] = html.split("<ol");
  const [root, next] = versions.split("</li>");
  expect(input).toContain("<h2>Original closure input</h2>");
  expect(input).toContain(proposal.obligationId);
  expect(input).toContain(proposal.evidence.document_id);
  expect(input).toContain(proposal.evidence.document_version_id);
  expect(root).toContain(proposal.actionId);
  expect(root).toContain("Close the obligation");
  expect(root).toContain("<dt>Decision</dt><dd>Edit</dd>");
  expect(root).toContain(edited.decision.decisionId);
  expect(root).toContain(edited.decision.decidedBy);
  expect(root).toContain("<dt>Replacement action ID</dt>");
  expect(root).toContain(replacement.actionId);
  expect(next).toContain(replacement.actionId);
  expect(next).toContain(replacement.evidence.document_id);
  expect(next).toContain(replacement.evidence.document_version_id);
  expect(next).toContain("<dt>Decision</dt><dd>Approve</dd>");
  expect(next).toContain(approval.decisionId);
  expect(next).toContain(approval.decidedBy);
  expect(next).toContain(execution.executionId);
  expect(next).toContain("<dt>Resulting obligation revision</dt><dd>6</dd>");
  expect(timestamps(html)).toEqual(
    expect.arrayContaining([
      proposal.proposedAt,
      proposal.expiresAt,
      edited.decision.decidedAt,
      replacement.proposedAt,
      replacement.expiresAt,
      approval.decidedAt,
      execution.executedAt,
    ]),
  );
  expect(next).toContain("2026-01-01 01:00:00.000002+01:00");
  expect(next).toContain("2026-01-01 00:00:00.000004 UTC");
});

const replacementStates = [
  ["pending", "Pending", null],
  ["approved", "Approved", approval],
  ["rejected", "Rejected", { ...approval, action: "reject" }],
  ["expired", "Expired", null],
  ["cancelled", "Cancelled", approval],
  ["unavailable", "Unavailable", null],
] as const;

it.each(replacementStates)("%s replacement", (status, label, decision) => {
  const action = { ...replacement, status, decision };
  const html = render(closureRun([edited, action]));
  const [, next] = html.split("</li>");
  expect(html).toContain("<dt>Observed run status</dt><dd>Running</dd>");
  expect(next).toContain(`<dt>Observed action state</dt><dd>${label}</dd>`);
  if (decision) {
    expect(next).toContain(decision.decisionId);
    const actionLabel = decision.action === "reject" ? "Reject" : "Approve";
    expect(next).toContain(`<dd>${actionLabel}</dd>`);
  } else {
    expect(next).toContain("No decision is shown in this history.");
  }
  expect(next).toContain("No execution receipt is shown in this history.");
  expect(next).not.toContain("Execution ID");
});
