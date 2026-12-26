import { expect, test } from "vitest";
import { buildClosureReview } from "./proposal-selection.ts";

const obligation = {
  id: "00000000-0000-4000-8000-000000000001",
  title: "Fictional annual report",
  revision: 7,
};
const document = {
  id: "00000000-0000-4000-8000-000000000002",
  label: "Fictional filing receipt",
};
const version = {
  id: "00000000-0000-4000-8000-000000000003",
  label: "Version 1",
  href: "/compliance/vault",
  linkLabel: "Fictional filing receipt · Version 1",
};

test("requires a document and version before preparing a closure review", () => {
  expect(buildClosureReview(obligation, { document, version: null })).toBe(
    undefined,
  );
  expect(buildClosureReview(obligation, { document: null, version })).toBe(
    undefined,
  );
});

test("uses structured identifiers and the displayed revision in the command", () => {
  expect(buildClosureReview(obligation, { document, version })).toEqual({
    submission: {
      workspace: "compliance",
      command: {
        task: "compliance_close",
        obligationId: obligation.id,
        obligationRevision: 7,
        evidence: {
          document_id: document.id,
          document_version_id: version.id,
        },
      },
    },
    obligationLabel: obligation.title,
    evidenceLabel: version.linkLabel,
  });
});
