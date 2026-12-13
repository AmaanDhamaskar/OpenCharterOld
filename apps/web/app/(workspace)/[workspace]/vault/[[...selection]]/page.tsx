import { notFound } from "next/navigation";
import { getWorkspaceScope } from "../../../../../lib/workspace/routes";
import { VaultPage } from "../../../_vault/vault-page";

export default async function ScopedVault({
  params,
  searchParams,
}: PageProps<"/[workspace]/vault/[[...selection]]">) {
  const { workspace, selection } = await params;
  const scope = getWorkspaceScope(workspace);
  if (!scope || scope === "record") notFound();

  return (
    <VaultPage scope={scope} segments={selection} searchParams={searchParams} />
  );
}
