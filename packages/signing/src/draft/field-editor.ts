// SPDX-License-Identifier: AGPL-3.0-or-later

import { checkDocumentGrants } from "../document-grants.ts";
import { envelopePlanLimits, parseEnvelopePlan } from "../envelope-plan.ts";
import {
  readFieldEditorCommand,
  readFieldEditorDraft,
  type FieldEditorDraft,
} from "./field-editor-input.ts";

const undoLimit = 20;

type Field = FieldEditorDraft["plan"]["fields"][number];
type FieldPage = Pick<Field, "documentId" | "page">;
type EditorState = {
  fields: Field[];
  page: FieldPage;
  selectedFieldId: string | null;
};

type GrantCheck = ReturnType<typeof checkDocumentGrants>;
type Failure =
  | Extract<GrantCheck, { success: false }>
  | {
      success: false;
      code:
        | "editor_unavailable"
        | "field_limit"
        | "field_not_selected"
        | "nothing_to_undo"
        | "stale_edit";
    };
type Snapshot = Omit<EditorState, "fields"> & {
  revision: symbol;
  draft: FieldEditorDraft;
};

type Candidate = Extract<GrantCheck, { success: true }>["review"];

type FieldEditor = {
  read(): Snapshot;
  apply(expectedRevision: symbol, input: unknown): { success: true } | Failure;
  prepareReview(
    expectedRevision: symbol,
  ): { success: true; candidate: Candidate } | Failure;
};

function failure<Code extends Failure["code"]>(code: Code) {
  return { success: false as const, code };
}

function fitsPage({ x, y, width, height }: Field["rect"]) {
  return (
    x + width <= envelopePlanLimits.pageUnits &&
    y + height <= envelopePlanLimits.pageUnits
  );
}

function onPage(field: Field, page: FieldPage) {
  return field.documentId === page.documentId && field.page === page.page;
}

// The complete T16 check requires every signature. Compile only the pinned
// source and recipient scopes here so empty and incomplete drafts can open.
function checkPinnedGrants(draft: FieldEditorDraft) {
  const documentIds = new Set(draft.plan.documents.map(({ id }) => id));
  const versions = new Map<string, string>();
  if (draft.reviewedDocuments.length !== documentIds.size) {
    return failure("invalid_document_reference");
  }
  for (const source of draft.reviewedDocuments) {
    const { documentId, documentVersionId, privileged } = source;
    if (!documentIds.has(documentId) || versions.has(documentId)) {
      return failure("invalid_document_reference");
    }
    if (privileged) {
      return failure("privileged_source");
    }
    versions.set(documentId, documentVersionId);
  }

  const scopes = new Map(
    draft.plan.recipients.map(({ id }) => [id, new Set<string>()]),
  );
  const sharedDocuments = new Set<string>();
  for (const { recipientId, documentId, documentVersionId } of draft.grants) {
    const scope = scopes.get(recipientId);
    if (!scope || versions.get(documentId) !== documentVersionId) {
      return failure("invalid_grant_reference");
    }
    if (scope.has(documentId)) {
      return failure("duplicate_grant");
    }
    scope.add(documentId);
    sharedDocuments.add(documentId);
  }
  if (
    sharedDocuments.size !== versions.size ||
    Array.from(scopes.values()).some((scope) => scope.size === 0)
  ) {
    return failure("missing_grant");
  }
  if (
    draft.mode === "sealed" &&
    (draft.grants.length !== versions.size * scopes.size ||
      draft.grants.some(({ access }) => access !== "preview-and-download"))
  ) {
    return failure("incompatible_sealed_grants");
  }
  return { success: true as const, scopes };
}

/** Open a local, reversible editing session pinned to the supplied draft. */
export function openSigningFieldEditor(
  input: unknown,
): { success: true; editor: FieldEditor } | Failure {
  const draft = readFieldEditorDraft(input);
  if (!draft) {
    return failure("invalid_shape");
  }
  if (draft.plan.purpose === "secure-send") {
    return failure("editor_unavailable");
  }

  // Check T02 routing and document/recipient uniqueness with the fields
  // removed. The only acceptable incomplete result here is missing_signature.
  const plan = parseEnvelopePlan({ ...draft.plan, fields: [] });
  if (!plan.success && plan.code !== "missing_signature") {
    return plan;
  }
  const pinned = checkPinnedGrants(draft);
  if (!pinned.success) {
    return pinned;
  }

  const pageCounts = new Map(
    draft.plan.documents.map(({ id, pageCount }) => [id, pageCount]),
  );
  const hasGrant = (field: Field) =>
    pinned.scopes.get(field.recipientId)?.has(field.documentId) === true;
  const pageExists = ({ documentId, page }: FieldPage) =>
    page <= (pageCounts.get(documentId) ?? 0);

  const ids = new Set<string>();
  for (const field of draft.plan.fields) {
    if (ids.has(field.id)) {
      return failure("duplicate");
    }
    if (!pageExists(field)) {
      return failure("invalid_assignment");
    }
    if (!hasGrant(field)) {
      return failure("missing_grant");
    }
    if (!fitsPage(field.rect)) {
      return failure("invalid_rectangle");
    }
    ids.add(field.id);
  }

  const { fields, ...planPins } = draft.plan;
  const { mode, grants, reviewedDocuments } = draft;
  let revision = Symbol();
  let state: EditorState = {
    fields,
    page: { documentId: planPins.documents[0].id, page: 1 },
    selectedFieldId: null,
  };
  const undoStack: EditorState[] = [];

  function changeState(next: EditorState) {
    state = next;
    revision = Symbol();
    return { success: true as const };
  }

  function changeFields(fields: Field[], selectedFieldId: string | null) {
    if (undoStack.length === undoLimit) {
      undoStack.shift();
    }
    undoStack.push(state);
    return changeState({ ...state, fields, selectedFieldId });
  }

  function currentDraft(): FieldEditorDraft {
    return {
      mode,
      plan: { ...planPins, fields: state.fields },
      reviewedDocuments,
      grants,
    };
  }

  const editor: FieldEditor = {
    read() {
      return {
        revision,
        page: { ...state.page },
        selectedFieldId: state.selectedFieldId,
        draft: structuredClone(currentDraft()),
      };
    },

    apply(expectedRevision, input) {
      if (expectedRevision !== revision) {
        return failure("stale_edit");
      }
      const command = readFieldEditorCommand(input);
      // Inspecting a Proxy can change the editor state during validation.
      if (expectedRevision !== revision) {
        return failure("stale_edit");
      }
      if (!command) {
        return failure("invalid_shape");
      }

      switch (command.kind) {
        case "select-page": {
          const { documentId, page } = command;
          const target = { documentId, page };
          if (!pageExists(target)) {
            return failure("invalid_assignment");
          }
          return changeState({ ...state, page: target, selectedFieldId: null });
        }
        case "select-field": {
          const { fieldId } = command;
          if (
            fieldId !== null &&
            !state.fields.some(
              (field) => field.id === fieldId && onPage(field, state.page),
            )
          ) {
            return failure("invalid_assignment");
          }
          return changeState({ ...state, selectedFieldId: fieldId });
        }
        case "undo": {
          const previous = undoStack.pop();
          return previous ? changeState(previous) : failure("nothing_to_undo");
        }
        case "add": {
          if (state.fields.length === envelopePlanLimits.fields) {
            return failure("field_limit");
          }
          const field = { ...command.field, ...state.page };
          if (state.fields.some(({ id }) => id === field.id)) {
            return failure("duplicate");
          }
          if (!hasGrant(field)) {
            return failure("missing_grant");
          }
          if (!fitsPage(field.rect)) {
            return failure("invalid_rectangle");
          }
          return changeFields([...state.fields, field], field.id);
        }
      }

      const selected = state.fields.find(
        ({ id }) => id === state.selectedFieldId,
      );
      if (!selected) {
        return failure("field_not_selected");
      }
      if (command.kind === "remove") {
        return changeFields(
          state.fields.filter(({ id }) => id !== selected.id),
          null,
        );
      }

      const next = { ...selected };
      switch (command.kind) {
        case "move":
          next.rect = { ...selected.rect, x: command.x, y: command.y };
          break;
        case "resize":
          next.rect = command.rect;
          break;
        case "reassign":
          next.recipientId = command.recipientId;
          break;
      }
      if (!hasGrant(next)) {
        return failure("missing_grant");
      }
      if (!fitsPage(next.rect)) {
        return failure("invalid_rectangle");
      }
      return changeFields(
        state.fields.map((field) => (field === selected ? next : field)),
        next.id,
      );
    },

    prepareReview(expectedRevision) {
      if (expectedRevision !== revision) {
        return failure("stale_edit");
      }
      const checked = checkDocumentGrants(currentDraft());
      return checked.success
        ? { success: true, candidate: checked.review }
        : checked;
    },
  };
  return { success: true, editor };
}
