import {
  canViewPrivileged,
  workspaceScopeSchema,
  type RoleView,
  type WorkspaceScope,
} from "@opencharter/core";
import { EmptyState, PageHeader } from "@opencharter/ui";
import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "../../../lib/auth/session";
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
import { VaultVersionReview } from "./vault-version-review";
import { VaultUpload } from "./vault-upload";

function canWriteVault(view: RoleView, scope: WorkspaceScope) {
  // Counsel and Finance can read Equity when scoped for it. The worker checks writes again.
  return (
    Boolean(getWorkspace(view, scope)) &&
    !(
      scope === "equity" &&
      (view.role === "counsel" || view.role === "finance")
    )
  );
}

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
  const canWrite = canWriteVault(view, scope);
  const user =
    canWrite || query.type === "version" ? await getSessionUser() : null;
  const identity = canWrite &&
    user && {
      expectedCompanyId: membership.company_id,
      expectedUserId: user.id,
    };
  const uploadKey = user && `${membership.company_id}/${user.id}/${scope}`;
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
          <PageHeader
            title={title}
            action={
              <div className="flex flex-wrap gap-2">
                {fromWorkspace}
                {identity && (
                  <VaultUpload
                    key={uploadKey}
                    identity={identity}
                    options={{
                      mode: "create",
                      scope,
                      folder: query.folder,
                      destinations: workspaceScopeSchema.options
                        .filter((destination) =>
                          canWriteVault(view, destination),
                        )
                        .map((destination) => ({
                          scope: destination,
                          canMarkPrivileged:
                            destination === "legal" &&
                            canViewPrivileged(view, destination),
                        })),
                    }}
                  />
                )}
              </div>
            }
          />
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
      return (
        <VaultHistory
          scope={scope}
          page={page}
          before={query.before}
          canEdit={Boolean(identity)}
          uploadAction={
            identity && (
              <VaultUpload
                key={`${uploadKey}/${page.document.id}`}
                identity={identity}
                options={{
                  mode: "append",
                  scope,
                  documentId: page.document.id,
                  headVersionId: page.document.head.id,
                  headVersionNumber: page.document.head.version_number,
                  privileged: page.document.privileged,
                }}
              />
            )
          }
        />
      );
    }
    case "version": {
      if (!user) redirect("/sign-in");
      const result = await getVaultVersion(
        {
          ...selection,
          documentId: query.documentId,
          versionId: query.versionId,
        },
        { expectedUserId: user.id, signal: AbortSignal.timeout(10_000) },
      ).catch(handleVaultReadError);
      if (result === undefined) break;
      if (!result) notFound();
      return (
        <>
          <VaultVersion scope={scope} result={result} />
          <VaultVersionReview
            target={{
              companyId: membership.company_id,
              userId: user.id,
              workspaceScope: scope,
              documentId: result.document.id,
              versionId: result.version.id,
            }}
            privileged={result.document.privileged}
            canDecide={
              canWrite && result.version.id === result.document.head.id
            }
            page={query.page ?? 1}
            decisionId={query.decision}
          />
        </>
      );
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
