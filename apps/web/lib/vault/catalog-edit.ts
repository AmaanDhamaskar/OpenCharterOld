import "server-only";

import { workspaceScopeSchema } from "@opencharter/core";
import { z } from "zod";
import { VaultError, vaultJson } from "./index";
import { getVaultDocument } from "./listing";

const id = z.guid().toLowerCase();
const receiptId = z.guid().refine((value) => value === value.toLowerCase());
const revision = z.int().min(1).max(2_147_483_647);
const editTarget = z.strictObject({
  companyId: id,
  documentId: id,
  workspaceScope: workspaceScopeSchema,
  expectedVersionId: id,
  expectedMetadataRevision: revision,
});

const title = z
  .string()
  .min(1)
  .max(510)
  .refine(
    (value) =>
      [...value].length <= 255 &&
      !value.includes("\0") &&
      !/[\uD800-\uDFFF]/u.test(value) &&
      /[^ \t\n\r\v\f]/u.test(value),
  );
const folder = z.enum([
  "formation",
  "equity",
  "financings",
  "governance",
  "contracts",
  "ip",
  "compliance",
  "tax",
  "audit",
  "fundraising",
]);
const tagList = z.custom<string[]>(
  (value) => Array.isArray(value) && value.length <= 20,
);
const tags = tagList
  .pipe(
    z.array(
      z
        .string()
        .max(48)
        .regex(/^[a-z0-9][a-z0-9 _-]*$/u)
        .refine((tag) => !tag.endsWith(" ") && !tag.includes("  ")),
    ),
  )
  .refine((values) => values.every((tag, i) => i === 0 || values[i - 1] < tag));
const editFields = z.strictObject({
  title,
  folder,
  tags: tagList
    .pipe(
      z.array(
        z
          .string()
          .max(128)
          .regex(/^[A-Za-z0-9 _-]+$/u),
      ),
    )
    .transform((values) =>
      values.map((tag) => tag.trim().replace(/ +/gu, " ").toLowerCase()).sort(),
    )
    .pipe(tags),
});
const workerPayload = z.strictObject({
  documentId: id,
  expectedVersionId: id,
  expectedMetadataRevision: revision,
  title,
  folder,
  tags,
});
const workerReceipt = z.strictObject({
  company_id: receiptId,
  document_id: receiptId,
  document_version_id: receiptId,
  metadata_revision: revision,
  title,
  folder,
  tags,
  workspace_scope: workspaceScopeSchema,
  privileged: z.boolean(),
  updated_at: z.iso
    .datetime({ offset: true })
    .refine(
      (value) =>
        !value.startsWith("0000-") &&
        /T\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u.test(value),
    ),
});

export type EditVaultMetadataTarget = Readonly<z.input<typeof editTarget>>;

type EditFailure =
  | "invalid_request"
  | "unauthenticated"
  | "not_found"
  | "conflict"
  | "unavailable";
type EditResult =
  { ok: true; metadataRevision: number } | { ok: false; code: EditFailure };

function editFailure(error: unknown): EditFailure {
  if (error instanceof VaultError) {
    switch (error.code) {
      case "invalid_request":
      case "unauthenticated":
      case "conflict":
        return error.code;
      case "forbidden":
      case "not_found":
        return "not_found";
    }
  }
  return "unavailable";
}

function sameTags(left: string[], right: string[]) {
  return (
    left.length === right.length && left.every((tag, i) => tag === right[i])
  );
}

// The server action captures this target when rendering the editor.
export async function editVaultMetadata(
  displayed: EditVaultMetadataTarget,
  submitted: unknown,
): Promise<EditResult> {
  const target = editTarget.safeParse(displayed);
  const fields = editFields.safeParse(submitted);
  if (!target.success || !fields.success)
    return { ok: false, code: "invalid_request" };

  const {
    companyId,
    documentId,
    workspaceScope,
    expectedVersionId,
    expectedMetadataRevision,
  } = target.data;
  try {
    const document = await getVaultDocument({ documentId, workspaceScope });
    if (
      !document ||
      document.company_id !== companyId ||
      document.id !== documentId ||
      document.workspace_scope !== workspaceScope
    ) {
      return { ok: false, code: "not_found" };
    }
    if (
      document.head.id !== expectedVersionId ||
      document.metadata_revision !== expectedMetadataRevision
    ) {
      return { ok: false, code: "conflict" };
    }

    const edit = fields.data;
    const unchanged =
      document.title === edit.title &&
      document.folder === edit.folder &&
      sameTags(document.tags, edit.tags);
    const expectedReceiptRevision = unchanged
      ? expectedMetadataRevision
      : expectedMetadataRevision + 1;

    // The worker rechecks write authority, head and revision in the edit transaction.
    const receipt = await vaultJson(
      "editMetadata",
      { documentId, expectedVersionId, expectedMetadataRevision, ...edit },
      workerPayload,
      workerReceipt,
    );
    if (
      receipt.company_id !== companyId ||
      receipt.document_id !== documentId ||
      receipt.document_version_id !== expectedVersionId ||
      receipt.workspace_scope !== workspaceScope ||
      receipt.privileged !== document.privileged ||
      receipt.metadata_revision !== expectedReceiptRevision ||
      receipt.title !== edit.title ||
      receipt.folder !== edit.folder ||
      !sameTags(receipt.tags, edit.tags)
    ) {
      return { ok: false, code: "unavailable" };
    }
    return { ok: true, metadataRevision: receipt.metadata_revision };
  } catch (error) {
    return { ok: false, code: editFailure(error) };
  }
}
