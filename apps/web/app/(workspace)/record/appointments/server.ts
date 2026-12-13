import "server-only";
import type { RoleHeld } from "@opencharter/core";
import {
  directoryQuerySchema,
  readDirectory,
} from "../../../../lib/record/directory";
import {
  RecordOperationError,
  resolveRecordDirectoryEntry,
  saveAppointment,
} from "../../../../lib/record/operations";
import {
  listVaultDocuments,
  listVaultVersions,
} from "../../../../lib/vault/listing";
import { readVaultRoute } from "../../../../lib/vault/paths";
import {
  parseAppointmentForm,
  versionChoice,
  type AppointmentValue,
  type Choice,
  type Choices,
  type EvidenceChoice,
  type SaveResult,
} from "./inputs";

export async function appointmentPerson(companyId: string, personId: string) {
  const person = await resolveRecordDirectoryEntry({
    companyId,
    id: personId,
    kind: "person",
  });
  return person && { id: person.id, label: person.name };
}

export async function readPeopleChoices(
  companyId: string,
  after?: string,
): Promise<Choices<Choice> | null> {
  const query = directoryQuerySchema.safeParse({ kind: "person", after });
  if (!query.success) return null;
  const page = await readDirectory(query.data);
  if (page.status !== "ready" || page.companyId !== companyId) return null;
  return {
    items: page.rows.map((row) => ({ id: row.id, label: row.name })),
    next: page.next ?? null,
  };
}

export async function readDocumentChoices(
  companyId: string,
  after?: string,
): Promise<Choices<Choice> | null> {
  const query = readVaultRoute(undefined, { after });
  if (query?.type !== "catalog") return null;
  const { items, nextCursor } = await listVaultDocuments({
    workspaceScope: "record",
    expectedCompanyId: companyId,
    cursor: query.after,
  });
  return {
    items: items
      .filter((doc) => !doc.privileged)
      .map((doc) => ({ id: doc.id, label: doc.title })),
    next: nextCursor && `${nextCursor.createdAt}~${nextCursor.id}`,
  };
}

export async function readVersionChoices(
  companyId: string,
  documentId: string,
  before?: string,
): Promise<Choices<EvidenceChoice> | null> {
  const query = readVaultRoute([documentId], { before });
  if (query?.type !== "history") return null;
  const page = await listVaultVersions({
    workspaceScope: "record",
    expectedCompanyId: companyId,
    documentId: query.documentId,
    cursor: query.before,
  });
  if (!page || page.document.privileged) return null;
  return {
    items: page.items.map((version) =>
      versionChoice(
        page.document.id,
        version.id,
        version.version_number,
        page.document.title,
      ),
    ),
    next: page.nextCursor === null ? null : String(page.nextCursor),
  };
}

const saveErrors = {
  invalid_request: "invalid",
  unauthenticated: "denied",
  forbidden: "denied",
  conflict: "stale",
  directory_reference_unavailable: "person",
  source_unavailable: "evidence",
  unavailable: "unavailable",
} as const;

export async function submitAppointment(
  companyId: string,
  target: Pick<RoleHeld, "id" | "updated_at"> | null,
  form: FormData,
  ending?: AppointmentValue,
): Promise<SaveResult> {
  const parsed = parseAppointmentForm(form, ending);
  if (!parsed) return "invalid";
  try {
    await saveAppointment(
      {
        companyId,
        appointment: target && { id: target.id, updatedAt: target.updated_at },
      },
      parsed.appointment,
      parsed.versionId,
    );
    return "saved";
  } catch (error) {
    return error instanceof RecordOperationError
      ? saveErrors[error.code]
      : "unavailable";
  }
}
