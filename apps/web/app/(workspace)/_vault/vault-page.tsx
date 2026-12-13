import type { WorkspaceScope } from "@opencharter/core";
import { EmptyState, PageHeader } from "@opencharter/ui";
import { notFound, redirect } from "next/navigation";
import { VaultError } from "../../../lib/vault";
import {
  getVaultVersion,
  listVaultDocuments,
  listVaultVersions,
} from "../../../lib/vault/listing";
import { readVaultRoute, vaultPath } from "../../../lib/vault/paths";
import { requireWorkspaceMembership } from "../../../lib/workspace/membership";
import { getWorkspace, workspacePages } from "../../../lib/workspace/routes";
import { VaultCatalog } from "./vault-catalog";
import { VaultHistory, VaultVersion } from "./vault-document";
import { VaultBackLink } from "./vault-links";

function handleVaultReadError(error: unknown) {
  if (!(error instanceof VaultError)) throw error;
  if (error.code === "unauthenticated") redirect("/sign-in");
  if (error.code === "forbidden" || error.code === "not_found") notFound();
  return undefined;
}

export async function VaultPage({
  scope,
  segments,
  searchParams,
}: {
  scope: WorkspaceScope;
  segments?: string[];
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { membership, view } = await requireWorkspaceMembership();
  if (!getWorkspace(view, scope)) notFound();

  const title =
    scope === "record" ? "Vault" : `${workspacePages[scope].label} documents`;
  const query = readVaultRoute(segments, await searchParams);
  const fromWorkspace = (
    <VaultBackLink href={`/${scope}`}>
      {workspacePages[scope].label}
    </VaultBackLink>
  );
  if (!query) {
    return (
      <>
        <PageHeader title={title} />
        <EmptyState
          title="Invalid vault URL"
          description="Open the vault to browse its documents."
          action={
            <VaultBackLink href={vaultPath(scope)}>Back to vault</VaultBackLink>
          }
        />
      </>
    );
  }

  // The independently verified metadata session must still be in the company shown by the shell.
  const selection = {
    workspaceScope: scope,
    expectedCompanyId: membership.company_id,
  };
  switch (query.type) {
    case "catalog": {
      const page = await listVaultDocuments({
        ...selection,
        folder: query.folder,
        cursor: query.after,
      }).catch(handleVaultReadError);
      if (!page) break;
      return (
        <>
          <PageHeader title={title} action={fromWorkspace} />
          <VaultCatalog scope={scope} query={query} page={page} />
        </>
      );
    }
    case "history": {
      const page = await listVaultVersions({
        ...selection,
        documentId: query.documentId,
        cursor: query.before,
      }).catch(handleVaultReadError);
      if (page === undefined) break;
      if (!page) notFound();
      return <VaultHistory scope={scope} page={page} before={query.before} />;
    }
    case "version": {
      const result = await getVaultVersion({
        ...selection,
        documentId: query.documentId,
        versionId: query.versionId,
      }).catch(handleVaultReadError);
      if (result === undefined) break;
      if (!result) notFound();
      return <VaultVersion scope={scope} result={result} />;
    }
  }

  return (
    <>
      <PageHeader title={title} action={fromWorkspace} />
      <EmptyState
        title="Vault unavailable"
        description="Reload this page to try again."
      />
    </>
  );
}
