import "server-only";

import {
  encodeOcfPackage,
  OCF_PACKAGE_LIMITS,
} from "@opencharter/equity/server";
import { z } from "zod";
import type { withAuthorizedEquityExport } from "./export-authorization";
import { EquityLedgerReadError } from "./ledger-read";
import { writeOcfZip } from "./ocf-zip";

type Prepare = Parameters<typeof withAuthorizedEquityExport>[1];
type Authorized = Parameters<Prepare>[0];
type Activity = Parameters<Prepare>[1];
type ExportMetadata = Parameters<typeof encodeOcfPackage>[1];
type ExportDates = Pick<ExportMetadata, "as_of" | "generated_at">;

const dateFields = z.strictObject({
  as_of: z.string().length(10),
  generated_at: z.string().min(20).max(OCF_PACKAGE_LIMITS.contextJsonbBytes),
});
const wholeUtcSecond = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u;

/** Prepare bytes inside T76, before its final authority check. */
export function prepareOcfDownload(
  { snapshot, selection, receipt }: Authorized,
  activity: Activity,
  dates: ExportDates,
) {
  const checkActive = () => {
    activity.checkActive();
    if (activity.signal.aborted)
      throw new EquityLedgerReadError("unavailable");
  };
  checkActive();

  if (
    receipt.format !== "ocf" ||
    receipt.company_id !== snapshot.companyId ||
    receipt.company_id !== selection.companyId ||
    receipt.actor_id !== selection.userId ||
    receipt.membership_id !== selection.membershipId ||
    receipt.membership_updated_at !== selection.membershipUpdatedAt ||
    receipt.ledger_revision !== snapshot.revision ||
    receipt.ledger_revision !== selection.revision
  ) {
    throw new EquityLedgerReadError("unavailable");
  }

  const { objects, revision } = snapshot;
  const context = receipt.import_manifest;
  const fromImport = objects[0]?.source === "external";
  if (
    objects.length > OCF_PACKAGE_LIMITS.objects ||
    (objects.at(-1)?.ledger_revision ?? "0") !== revision ||
    objects.some(
      (row) =>
        row.company_id !== snapshot.companyId ||
        (row.source === "external" &&
          (!fromImport || row.ledger_revision !== "1")),
    ) ||
    (fromImport
      ? context?.ledger_revision !== "1" || !context.metadata
      : context !== null)
  ) {
    throw new EquityLedgerReadError("unavailable");
  }

  const datesResult = dateFields.safeParse(dates);
  if (!datesResult.success) throw new EquityLedgerReadError("unavailable");

  let metadata: ExportMetadata = datesResult.data;
  if (context) {
    if (revision === "1") {
      metadata = context.metadata;
    } else {
      if (!wholeUtcSecond.test(metadata.generated_at))
        throw new EquityLedgerReadError("unavailable");
      if (Object.hasOwn(context.metadata, "comments")) {
        metadata = { ...metadata, comments: context.metadata.comments };
      }
    }
  }

  checkActive();
  // T13 revalidates the complete emitted file set with T12.
  const encoded = encodeOcfPackage(
    objects.map(({ payload }) => payload),
    metadata,
  );
  checkActive();
  if (!encoded.ok) throw new EquityLedgerReadError("unavailable");

  return writeOcfZip(encoded.value, checkActive);
}
