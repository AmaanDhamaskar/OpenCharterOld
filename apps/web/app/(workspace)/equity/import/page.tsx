import { EmptyState, PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { readImportSelection } from "../../../../lib/equity/import-selection";
import { EquityLedgerReadError } from "../../../../lib/equity/ledger-read";
import { ImportForm } from "./import-form";

type Ready = {
  digest: string;
  retryScope: string;
  canReview: boolean;
  canSubmit: boolean;
};
type ImportPageState = { message: string } | Ready;

async function importPage(): Promise<ImportPageState> {
  try {
    const initial = await readImportSelection(AbortSignal.timeout(10_000));
    return {
      digest: initial.digest,
      retryScope: initial.retryScope,
      canReview: initial.canReview,
      canSubmit: initial.selection.revision === "0",
    };
  } catch (error) {
    if (error instanceof EquityLedgerReadError && error.code === "forbidden")
      return { message: "Your current access does not allow Equity imports." };
    return { message: "Equity import is unavailable. Reload and try again." };
  }
}

export default async function EquityImportPage() {
  const initial = await importPage();
  return (
    <>
      <PageHeader
        title="Import an OCF file set"
        action={
          "digest" in initial ? (
            <Link href="/equity" prefetch={false} className="oc-button">
              Back to Equity
            </Link>
          ) : undefined
        }
      />
      {"digest" in initial ? (
        <>
          {!initial.canSubmit && (
            <EmptyState
              title="Import unavailable"
              description="OCF imports require an empty Equity ledger."
            />
          )}
          <ImportForm key={initial.digest} {...initial} />
        </>
      ) : (
        <EmptyState title="Import unavailable" description={initial.message} />
      )}
    </>
  );
}
