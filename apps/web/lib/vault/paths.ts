import {
  reviewRequestSchema,
  workspaceScopeSchema,
  type WorkspaceScope,
} from "@opencharter/core";
import { z } from "zod";
import {
  vaultCatalogCursorSchema,
  vaultFolderSchema,
  vaultIdSchema,
  vaultVersionNumberSchema,
} from "./browse-inputs";

export type VaultFolder = z.infer<typeof vaultFolderSchema>;
type CatalogCursor = z.infer<typeof vaultCatalogCursorSchema>;
type VaultTarget = { documentId: string; versionId?: string };

export function vaultPath(scope: WorkspaceScope, target?: VaultTarget) {
  const base =
    workspaceScopeSchema.parse(scope) === "record"
      ? "/vault"
      : `/${scope}/vault`;
  if (!target) return base;
  const document = `${base}/${vaultIdSchema.parse(target.documentId)}`;
  return target.versionId === undefined
    ? document
    : `${document}/versions/${vaultIdSchema.parse(target.versionId)}`;
}

const catalogQuery = z.strictObject({
  folder: vaultFolderSchema.optional(),
  after: z
    .string()
    .length(64)
    .transform((value) => value.split("~"))
    .pipe(z.tuple([z.iso.datetime({ precision: 6 }), z.string()]))
    .transform(([createdAt, id]) => ({ createdAt, id }))
    .pipe(vaultCatalogCursorSchema)
    .optional(),
});

const historyQuery = z.strictObject({
  before: z
    .string()
    .regex(/^[1-9][0-9]{0,9}$/u)
    .transform(Number)
    .pipe(vaultVersionNumberSchema)
    .optional(),
});

const reviewPage = reviewRequestSchema.shape.page;
const versionQuery = z.strictObject({
  page: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/u)
    .transform(Number)
    .pipe(reviewPage)
    .optional(),
  decision: vaultIdSchema.optional(),
});

export function readVaultRoute(segments: string[] | undefined, query: unknown) {
  if (!segments) {
    const result = catalogQuery.safeParse(query);
    if (result.success) return { type: "catalog", ...result.data } as const;
  } else if (segments.length === 1) {
    const id = vaultIdSchema.safeParse(segments[0]);
    const result = historyQuery.safeParse(query);
    if (id.success && result.success)
      return { type: "history", documentId: id.data, ...result.data } as const;
  } else {
    const ids = z
      .tuple([vaultIdSchema, z.literal("versions"), vaultIdSchema])
      .safeParse(segments);
    const result = versionQuery.safeParse(query);
    if (ids.success && result.success) {
      const [documentId, , versionId] = ids.data;
      const { page, decision } = result.data;
      if (decision && page === undefined) return null;
      return {
        type: "version",
        documentId,
        versionId,
        ...result.data,
      } as const;
    }
  }
  return null;
}

export function vaultCatalogPath(
  scope: WorkspaceScope,
  folder?: VaultFolder,
  cursor?: CatalogCursor,
) {
  const query = new URLSearchParams();
  if (folder) query.set("folder", folder);
  if (cursor) query.set("after", `${cursor.createdAt}~${cursor.id}`);
  return query.size ? `${vaultPath(scope)}?${query}` : vaultPath(scope);
}

export function vaultHistoryPath(
  scope: WorkspaceScope,
  documentId: string,
  before?: number,
) {
  const path = vaultPath(scope, { documentId });
  return before === undefined
    ? path
    : `${path}?before=${vaultVersionNumberSchema.parse(before)}`;
}

export function vaultReviewPath(
  scope: WorkspaceScope,
  target: Required<VaultTarget>,
  page: number,
  decisionId?: string,
) {
  const query = new URLSearchParams({ page: String(reviewPage.parse(page)) });
  if (decisionId !== undefined)
    query.set("decision", vaultIdSchema.parse(decisionId));
  return `${vaultPath(scope, target)}?${query}`;
}
