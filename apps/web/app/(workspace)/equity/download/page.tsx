import { PageHeader } from "@opencharter/ui";
import {
  downloadSelectionDigest,
  readDownloadSelection,
} from "../../../../lib/equity/download";
import { EquityLedgerReadError } from "../../../../lib/equity/ledger-read";
import { DownloadActions } from "./download-actions";

async function downloadPage() {
  try {
    const { selection, revision, hasIssuer } = await readDownloadSelection(
      AbortSignal.timeout(10_000),
    );
    if (!hasIssuer) return { message: "There is no posted issuer to export." };
    return { revision, digest: downloadSelectionDigest(selection) };
  } catch (error) {
    if (error instanceof EquityLedgerReadError && error.code === "forbidden") {
      return {
        message: "Your current access does not allow Equity downloads.",
      };
    }
    return {
      message: "The Equity ledger is unavailable. Reload and try again.",
    };
  }
}

export default async function EquityDownloadPage() {
  const { message, revision, digest } = await downloadPage();
  return (
    <>
      <PageHeader title="Equity downloads" />
      {revision && digest ? (
        <div className="grid max-w-2xl gap-4">
          <p className="text-text-secondary">
            Ledger revision <span className="tabular-nums">{revision}</span>
          </p>
          <DownloadActions key={digest} revision={revision} digest={digest} />
        </div>
      ) : (
        <p role="status" className="text-text-secondary">
          {message}
        </p>
      )}
    </>
  );
}
