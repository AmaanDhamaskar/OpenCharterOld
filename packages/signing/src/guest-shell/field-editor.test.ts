// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from "node:fs";
import { TextEncoder } from "node:util";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { envelopePlanLimits, type EnvelopePlan } from "../envelope-plan.ts";
import { validateFieldSubmission } from "../field-submissions.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";

type Kind = EnvelopePlan["fields"][number]["kind"];
type EditorChecks = {
  checkPlan: (fields: unknown, documents: number) => boolean;
  fieldError: (kind: Kind, value: string | boolean) => string;
};

const source = readFileSync(
  new URL("./field-editor.js", import.meta.url),
  "utf8",
);
const createEditor = runInNewContext(source, { TextEncoder }) as (limits: {
  fields: number;
  pageUnits: number;
  pagesPerDocument: number;
}) => EditorChecks;
const editor = createEditor({
  ...envelopePlanLimits,
  pagesPerDocument: pdfProcessingLimits.pagesPerDocument,
});

const first = [2, 2, "signature", 0, 0, 2, 2];
const next = [2, 2, "text", 2, 0, 9_998, 2];
const another = [1, 1, "checkbox", 0, 0, 1, 1];

describe("assigned guest field projection", () => {
  it("accepts touching rectangles and preserves assignment order", () => {
    const rows = [first, next, another];
    expect(editor.checkPlan(rows, 2)).toBe(true);
    expect(rows).toEqual([first, next, another]);
  });

  it.each([
    [null],
    [[]],
    [[next]],
    [[[3, 2, "signature", 0, 0, 1, 1]]],
    [[[1, 129, "signature", 0, 0, 1, 1]]],
    [[[1, 1, "signature", 0.5, 0, 1, 1]]],
    [[[1, 1, "signature", 0, 0, 0, 1]]],
    [[[1, 1, "signature", -1, 0, 1, 1]]],
    [[[1, 1, "signature", 0, 9_999, 1, 2]]],
    [[[1, 1, "signature", 0, 0, 1, 1, "extra"]]],
    [[first, [2, 2, "text", 1, 0, 1, 1]]],
    [[first, [2, 2, "constructor", 2, 0, 1, 1]]],
    [Array.from({ length: envelopePlanLimits.fields + 1 }, () => first)],
  ])("refuses invalid assigned field data", (rows) => {
    expect(editor.checkPlan(rows, 2)).toBe(false);
  });
});

const scope = {
  companyId: "00000000-0000-4000-8000-000000000001",
  envelopeId: "00000000-0000-4000-8000-000000000002",
  reviewRevisionId: "00000000-0000-4000-8000-000000000003",
};
const assignment = {
  ...scope,
  recipientId: "00000000-0000-4000-8000-000000000004",
};
const documentId = "00000000-0000-4000-8000-000000000005";
const kinds = ["signature", "initials", "date", "text", "checkbox"] as const;
const plan: EnvelopePlan = {
  purpose: "signing",
  documents: [{ id: documentId, pageCount: 1 }],
  recipients: [{ id: assignment.recipientId, role: "signer" }],
  routing: { kind: "parallel" },
  fields: kinds.map((kind, index) => ({
    id: "00000000-0000-4000-8000-00000000000" + (index + 6).toString(16),
    kind,
    recipientId: assignment.recipientId,
    documentId,
    page: 1,
    rect: { x: index, y: 0, width: 1, height: 1 },
  })),
};
const valid = [" Synthetic signer ", "SS", "2000-02-29", "cafe\u0301", false];

it.each<[Kind, string | boolean]>([
  ["signature", valid[0]],
  ["signature", "x".repeat(128)],
  ["signature", "x".repeat(129)],
  ["initials", "x".repeat(16)],
  ["initials", "x".repeat(17)],
  ["text", "\u200b"],
  ["text", "\ud800"],
  ["text", "\u2028"],
  ["text", "first\nsecond"],
  ["text", '"cafe\u0301"'],
  ["text", "😀".repeat(512)],
  ["text", "😀".repeat(513)],
  ["date", "0000-01-01"],
  ["date", "0001-01-01"],
  ["date", "1900-02-29"],
  ["date", "2000-02-29"],
  ["date", "2025-04-31"],
  ["date", "9999-12-31"],
  ["date", "10000-01-01"],
  ["checkbox", false],
  ["checkbox", true],
  ["checkbox", "false"],
])("applies the authoritative T17 constraints to %s", (kind, value) => {
  const entries = plan.fields.map((field, index) => ({
    fieldId: field.id,
    kind: field.kind,
    value: field.kind === kind ? value : valid[index],
  }));
  const server = validateFieldSubmission({ ...scope, plan }, assignment, {
    ...assignment,
    entries,
  });
  expect(editor.fieldError(kind, value) === "").toBe(server.success);
  if (server.success) {
    const checked = server.draft.entries.find((entry) => entry.kind === kind);
    expect(checked?.value).toBe(value);
  }
});
