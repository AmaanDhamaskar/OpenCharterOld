// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { checkDocumentGrants } from "../document-grants.ts";
import { envelopePlanLimits } from "../envelope-plan.ts";
import type { FieldEditorDraft } from "./field-editor-input.ts";
import { openSigningFieldEditor } from "./field-editor.ts";

function id(number: number) {
  return `00000000-0000-4000-8000-${number.toString(16).padStart(12, "0")}`;
}

const firstDocument = id(10);
const secondDocument = id(11);
const firstVersion = id(12);
const secondVersion = id(13);
const firstSigner = id(14);
const secondSigner = id(15);
const rect = { x: 0, y: 0, width: 100, height: 100 };
const accepted = { success: true };
const missingSignature = { success: false, code: "missing_signature" };
const overlap = { success: false, code: "overlapping_fields" };

type Routing = FieldEditorDraft["plan"]["routing"];
type Field = FieldEditorDraft["plan"]["fields"][number];

function fixture(routing: Routing = { kind: "parallel" }): FieldEditorDraft {
  return {
    mode: "standard",
    plan: {
      purpose: "signing",
      documents: [
        { id: firstDocument, pageCount: 2 },
        { id: secondDocument, pageCount: 1 },
      ],
      recipients: [
        { id: firstSigner, role: "signer" },
        { id: secondSigner, role: "signer" },
      ],
      routing,
      fields: [],
    },
    reviewedDocuments: [
      {
        documentId: firstDocument,
        documentVersionId: firstVersion,
        privileged: false,
      },
      {
        documentId: secondDocument,
        documentVersionId: secondVersion,
        privileged: false,
      },
    ],
    grants: [
      {
        recipientId: firstSigner,
        documentId: firstDocument,
        documentVersionId: firstVersion,
        access: "preview-only",
      },
      {
        recipientId: secondSigner,
        documentId: secondDocument,
        documentVersionId: secondVersion,
        access: "preview-and-download",
      },
    ],
  };
}

function field(
  number: number,
  kind: Field["kind"] = "signature",
  recipientId = firstSigner,
  x = 0,
) {
  return { id: id(number), kind, recipientId, rect: { ...rect, x } };
}

function open(draft: FieldEditorDraft) {
  const result = openSigningFieldEditor(draft);
  if (!result.success) {
    throw new Error(result.code);
  }
  const { editor } = result;
  return {
    ...editor,
    edit: (command: unknown) => editor.apply(editor.read().revision, command),
    candidate: () => editor.prepareReview(editor.read().revision),
  };
}

function grantFirstDocumentToSecondSigner(draft: FieldEditorDraft) {
  draft.grants.push({ ...draft.grants[0], recipientId: secondSigner });
}

describe("signing field editor", () => {
  const routings: Routing[] = [
    { kind: "parallel" },
    { kind: "serial", recipientIds: [secondSigner, firstSigner] },
  ];

  it.each(routings)("prepares a $kind review candidate", (routing) => {
    const draft = fixture(routing);
    const editor = open(draft);
    expect(editor.read().draft.plan.fields).toEqual([]);
    expect(editor.candidate()).toEqual(missingSignature);

    const fields = [
      field(100),
      field(101, "initials", firstSigner, 100),
      field(102, "date", firstSigner, 200),
      field(103, "text", firstSigner, 300),
      field(104, "checkbox", firstSigner, 400),
    ];
    for (const item of fields) {
      expect(editor.edit({ kind: "add", field: item })).toEqual(accepted);
    }
    expect(editor.candidate()).toEqual(missingSignature);
    const otherSignature = field(105, "signature", secondSigner);
    expect(editor.edit({ kind: "add", field: otherSignature })).toEqual({
      success: false,
      code: "missing_grant",
    });
    expect(
      editor.edit({
        kind: "select-page",
        documentId: secondDocument.toUpperCase(),
        page: 1,
      }),
    ).toEqual(accepted);
    expect(editor.edit({ kind: "add", field: otherSignature })).toEqual(
      accepted,
    );

    expect(editor.candidate()).toEqual({
      success: true,
      candidate: {
        ...draft,
        plan: {
          ...draft.plan,
          fields: [
            ...fields.map((item) => ({
              ...item,
              documentId: firstDocument,
              page: 1,
            })),
            { ...otherSignature, documentId: secondDocument, page: 1 },
          ],
        },
      },
    });
  });

  it("keeps field identity and order across edits and undo", () => {
    const draft = fixture();
    grantFirstDocumentToSecondSigner(draft);
    const editor = open(draft);
    editor.edit({ kind: "add", field: field(100) });
    editor.edit({ kind: "add", field: field(101, "text", firstSigner, 300) });
    const select = { kind: "select-field", fieldId: id(100) };
    expect(editor.edit(select)).toEqual(accepted);
    const recipientId = secondSigner.toUpperCase();
    const reassign = { kind: "reassign", recipientId };
    expect(editor.edit(reassign)).toEqual(accepted);
    const reassigned = editor.read().draft.plan.fields;
    expect(reassigned.map(({ id, recipientId }) => [id, recipientId])).toEqual([
      [id(100), secondSigner],
      [id(101), firstSigner],
    ]);
    expect(editor.edit({ kind: "remove" })).toEqual(accepted);
    expect(editor.read().draft.plan.fields.map(({ id }) => id)).toEqual([
      id(101),
    ]);
    expect(editor.read().selectedFieldId).toBeNull();
    expect(editor.edit({ kind: "undo" })).toEqual(accepted);
    expect(editor.read().draft.plan.fields[0].recipientId).toBe(secondSigner);
    expect(editor.read().selectedFieldId).toBe(id(100));
    expect(editor.edit({ kind: "undo" })).toEqual(accepted);
    expect(editor.read().draft.plan.fields[0].recipientId).toBe(firstSigner);

    editor.edit({ kind: "select-page", documentId: secondDocument, page: 1 });
    expect(editor.edit({ kind: "select-field", fieldId: id(100) })).toEqual({
      success: false,
      code: "invalid_assignment",
    });
    expect(editor.edit({ kind: "move", x: 10, y: 10 })).toEqual({
      success: false,
      code: "field_not_selected",
    });
  });

  it("reopens an overlapping draft and allows correction before review", () => {
    const draft = fixture();
    grantFirstDocumentToSecondSigner(draft);
    draft.plan.fields = [
      { ...field(100), documentId: firstDocument, page: 1 },
      {
        ...field(101, "signature", secondSigner, 99),
        documentId: firstDocument,
        page: 1,
      },
    ];
    const editor = open(draft);
    expect(editor.candidate()).toEqual(overlap);
    editor.edit({ kind: "select-field", fieldId: id(101) });
    expect(editor.edit({ kind: "move", x: 100, y: 0 })).toEqual(accepted);
    expect(editor.candidate().success).toBe(true);
    const resize = { kind: "resize", rect: { ...rect, x: 99 } };
    expect(editor.edit(resize)).toEqual(accepted);
    expect(editor.candidate()).toEqual(overlap);
    expect(editor.edit({ kind: "undo" })).toEqual(accepted);
    expect(editor.candidate().success).toBe(true);
  });

  it("shares exact operations between pointer and keyboard", () => {
    const pointer = open(fixture());
    const keyboard = open(fixture());
    for (const editor of [pointer, keyboard]) {
      editor.edit({ kind: "add", field: field(100) });
    }

    expect(pointer.edit({ kind: "move", x: 2, y: 0 })).toEqual(accepted);
    expect(
      pointer.edit({ kind: "resize", rect: { ...rect, x: 2, width: 102 } }),
    ).toEqual(accepted);

    for (let index = 0; index < 2; index += 1) {
      const { x, y } = keyboard.read().draft.plan.fields[0].rect;
      expect(keyboard.edit({ kind: "move", x: x + 1, y })).toEqual(accepted);
    }
    for (let index = 0; index < 2; index += 1) {
      const current = keyboard.read().draft.plan.fields[0].rect;
      expect(
        keyboard.edit({
          kind: "resize",
          rect: { ...current, width: current.width + 1 },
        }),
      ).toEqual(accepted);
    }
    expect(keyboard.read().draft).toEqual(pointer.read().draft);
  });

  it("rejects stale and malformed operations atomically", () => {
    const editor = open(fixture());
    const initial = editor.read().revision;
    editor.edit({ kind: "add", field: field(100) });
    const before = editor.read();
    const move = { kind: "move", x: 1, y: 0 };
    expect(editor.apply(initial, move)).toEqual({
      success: false,
      code: "stale_edit",
    });
    expect(editor.prepareReview(initial)).toEqual({
      success: false,
      code: "stale_edit",
    });
    expect(editor.apply(open(fixture()).read().revision, move)).toEqual({
      success: false,
      code: "stale_edit",
    });
    for (const x of [-1, 0.5, "20", NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
      expect(editor.edit({ ...move, x })).toEqual({
        success: false,
        code: "invalid_shape",
      });
    }
    expect(editor.edit({ ...move, x: 9_901 })).toEqual({
      success: false,
      code: "invalid_rectangle",
    });
    expect(
      editor.edit({ kind: "resize", rect: { ...rect, height: 0 } }),
    ).toEqual({ success: false, code: "invalid_shape" });
    expect(
      editor.edit({ kind: "select-page", documentId: firstDocument, page: 3 }),
    ).toEqual({ success: false, code: "invalid_assignment" });
    const reassign = { kind: "reassign", recipientId: secondSigner };
    expect(editor.edit(reassign)).toEqual({
      success: false,
      code: "missing_grant",
    });
    expect(editor.edit({ kind: "add", field: field(100, "date") })).toEqual({
      success: false,
      code: "duplicate",
    });
    expect(editor.edit({ ...move, value: "synthetic field content" })).toEqual({
      success: false,
      code: "invalid_shape",
    });
    const getter = Object.defineProperty({ ...move }, "x", {
      get() {
        throw new Error("Synthetic private detail.");
      },
    });
    expect(editor.edit(getter)).toEqual({
      success: false,
      code: "invalid_shape",
    });
    expect(editor.read()).toEqual(before);
  });

  it("rejects a move when command validation changes the selection", () => {
    const editor = open(fixture());
    editor.edit({ kind: "add", field: field(100) });
    editor.edit({ kind: "add", field: field(101, "text", firstSigner, 300) });
    editor.edit({ kind: "select-field", fieldId: id(100) });
    const before = editor.read();
    const move = new Proxy(
      { kind: "move", x: 25, y: 0 },
      {
        getPrototypeOf(target) {
          editor.edit({ kind: "select-field", fieldId: id(101) });
          return Reflect.getPrototypeOf(target);
        },
      },
    );

    expect(editor.apply(before.revision, move)).toEqual({
      success: false,
      code: "stale_edit",
    });
    const after = editor.read();
    expect(after.revision).not.toBe(before.revision);
    expect(after.selectedFieldId).toBe(id(101));
    expect(after.draft).toEqual(before.draft);
  });

  it("bounds the live field count and undo history", () => {
    const draft = fixture();
    draft.plan.fields = Array.from(
      { length: envelopePlanLimits.fields },
      (_, index) => ({
        ...field(100 + index, "text", firstSigner, index % 100),
        documentId: firstDocument,
        page: 1,
      }),
    );
    expect(open(draft).edit({ kind: "add", field: field(10_000) })).toEqual({
      success: false,
      code: "field_limit",
    });
    draft.plan.fields.length += 1;
    expect(openSigningFieldEditor(draft)).toEqual({
      success: false,
      code: "invalid_shape",
    });

    const editor = open(fixture());
    editor.edit({ kind: "add", field: field(100) });
    for (let x = 1; x <= 25; x += 1) {
      expect(editor.edit({ kind: "move", x, y: 0 })).toEqual(accepted);
    }
    for (let index = 0; index < 20; index += 1) {
      expect(editor.edit({ kind: "undo" })).toEqual(accepted);
    }
    expect(editor.edit({ kind: "undo" })).toEqual({
      success: false,
      code: "nothing_to_undo",
    });
    expect(editor.read().draft.plan.fields[0].rect.x).toBe(5);
  });

  it("detaches drafts, snapshots and review candidates", () => {
    const draft = fixture();
    const editor = open(draft);
    const expected = structuredClone(draft);
    draft.plan.documents.reverse();
    draft.plan.recipients[0].id = id(40);
    draft.reviewedDocuments[0].documentVersionId = id(41);
    draft.grants.splice(0, 1);

    const first = field(100);
    editor.edit({ kind: "add", field: first });
    first.rect.x = 400;
    editor.edit({ kind: "select-page", documentId: secondDocument, page: 1 });
    editor.edit({ kind: "add", field: field(101, "signature", secondSigner) });

    const snapshot = editor.read();
    snapshot.page.documentId = id(42);
    snapshot.draft.plan.fields[0].rect.x = 500;
    snapshot.draft.grants.reverse();
    const result = editor.candidate();
    expect(result.success).toBe(true);
    if (!result.success) {
      throw new Error(result.code);
    }
    expect(result.candidate.plan.documents).toEqual(expected.plan.documents);
    expect(result.candidate.plan.recipients).toEqual(expected.plan.recipients);
    expect(result.candidate.reviewedDocuments).toEqual(
      expected.reviewedDocuments,
    );
    expect(result.candidate.grants).toEqual(expected.grants);
    expect(result.candidate.plan.fields[0].rect.x).toBe(0);
    result.candidate.plan.fields[0].rect.x = 600;
    result.candidate.reviewedDocuments.reverse();
    expect(editor.read().draft.plan.fields[0].rect.x).toBe(0);
    expect(editor.read().draft.reviewedDocuments).toEqual(
      expected.reviewedDocuments,
    );
    expect(editor.read().page).toEqual({ documentId: secondDocument, page: 1 });
  });

  it("rejects invalid sources and grants", () => {
    const expected = [
      [
        "invalid_document_reference",
        (draft: FieldEditorDraft) => draft.reviewedDocuments.pop(),
      ],
      [
        "invalid_grant_reference",
        (draft: FieldEditorDraft) => {
          draft.grants[0].documentVersionId = id(90);
        },
      ],
      [
        "duplicate_grant",
        (draft: FieldEditorDraft) => draft.grants.push(draft.grants[0]),
      ],
      ["missing_grant", (draft: FieldEditorDraft) => draft.grants.pop()],
      [
        "privileged_source",
        (draft: FieldEditorDraft) => {
          draft.reviewedDocuments[0].privileged = true;
        },
      ],
    ] as const;
    for (const [code, mutate] of expected) {
      const draft = fixture();
      mutate(draft);
      expect(openSigningFieldEditor(draft)).toEqual({ success: false, code });
    }
    const draft = fixture();
    draft.plan.fields = [
      {
        ...field(100, "signature", secondSigner),
        documentId: firstDocument,
        page: 1,
      },
    ];
    expect(openSigningFieldEditor(draft)).toEqual({
      success: false,
      code: "missing_grant",
    });
  });

  it("admits sealed signing only with full explicit download grants", () => {
    const draft = fixture();
    draft.mode = "sealed";
    expect(openSigningFieldEditor(draft)).toEqual({
      success: false,
      code: "incompatible_sealed_grants",
    });
    grantFirstDocumentToSecondSigner(draft);
    draft.grants.push({ ...draft.grants[1], recipientId: firstSigner });
    expect(openSigningFieldEditor(draft)).toEqual({
      success: false,
      code: "incompatible_sealed_grants",
    });
    for (const grant of draft.grants) {
      grant.access = "preview-and-download";
    }
    const editor = open(draft);
    editor.edit({ kind: "add", field: field(100) });
    const secondSignature = field(101, "signature", secondSigner, 100);
    editor.edit({ kind: "add", field: secondSignature });
    expect(editor.candidate().success).toBe(true);
  });

  it("keeps viewer-only secure send on the T16 path without an editor", () => {
    const draft = fixture();
    draft.plan.purpose = "secure-send";
    for (const recipient of draft.plan.recipients) {
      recipient.role = "viewer";
    }
    expect(openSigningFieldEditor(draft)).toEqual({
      success: false,
      code: "editor_unavailable",
    });
    expect(checkDocumentGrants(draft)).toEqual({
      success: true,
      review: draft,
    });
    expect(checkDocumentGrants({ ...draft, mode: "sealed" })).toEqual({
      success: false,
      code: "incompatible_sealed_grants",
    });
  });
});
