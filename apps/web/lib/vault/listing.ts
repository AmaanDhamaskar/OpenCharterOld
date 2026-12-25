import "server-only";

import { workspaceScopeSchema } from "@opencharter/core";
import { z } from "zod";
import {
  vaultCatalogCursorSchema,
  vaultFolderSchema,
  vaultIdSchema,
  vaultTimestampSchema,
  vaultVersionNumberSchema,
} from "./browse-inputs";
import { VaultError } from "./index";
import { readVaultMetadata } from "./metadata-query";

const pageSize = z.int().min(1).max(50).default(20);
const rowId = z.guid().refine((id) => id === id.toLowerCase());
const scope = {
  workspaceScope: workspaceScopeSchema,
  expectedCompanyId: vaultIdSchema.optional(),
};
const listInput = z.strictObject({
  ...scope,
  folder: vaultFolderSchema.optional(),
  limit: pageSize,
  cursor: vaultCatalogCursorSchema.optional(),
});
const documentInput = z.strictObject({ ...scope, documentId: vaultIdSchema });
const historyInput = documentInput.extend({
  limit: pageSize,
  cursor: vaultVersionNumberSchema.optional(),
});
const versionInput = z.strictObject({
  ...scope,
  documentId: vaultIdSchema.optional(),
  versionId: vaultIdSchema,
});

const versionIdentity = z.strictObject({
  id: rowId,
  company_id: rowId,
  document_id: rowId,
  version_number: vaultVersionNumberSchema,
});
const versionRow = versionIdentity.extend({
  media_type: z
    .string()
    .max(127)
    .regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/u),
  size_bytes: z
    .int()
    .min(0)
    .max(8 * 1024 * 1024),
  created_at: vaultTimestampSchema,
  created_by: rowId,
});
const tagRow = z.strictObject({
  company_id: rowId,
  document_id: rowId,
  tag: z
    .string()
    .max(48)
    .regex(/^[a-z0-9][a-z0-9 _-]*$/u)
    .refine((tag) => !tag.endsWith(" ") && !tag.includes("  ")),
});
const documentRow = z.strictObject({
  id: rowId,
  company_id: rowId,
  title: z
    .string()
    .min(1)
    .max(510)
    .refine(
      (title) =>
        [...title].length <= 255 &&
        !title.includes("\0") &&
        !/[\uD800-\uDFFF]/u.test(title) &&
        /[^ \t\n\r\v\f]/u.test(title),
    ),
  folder: vaultFolderSchema,
  workspace_scope: workspaceScopeSchema,
  privileged: z.boolean(),
  metadata_revision: vaultVersionNumberSchema,
  created_at: vaultTimestampSchema,
  updated_at: vaultTimestampSchema,
  tags: z.array(tagRow).max(20),
  head: z.tuple([versionIdentity]),
});

const documentColumns =
  "id,company_id,title,folder,workspace_scope,privileged,metadata_revision,created_at,updated_at";
const identityColumns = "id,company_id,document_id,version_number";
const versionColumns = `${identityColumns},media_type,size_bytes,created_at,created_by`;
const versionRelation =
  "document_versions!document_versions_company_id_document_id_fkey";
const tagRelation = "document_tags!document_tags_company_id_document_id_fkey";
const catalogProjection = `${documentColumns},tags:${tagRelation}(company_id,document_id,tag),head:${versionRelation}(${identityColumns})`;

type DocumentInput = z.input<typeof documentInput>;
type DocumentSelection = Pick<
  z.output<typeof versionInput>,
  "workspaceScope" | "documentId" | "expectedCompanyId"
>;
type CatalogPosition = z.output<typeof vaultCatalogCursorSchema>;
type ReadControls = Parameters<typeof readVaultMetadata>[2];

function parse<S extends z.ZodType>(
  schema: S,
  value: unknown,
  code: "invalid_request" | "invalid_response",
): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new VaultError(code);
  return parsed.data;
}

function catalogParams(
  companyId: string,
  workspaceScope: DocumentInput["workspaceScope"],
) {
  return new URLSearchParams({
    select: catalogProjection,
    company_id: `eq.${companyId}`,
    workspace_scope: `eq.${workspaceScope}`,
    "tags.company_id": `eq.${companyId}`,
    "tags.order": "tag.asc",
    // The extra slot lets validation detect an invalid overfull relationship.
    "tags.limit": "21",
    "head.company_id": `eq.${companyId}`,
    "head.order": "version_number.desc",
    "head.limit": "1",
  });
}

function documentParams(companyId: string, input: DocumentSelection) {
  const params = catalogParams(companyId, input.workspaceScope);
  if (input.documentId) params.set("id", `eq.${input.documentId}`);
  params.set("limit", "2");
  return params;
}

function catalogDocument(
  row: z.output<typeof documentRow>,
  companyId: string,
  workspaceScope: DocumentInput["workspaceScope"],
) {
  const {
    head: [head],
    tags,
    ...document
  } = row;
  if (
    row.company_id !== companyId ||
    row.workspace_scope !== workspaceScope ||
    (row.privileged && row.workspace_scope !== "legal") ||
    head.company_id !== companyId ||
    head.document_id !== row.id ||
    tags.some(
      (tag, i) =>
        tag.company_id !== companyId ||
        tag.document_id !== row.id ||
        (i > 0 && tags[i - 1].tag >= tag.tag),
    )
  )
    throw new VaultError("invalid_response");
  return { ...document, tags: tags.map(({ tag }) => tag), head };
}

function position(row: z.output<typeof documentRow>): CatalogPosition {
  return { createdAt: row.created_at, id: row.id };
}

function isBefore(left: CatalogPosition, right: CatalogPosition) {
  return (
    left.createdAt < right.createdAt ||
    (left.createdAt === right.createdAt && left.id < right.id)
  );
}

export async function listVaultDocuments(
  input: z.input<typeof listInput>,
  controls?: ReadControls,
) {
  const { cursor, folder, limit, workspaceScope, expectedCompanyId } = parse(
    listInput,
    input,
    "invalid_request",
  );
  const { companyId, data } = await readVaultMetadata(
    (companyId) => {
      const params = catalogParams(companyId, workspaceScope);
      params.set("order", "created_at.desc,id.desc");
      params.set("limit", String(limit + 1));
      if (folder) params.set("folder", `eq.${folder}`);
      if (cursor) {
        const { createdAt, id } = cursor;
        params.set(
          "or",
          `(created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.lt.${id}))`,
        );
      }
      return params;
    },
    expectedCompanyId,
    controls,
  );
  const rows = parse(
    z.array(documentRow).max(limit + 1),
    data,
    "invalid_response",
  );
  const seen = new Set<string>();
  let previous = cursor;
  const documents = rows.map((row) => {
    const current = position(row);
    if (
      (folder && row.folder !== folder) ||
      seen.has(row.id) ||
      (previous && !isBefore(current, previous))
    ) {
      throw new VaultError("invalid_response");
    }
    seen.add(row.id);
    previous = current;
    return catalogDocument(row, companyId, workspaceScope);
  });
  return {
    items: documents.slice(0, limit),
    nextCursor: rows.length > limit ? position(rows[limit - 1]) : null,
  };
}

export async function getVaultDocument(input: DocumentInput) {
  const selection = parse(documentInput, input, "invalid_request");
  const { companyId, data } = await readVaultMetadata(
    (companyId) => documentParams(companyId, selection),
    selection.expectedCompanyId,
  );
  const [row] = parse(z.array(documentRow).max(1), data, "invalid_response");
  if (!row) return null;
  if (row.id !== selection.documentId) throw new VaultError("invalid_response");
  return catalogDocument(row, companyId, selection.workspaceScope);
}

async function readVersions(
  selection: DocumentSelection,
  limit: number,
  filter?: { id: string } | { before: number },
  controls?: {
    signal: AbortSignal;
    expectedUserId: string;
    expectedBearer?: string;
  },
) {
  const exactId = filter && "id" in filter ? filter.id : undefined;
  const before = filter && "before" in filter ? filter.before : undefined;
  const { companyId, data } = await readVaultMetadata(
    (companyId) => {
      const params = documentParams(companyId, selection);
      // An exact version can be a profile reference with no document ID supplied.
      const join = exactId ? "!inner" : "";
      params.set(
        "select",
        `${catalogProjection},versions:${versionRelation}${join}(${versionColumns})`,
      );
      params.set("versions.company_id", `eq.${companyId}`);
      if (selection.documentId)
        params.set("versions.document_id", `eq.${selection.documentId}`);
      params.set("versions.order", "version_number.desc");
      params.set("versions.limit", String(limit));
      if (exactId) params.set("versions.id", `eq.${exactId}`);
      if (before !== undefined)
        params.set("versions.version_number", `lt.${before}`);
      return params;
    },
    selection.expectedCompanyId,
    controls,
  );
  const [row] = parse(
    z
      .array(documentRow.extend({ versions: z.array(versionRow).max(limit) }))
      .max(1),
    data,
    "invalid_response",
  );
  if (!row) return null;
  const { versions, ...metadata } = row;
  if (selection.documentId && metadata.id !== selection.documentId)
    throw new VaultError("invalid_response");
  const document = catalogDocument(
    metadata,
    companyId,
    selection.workspaceScope,
  );
  const { head } = document;
  const seen = new Set<string>();
  let previous = before ?? Infinity;
  for (const version of versions) {
    if (
      version.company_id !== companyId ||
      version.document_id !== document.id ||
      seen.has(version.id) ||
      version.version_number >= previous ||
      version.version_number > head.version_number ||
      (version.id === head.id) !==
        (version.version_number === head.version_number) ||
      (exactId && exactId !== version.id)
    )
      throw new VaultError("invalid_response");
    seen.add(version.id);
    previous = version.version_number;
  }
  return { document, versions };
}

export async function listVaultVersions(
  input: z.input<typeof historyInput>,
  controls?: ReadControls,
) {
  const { limit, cursor, ...selection } = parse(
    historyInput,
    input,
    "invalid_request",
  );
  const result = await readVersions(
    selection,
    limit + 1,
    cursor === undefined ? undefined : { before: cursor },
    controls,
  );
  if (!result) return null;
  const { document, versions } = result;
  if (
    (cursor === undefined || cursor > document.head.version_number) &&
    versions[0]?.id !== document.head.id
  ) {
    throw new VaultError("invalid_response");
  }
  return {
    document,
    items: versions.slice(0, limit),
    nextCursor:
      versions.length > limit ? versions[limit - 1].version_number : null,
  };
}

export async function getVaultVersion(
  input: z.input<typeof versionInput>,
  controls?: {
    signal: AbortSignal;
    expectedUserId: string;
    expectedBearer?: string;
  },
) {
  const { versionId, ...selection } = parse(
    versionInput,
    input,
    "invalid_request",
  );
  const result = await readVersions(selection, 2, { id: versionId }, controls);
  if (!result) return null;
  const {
    document,
    versions: [version],
  } = result;
  if (!version) throw new VaultError("invalid_response");
  return { document, version };
}
