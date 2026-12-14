import { type WorkspaceScope } from "@opencharter/core";
import { EmptyState } from "@opencharter/ui";
import Link from "next/link";
import type { listVaultDocuments } from "../../../lib/vault/listing";
import { vaultFolderSchema } from "../../../lib/vault/browse-inputs";
import {
  vaultCatalogPath,
  vaultPath,
  type readVaultRoute,
} from "../../../lib/vault/paths";
import { VaultPagination } from "./vault-links";
import { folderLabels, VaultDate, VaultLabels } from "./vault-metadata";

export function VaultCatalog({
  scope,
  query: { folder, after },
  page: { items, nextCursor },
}: {
  scope: WorkspaceScope;
  query: Extract<ReturnType<typeof readVaultRoute>, { type: "catalog" }>;
  page: Awaited<ReturnType<typeof listVaultDocuments>>;
}) {
  return (
    <>
      <div className="mb-5 flex flex-wrap justify-between gap-2">
        <nav aria-label="Folders" className="flex flex-wrap gap-2">
          {[undefined, ...vaultFolderSchema.options].map((value) => (
            <Link
              key={value ?? "all"}
              href={vaultCatalogPath(scope, value)}
              prefetch={false}
              aria-current={folder === value ? "page" : undefined}
              className="oc-button"
              data-variant="quiet"
            >
              {value ? folderLabels[value] : "All folders"}
            </Link>
          ))}
        </nav>
        <Link
          href="/search"
          prefetch={false}
          className="oc-button"
          data-variant="secondary"
        >
          Search vault
        </Link>
      </div>
      {items.length === 0 ? (
        <EmptyState
          title="No documents"
          description={
            after
              ? "This page has no documents. Return to the first page to browse again."
              : folder
                ? "Documents filed in this folder will appear here."
                : "Documents filed in this workspace will appear here."
          }
        />
      ) : (
        <ul
          role="list"
          aria-label="Documents"
          className="divide-y divide-outline-subtle rounded-card border border-outline-subtle"
        >
          {items.map((document) => (
            <li
              key={document.id}
              className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,auto)] sm:p-4"
            >
              <div className="min-w-0">
                <Link
                  href={vaultPath(scope, { documentId: document.id })}
                  prefetch={false}
                  className="font-semibold wrap-anywhere text-accent underline underline-offset-2"
                >
                  <bdi>{document.title}</bdi>
                </Link>
                <VaultLabels
                  privileged={document.privileged}
                  tags={document.tags}
                />
              </div>
              <p className="text-text-secondary sm:text-right">
                {folderLabels[document.folder]}{" "}
                <span aria-hidden="true">·</span>{" "}
                <span className="whitespace-nowrap">
                  Updated <VaultDate value={document.updated_at} />
                </span>
              </p>
            </li>
          ))}
        </ul>
      )}
      <VaultPagination
        first={after && vaultCatalogPath(scope, folder)}
        next={
          nextCursor ? vaultCatalogPath(scope, folder, nextCursor) : undefined
        }
      />
    </>
  );
}
