import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { finding } from "../../../../lib/agent/findings/contracts.ts";
import { FindingCard } from "./card.tsx";

const company = "00000000-0000-4000-8000-000000000001";
const id = "00000000-0000-4000-8000-000000000002";
const source = "00000000-0000-4000-8000-000000000003";
const document = "00000000-0000-4000-8000-000000000004";
const version = "00000000-0000-4000-8000-000000000005";
const base = {
  company_id: company,
  workspace_scope: "equity",
  finding_id: id,
  version: 3,
  term_field: null,
  source_id: source,
  deadline: null,
  severity: "medium",
  last_detected_at: "2027-01-01T12:34:56.123456Z",
};

it("renders an exact Vault link only for eligible evidence in the page", () => {
  const row = finding.parse({
    ...base,
    kind: "signature_evidence_missing",
    document_id: document,
    document_version_id: version,
    proposed_next_step:
      "Ask counsel to verify signature evidence for this instrument version.",
  });
  const html = renderToStaticMarkup(<FindingCard row={row} />);
  const href = `/equity/vault/${document}/versions/${version}`;
  expect(html).toContain(`href="${href}"`);
  expect(html).toContain("2027-01-01T12:34:56.123456Z");
  expect(html).toContain("Unknown");
  expect(html).toContain("Unassigned");
  expect(html).not.toContain("Dismiss finding");

  const unavailable = finding.parse({
    ...base,
    kind: "instrument_evidence_unavailable",
    document_id: null,
    document_version_id: null,
    proposed_next_step: "Verify access to the linked instrument version.",
  });
  const staleCard = <FindingCard row={unavailable} />;
  const unavailableHtml = renderToStaticMarkup(staleCard);
  expect(unavailableHtml).toContain(source);
  expect(unavailableHtml).not.toContain("/vault/");
});

it("links a manual finding to its exact recorded obligation", () => {
  const row = finding.parse({
    ...base,
    kind: "manual_deadline",
    workspace_scope: "compliance",
    document_id: null,
    document_version_id: null,
    deadline: "2027-01-04",
    proposed_next_step: "Review the deadline with the designated reviewer.",
  });
  const html = renderToStaticMarkup(<FindingCard row={row} />);
  expect(html).toContain(`href="/compliance/obligations/${source}"`);
  expect(html).toMatch(/datetime="2027-01-04"/iu);
  expect(html).toContain("4 Jan 2027");
  expect(html).toContain("Suggested next step");
});
