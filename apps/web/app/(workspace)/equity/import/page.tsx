import { EmptyState, PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { readImportSelection } from "../../../../lib/equity/import-selection";
import { EquityLedgerReadError } from "../../../../lib/equity/ledger-read";
import { ImportForm } from "./import-form";

async function importPage() {
  try {
    const initial = await readImportSelection(AbortSignal.timeout(10_000));
    if (initial.selection.revision !== "0")
      return { message: "OCF imports require an empty Equity ledger." };
    return { digest: initial.digest, canReview: initial.canReview };
  } catch (error) {
    if (error instanceof EquityLedgerReadError && error.code === "forbidden")
      return { message: "Your current access does not allow Equity imports." };
    return { message: "Equity import is unavailable. Reload and try again." };
  }
}

export default async function EquityImportPage() {
  const { message, digest, canReview } = await importPage();
  return (
    <>
      <PageHeader
        title="Import an OCF file set"
        action={
          digest ? (
            <Link href="/equity" prefetch={false} className="oc-button">
              Back to Equity
            </Link>
          ) : undefined
        }
      />
      {digest ? (
        <ImportForm key={digest} digest={digest} canReview={canReview} />
      ) : (
        <EmptyState title="Import unavailable" description={message} />
      )}
    </>
  );
}
