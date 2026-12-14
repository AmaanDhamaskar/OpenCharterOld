import "server-only";
import type { CompanyProfile } from "@opencharter/core";
import {
  directoryQuerySchema,
  readDirectory,
} from "../../../../lib/record/directory";
import {
  RecordOperationError,
  resolveRecordDirectoryEntry,
  resolveRecordSource,
  saveCompanyProfile,
} from "../../../../lib/record/operations";
import { versionChoice, type Choices } from "../appointments/inputs";
import { readVersionChoices } from "../appointments/server";
import {
  parseProfileForm,
  type AgentChoice,
  type Reference,
  type SaveResult,
  type VersionChoice,
} from "./inputs";

export async function profileAgent(
  companyId: string,
  agent?: CompanyProfile["registered_agent"],
): Promise<Reference<AgentChoice>> {
  if (!agent) return { configured: false, choice: null };
  const row = await resolveRecordDirectoryEntry({ companyId, ...agent });
  return {
    configured: true,
    choice: row && { kind: agent.kind, id: row.id, label: row.name },
  };
}

export async function profileVersion(
  companyId: string,
  versionId?: string | null,
): Promise<Reference<VersionChoice>> {
  if (!versionId) return { configured: false, choice: null };
  const source = await resolveRecordSource({ companyId, versionId });
  return {
    configured: true,
    choice: source && {
      ...versionChoice(
        {
          id: source.documentId,
          label: `${source.title} · Document ID ${source.documentId}`,
        },
        source.versionId,
        source.versionNumber,
      ),
      documentId: source.documentId,
    },
  };
}

export async function readAgentChoices(
  companyId: string,
  kind: unknown,
  after?: string,
): Promise<Choices<AgentChoice> | null> {
  if (kind !== "person" && kind !== "organization") return null;
  const query = directoryQuerySchema.safeParse({ kind, after });
  if (!query.success) return null;
  const page = await readDirectory(query.data);
  if (page.status !== "ready" || page.companyId !== companyId) return null;
  return {
    items: page.rows.map(({ id, name }) => ({ id, label: name, kind })),
    next: page.next ?? null,
  };
}

export async function readProfileVersions(
  companyId: string,
  documentId: string,
  cursor?: string,
): Promise<Choices<VersionChoice> | null> {
  const page = await readVersionChoices(companyId, documentId, cursor);
  if (!page) return null;
  return {
    items: page.items.map((version) => ({ ...version, documentId })),
    next: page.next,
  };
}

const errors = {
  invalid_request: "invalid",
  unauthenticated: "denied",
  forbidden: "denied",
  conflict: "stale",
  directory_reference_unavailable: "agent",
  source_unavailable: "source",
  unavailable: "unavailable",
} as const;

export async function submitProfile(
  companyId: string,
  displayed: CompanyProfile | null,
  form: FormData,
): Promise<SaveResult> {
  const input = parseProfileForm(form, displayed);
  if (!input) return "invalid";
  try {
    const saved = await saveCompanyProfile(
      { companyId, updatedAt: displayed?.updated_at ?? null },
      input.profile,
      input.evidence,
    );
    // The RPC validates evidence but appends an event only when the revision advances.
    if (input.evidence && saved.updated_at === displayed?.updated_at) {
      return "evidence_pending";
    }
    return "saved";
  } catch (error) {
    return error instanceof RecordOperationError
      ? errors[error.code]
      : "unavailable";
  }
}
