import { VaultPage } from "../../_vault/vault-page";

export default async function RecordVault({
  params,
  searchParams,
}: PageProps<"/vault/[[...selection]]">) {
  return (
    <VaultPage
      scope="record"
      segments={(await params).selection}
      searchParams={searchParams}
    />
  );
}
