import "server-only";

import {
  civilDateSchema,
  companyProfileInputSchema,
  companyProfileSchema,
  organizationSchema,
  personSchema,
  registeredAgentReferenceSchema,
  roleHeldInputSchema,
  roleHeldSchema,
  type RoleHeld,
} from "@opencharter/core";
import { z } from "zod";
import { getVaultVersion } from "../vault/listing";
import {
  RecordOperationError,
  parseRecord,
  recordData,
  recordId,
  utcPreference,
  withRecordAccess,
  type RecordAccess,
} from "./access";

export { RecordOperationError } from "./access";

const auditColumns = "created_at,updated_at,created_by";
const profileColumns = `company_id,jurisdiction,formation_date,registered_agent,charter_document_version_id,bylaws_document_version_id,${auditColumns}`;
const appointmentColumns = `company_id,id,person_id,kind,title,starts_on,ends_on,${auditColumns}`;
const directoryColumns = `company_id,id,name,${auditColumns}`;

const company = z.strictObject({ companyId: recordId });
const appointment = company.extend({ appointmentId: recordId });
const directoryEntry = company.extend({
  kind: registeredAgentReferenceSchema.shape.kind,
  id: recordId,
});
const source = company.extend({
  versionId: recordId,
  documentId: recordId.optional(),
});
const utcRevision = companyProfileSchema.shape.updated_at.refine((value) =>
  /T\d\d:\d\d:\d\d/u.test(value),
);
const profileTarget = company.extend({ updatedAt: utcRevision.nullable() });
const appointmentTarget = company.extend({
  appointment: z
    .strictObject({ id: recordId, updatedAt: utcRevision })
    .nullable(),
});
const cursorSchema = z.strictObject({
  startsOn: civilDateSchema,
  id: recordId,
});
const page = company.extend({
  cursor: cursorSchema.optional(),
  limit: z.int().min(1).max(50).default(25),
});
const appointmentList = z.discriminatedUnion("period", [
  page.extend({ period: z.literal("all") }),
  page.extend({
    period: z.enum(["current", "historical"]),
    asOf: civilDateSchema,
  }),
]);

function selectRecord(
  { client, companyId, signal }: RecordAccess,
  table: "company_profiles" | "roles_held" | "people" | "organizations",
  columns: string,
) {
  return client
    .from(table)
    .select(columns)
    .eq("company_id", companyId)
    .abortSignal(signal)
    .setHeader("Prefer", utcPreference);
}

function comparableRevision(value: string) {
  const [seconds, fraction = ""] = value
    .replace(/(?:Z|\+00:00)$/u, "")
    .split(".");
  return `${seconds}.${fraction.padEnd(6, "0")}`;
}

function validAudit(row: { created_at: string; updated_at: string }) {
  return (
    utcRevision.safeParse(row.created_at).success &&
    utcRevision.safeParse(row.updated_at).success &&
    comparableRevision(row.updated_at) >= comparableRevision(row.created_at)
  );
}

function checkRow<
  T extends {
    company_id: string;
    id?: string;
    created_at: string;
    updated_at: string;
  },
>(row: T, access: RecordAccess, expectedId?: string): T {
  if (
    row.company_id !== access.companyId ||
    (expectedId && row.id !== expectedId) ||
    !validAudit(row)
  )
    throw new RecordOperationError("unavailable");
  return row;
}

export async function getCompanyProfile(input: z.input<typeof company>) {
  const { companyId } = parseRecord(company, input, "invalid_request");
  return withRecordAccess(companyId, async (access) => {
    const response = await selectRecord(
      access,
      "company_profiles",
      profileColumns,
    ).limit(2);
    const [row] = parseRecord(
      z.array(companyProfileSchema).max(1),
      recordData(response),
    );
    return row ? checkRow(row, access) : null;
  });
}

export async function getAppointment(input: z.input<typeof appointment>) {
  const { companyId, appointmentId } = parseRecord(
    appointment,
    input,
    "invalid_request",
  );
  return withRecordAccess(companyId, async (access) => {
    const response = await selectRecord(
      access,
      "roles_held",
      appointmentColumns,
    )
      .eq("id", appointmentId)
      .limit(2);
    const [row] = parseRecord(
      z.array(roleHeldSchema).max(1),
      recordData(response),
    );
    return row ? checkRow(row, access, appointmentId) : null;
  });
}

function position(row: RoleHeld) {
  return { startsOn: row.starts_on, id: row.id };
}

export async function listAppointments(input: z.input<typeof appointmentList>) {
  const selection = parseRecord(appointmentList, input, "invalid_request");
  const { companyId, period, cursor, limit } = selection;
  return withRecordAccess(companyId, async (access) => {
    const query = selectRecord(access, "roles_held", appointmentColumns)
      .order("starts_on", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit + 1);
    if (cursor) {
      query.or(
        `starts_on.lt.${cursor.startsOn},and(starts_on.eq.${cursor.startsOn},id.lt.${cursor.id})`,
      );
    }
    if (period === "current") {
      query
        .lte("starts_on", selection.asOf)
        .or(`ends_on.is.null,ends_on.gte.${selection.asOf}`);
    }
    if (period === "historical") query.lt("ends_on", selection.asOf);

    const rows = parseRecord(
      z.array(roleHeldSchema).max(limit + 1),
      recordData(await query),
    );
    const seen = new Set<string>();
    let previous = cursor;
    for (const row of rows) {
      checkRow(row, access);
      const id = row.id.toLowerCase();
      if (
        seen.has(id) ||
        (previous &&
          (row.starts_on > previous.startsOn ||
            (row.starts_on === previous.startsOn && id >= previous.id))) ||
        (period === "current" &&
          (row.starts_on > selection.asOf ||
            (row.ends_on !== null && row.ends_on < selection.asOf))) ||
        (period === "historical" &&
          (row.ends_on === null || row.ends_on >= selection.asOf))
      ) {
        throw new RecordOperationError("unavailable");
      }
      previous = { startsOn: row.starts_on, id };
      seen.add(id);
    }
    return {
      items: rows.slice(0, limit),
      nextCursor: rows.length > limit ? position(rows[limit - 1]) : null,
    };
  });
}

export async function resolveRecordDirectoryEntry(
  input: z.input<typeof directoryEntry>,
) {
  const { companyId, id, kind } = parseRecord(
    directoryEntry,
    input,
    "invalid_request",
  );
  return withRecordAccess(companyId, async (access) => {
    const table = kind === "person" ? "people" : "organizations";
    const schema = kind === "person" ? personSchema : organizationSchema;
    const response = await selectRecord(access, table, directoryColumns)
      .eq("id", id)
      .limit(2);
    const [row] = parseRecord(z.array(schema).max(1), recordData(response));
    return row ? checkRow(row, access, id) : null;
  });
}

export async function resolveRecordSource(input: z.input<typeof source>) {
  const { companyId, documentId, versionId } = parseRecord(
    source,
    input,
    "invalid_request",
  );
  return withRecordAccess(companyId, async () => {
    const result = await getVaultVersion({
      workspaceScope: "record",
      documentId,
      versionId,
    });
    if (!result) return null;
    const { document, version } = result;
    if (
      document.company_id !== companyId ||
      document.workspace_scope !== "record" ||
      document.privileged !== false ||
      version.company_id !== companyId ||
      version.id !== versionId ||
      version.document_id !== document.id ||
      (documentId && document.id !== documentId)
    )
      throw new RecordOperationError("unavailable");

    return {
      documentId: document.id,
      versionId: version.id,
      title: document.title,
      versionNumber: version.version_number,
    };
  });
}

function checkSave(
  row: { created_by: string | null; created_at: string; updated_at: string },
  access: RecordAccess,
  updatedAt: string | null,
  requiresNewRevision = false,
) {
  if (updatedAt === null) {
    if (
      row.created_by !== access.userId ||
      comparableRevision(row.updated_at) !== comparableRevision(row.created_at)
    )
      throw new RecordOperationError("unavailable");
    return;
  }
  const displayedRevision = comparableRevision(updatedAt);
  const savedRevision = comparableRevision(row.updated_at);
  if (
    comparableRevision(row.created_at) > displayedRevision ||
    savedRevision < displayedRevision ||
    (requiresNewRevision && savedRevision === displayedRevision)
  )
    throw new RecordOperationError("unavailable");
}

export async function saveCompanyProfile(
  displayed: z.input<typeof profileTarget>,
  submitted: unknown,
  evidenceVersionId?: unknown,
) {
  const { companyId, updatedAt } = parseRecord(
    profileTarget,
    displayed,
    "invalid_request",
  );
  const fields = parseRecord(
    companyProfileInputSchema,
    submitted,
    "invalid_request",
  );
  const evidence = parseRecord(
    recordId.optional(),
    evidenceVersionId,
    "invalid_request",
  );
  return withRecordAccess(companyId, async (access) => {
    const response = await access.client
      .rpc("save_company_profile", {
        p_company_id: access.companyId,
        p_jurisdiction: fields.jurisdiction,
        p_formation_date: fields.formation_date,
        p_registered_agent_kind: fields.registered_agent?.kind ?? null,
        p_registered_agent_id: fields.registered_agent?.id ?? null,
        p_charter_document_version_id: fields.charter_document_version_id,
        p_bylaws_document_version_id: fields.bylaws_document_version_id,
        ...(updatedAt !== null && { p_expected_updated_at: updatedAt }),
        ...(evidence && { p_source_document_version_id: evidence }),
      })
      .setHeader("Prefer", utcPreference);
    const row = checkRow(
      parseRecord(companyProfileSchema, recordData(response, true)),
      access,
    );
    if (
      row.jurisdiction !== fields.jurisdiction ||
      row.formation_date !== fields.formation_date ||
      row.registered_agent?.kind !== fields.registered_agent?.kind ||
      row.registered_agent?.id !== fields.registered_agent?.id.toLowerCase() ||
      row.charter_document_version_id !==
        (fields.charter_document_version_id?.toLowerCase() ?? null) ||
      row.bylaws_document_version_id !==
        (fields.bylaws_document_version_id?.toLowerCase() ?? null)
    )
      throw new RecordOperationError("unavailable");
    checkSave(row, access, updatedAt);
    return row;
  });
}

export async function saveAppointment(
  displayed: z.input<typeof appointmentTarget>,
  submitted: unknown,
  evidenceVersionId?: unknown,
) {
  const target = parseRecord(appointmentTarget, displayed, "invalid_request");
  const fields = parseRecord(roleHeldInputSchema, submitted, "invalid_request");
  const evidence = parseRecord(
    recordId.optional(),
    evidenceVersionId,
    "invalid_request",
  );
  return withRecordAccess(target.companyId, async (access) => {
    const edit = target.appointment;
    const response = await access.client
      .rpc("save_role_held", {
        p_company_id: access.companyId,
        p_person_id: fields.person_id,
        p_kind: fields.kind,
        p_title: fields.title,
        p_starts_on: fields.starts_on,
        p_ends_on: fields.ends_on,
        ...(edit && { p_id: edit.id, p_expected_updated_at: edit.updatedAt }),
        ...(evidence && { p_source_document_version_id: evidence }),
      })
      .setHeader("Prefer", utcPreference);
    const row = checkRow(
      parseRecord(roleHeldSchema, recordData(response, true)),
      access,
      edit?.id,
    );
    if (
      row.person_id !== fields.person_id.toLowerCase() ||
      row.kind !== fields.kind ||
      row.title !== fields.title ||
      row.starts_on !== fields.starts_on ||
      row.ends_on !== fields.ends_on
    )
      throw new RecordOperationError("unavailable");
    checkSave(row, access, edit?.updatedAt ?? null, evidence !== undefined);
    return row;
  });
}
