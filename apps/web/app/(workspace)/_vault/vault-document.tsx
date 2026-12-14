import type { WorkspaceScope } from "@opencharter/core";
import { Badge, Button, EmptyState, PageHeader } from "@opencharter/ui";
import { revalidatePath } from "next/cache";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  editVaultMetadata,
  type EditVaultMetadataTarget,
} from "../../../lib/vault/catalog-edit";
import type {
  getVaultVersion,
  listVaultVersions,
} from "../../../lib/vault/listing";
import { vaultHistoryPath, vaultPath } from "../../../lib/vault/paths";
import { VaultEditForm } from "./vault-edit-form";
import { VaultBackLink, VaultPagination } from "./vault-links";
import { folderLabels, VaultDate, VaultLabels } from "./vault-metadata";
import { VaultVersionStatus } from "./vault-term-review";

type History = NonNullable<Awaited<ReturnType<typeof listVaultVersions>>>;
type ExactVersion = NonNullable<Awaited<ReturnType<typeof getVaultVersion>>>;

const byteFormat = new Intl.NumberFormat("en-GB", {
  style: "unit",
  unit: "byte",
  unitDisplay: "long",
});

function DocumentHeading({
  document,
  action,
}: {
  document: History["document"];
  action: ReactNode;
}) {
  return (
    <div className="mb-5 min-w-0 [&_h1]:wrap-anywhere [&_h1]:[unicode-bidi:plaintext]">
      <PageHeader title={document.title} action={action} />
      <p className="text-text-secondary">{folderLabels[document.folder]}</p>
      <VaultLabels privileged={document.privileged} tags={document.tags} />
    </div>
  );
}

function VaultMetadataEditor({ document }: { document: History["document"] }) {
  const displayed: EditVaultMetadataTarget = {
    companyId: document.company_id,
    documentId: document.id,
    workspaceScope: document.workspace_scope,
    expectedVersionId: document.head.id,
    expectedMetadataRevision: document.metadata_revision,
  };
  const historyPath = vaultHistoryPath(document.workspace_scope, document.id);

  async function saveMetadata(fields: unknown) {
    "use server";
    const result = await editVaultMetadata(displayed, fields);
    if (result.ok) revalidatePath(historyPath);
    return result;
  }

  return (
    <VaultEditForm
      title={document.title}
      folder={document.folder}
      tags={document.tags}
      saveAction={saveMetadata}
    />
  );
}

export function VaultHistory({
  scope,
  page: { document, items, nextCursor },
  before,
  canEdit,
  uploadAction,
}: {
  scope: WorkspaceScope;
  page: History;
  before?: number;
  canEdit: boolean;
  uploadAction?: ReactNode;
}) {
  const documentId = document.id;
  return (
    <>
      <DocumentHeading
        document={document}
        action={
          <div className="flex flex-wrap gap-2">
            <VaultBackLink href={vaultPath(scope)}>Back to vault</VaultBackLink>
            {canEdit && (
              <VaultMetadataEditor key={document.id} document={document} />
            )}
            {uploadAction}
          </div>
        }
      />
      <section aria-labelledby="version-history-title">
        <h2 id="version-history-title" className="mb-3 text-xl font-semibold">
          Version history
        </h2>
        {items.length === 0 ? (
          <EmptyState
            title="No versions on this page"
            description="Return to the first page to see the latest version."
          />
        ) : (
          <ol
            role="list"
            className="divide-y divide-outline-subtle rounded-card border border-outline-subtle"
          >
            {items.map((version) => (
              <li
                key={version.id}
                className="flex flex-wrap justify-between gap-2 p-3 sm:p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={vaultPath(scope, {
                      documentId,
                      versionId: version.id,
                    })}
                    prefetch={false}
                    className="font-semibold text-accent underline underline-offset-2"
                  >
                    Version {version.version_number}
                  </Link>
                  {version.id === document.head.id && <Badge>Current</Badge>}
                </div>
                <p className="text-text-secondary">
                  <VaultDate value={version.created_at} />
                </p>
              </li>
            ))}
          </ol>
        )}
        <VaultPagination
          first={
            before === undefined
              ? undefined
              : vaultHistoryPath(scope, documentId)
          }
          next={
            nextCursor === null
              ? undefined
              : vaultHistoryPath(scope, documentId, nextCursor)
          }
        />
      </section>
    </>
  );
}

export function VaultVersion({
  scope,
  result: { document, version },
  isCurrent = version.id === document.head.id,
}: {
  scope: WorkspaceScope;
  result: ExactVersion;
  isCurrent?: boolean;
}) {
  return (
    <>
      <DocumentHeading
        document={document}
        action={
          <VaultBackLink href={vaultHistoryPath(scope, document.id)}>
            Back to version history
          </VaultBackLink>
        }
      />
      <section
        aria-labelledby="version-title"
        className="rounded-card border border-outline-subtle p-4"
      >
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h2 id="version-title" className="text-xl font-semibold">
            Version {version.version_number}
          </h2>
          <VaultVersionStatus initialIsCurrent={isCurrent} />
        </div>
        <dl className="grid gap-4 wrap-anywhere sm:grid-cols-3">
          <div>
            <dt className="text-text-secondary">Added</dt>
            <dd>
              <VaultDate value={version.created_at} />
            </dd>
          </div>
          <div>
            <dt className="text-text-secondary">File type</dt>
            <dd>{version.media_type}</dd>
          </div>
          <div>
            <dt className="text-text-secondary">File size</dt>
            <dd className="tabular-nums">
              {byteFormat.format(version.size_bytes)}
            </dd>
          </div>
        </dl>
        <form className="mt-4" method="post" action="/api/vault/download">
          <input type="hidden" name="workspaceScope" value={scope} />
          <input type="hidden" name="documentId" value={document.id} />
          <input type="hidden" name="versionId" value={version.id} />
          <Button type="submit">Download original</Button>
        </form>
      </section>
    </>
  );
}
