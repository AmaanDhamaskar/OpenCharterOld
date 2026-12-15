import "server-only";

import { buildCapTable, encodeEquityCsv } from "@opencharter/equity/server";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { getEquityLedgerSession } from "../auth/session";
import { type DownloadFormat, downloadFormats } from "./download-contract";
import type { withAuthorizedEquityExport } from "./export-authorization";
import { EquityLedgerReadError, readBoundEquityLedger } from "./ledger-read";
import { prepareOcfDownload } from "./ocf-download";

type Prepare = Parameters<typeof withAuthorizedEquityExport>[1];
type Selection = Parameters<Prepare>[0]["selection"];

export async function readDownloadSelection(signal: AbortSignal) {
  const session = await getEquityLedgerSession(signal, () =>
    signal.throwIfAborted(),
  );
  if (session.status !== "authorized")
    throw new EquityLedgerReadError(session.status);
  const { companyId, userId } = session;
  const { snapshot, selection } = await readBoundEquityLedger(
    { mode: "initial", companyId, userId },
    signal,
  );

  return {
    revision: selection.revision,
    selection,
    hasIssuer: snapshot.objects.some(
      ({ object_type }) => object_type === "ISSUER",
    ),
  };
}

/** Compare page and request selections without sending the bound grant to the browser. */
export function downloadSelectionDigest(selection: Selection) {
  const {
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    role,
    workspaceScopes,
    revision,
  } = selection;
  return createHash("sha256")
    .update(
      JSON.stringify([
        "opencharter.equity.download.v1",
        companyId,
        userId,
        membershipId,
        membershipUpdatedAt,
        role,
        workspaceScopes,
        revision,
      ]),
    )
    .digest("hex");
}

const csvHeaders = [
  "Ledger revision",
  "As of (UTC)",
  "Stock class ID",
  "Stock class",
  "Stakeholder ID",
  "Stakeholder",
  "Outstanding shares",
];

const csvLabelLength = 64;
const csvBatchRows = 64;

function csvLabel(name: string) {
  if (name.length <= csvLabelLength) return name;
  const characters = Array.from(name);
  if (characters.length <= csvLabelLength) return name;
  return characters.slice(0, csvLabelLength - 1).join("") + "…";
}

function encodeOutstandingRows(rows: string[][], checkActive: () => void) {
  const encoded = encodeEquityCsv(csvHeaders, rows);
  checkActive();
  if (encoded.ok) return encoded.value;
  if (encoded.code !== "input_limit")
    throw new EquityLedgerReadError("unavailable");

  // Two exact OCF IDs can each use 16,384 UTF-16 units. A batch of 64
  // rows leaves room under T13's text and byte limits for quoted IDs,
  // bounded labels, exact share counts, and framing.
  const header = encodeEquityCsv(csvHeaders, []);
  if (!header.ok) throw new EquityLedgerReadError("unavailable");
  const parts = [header.value.bytes];
  for (let start = 0; start < rows.length; start += csvBatchRows) {
    const batch = encodeEquityCsv(
      csvHeaders,
      rows.slice(start, start + csvBatchRows),
    );
    checkActive();
    if (!batch.ok) throw new EquityLedgerReadError("unavailable");
    parts.push(batch.value.bytes.subarray(header.value.bytes.byteLength));
  }
  return { ...header.value, bytes: Buffer.concat(parts) };
}

function prepareOutstandingCsv(
  { snapshot }: Parameters<Prepare>[0],
  asOf: string,
  checkActive: () => void,
) {
  const { revision, objects } = snapshot;
  const table = buildCapTable(
    objects.map(({ payload }) => payload),
    asOf,
    "include-available-reserves",
  );
  checkActive();
  if (!table.ok || revision === "0")
    throw new EquityLedgerReadError("unavailable");
  const { outstanding, stakeholders, stockClasses } = table.value;
  const names = new Map<string, string>(
    stakeholders.map(({ id, legalName }) => [id, csvLabel(legalName)]),
  );
  const classes = new Map<string, string>(
    stockClasses.map(({ id, name }) => [id, csvLabel(name)]),
  );
  const rows = outstanding.byClass.flatMap(({ id, holdings }) => {
    checkActive();
    const name = classes.get(id);
    if (name === undefined) throw new EquityLedgerReadError("unavailable");
    if (!holdings.length) return [[revision, asOf, id, name, "", "", "0"]];
    return holdings.map(({ holderId, shares }) => {
      const holder = names.get(holderId);
      if (holder === undefined) throw new EquityLedgerReadError("unavailable");
      return [revision, asOf, id, name, holderId, holder, shares];
    });
  });
  if (!rows.length) rows.push([revision, asOf, "", "", "", "", ""]);

  return encodeOutstandingRows(rows, checkActive);
}

export function prepareDownloadResponse(
  format: DownloadFormat,
  authorized: Parameters<Prepare>[0],
  activity: Parameters<Prepare>[1],
) {
  const { snapshot, receipt } = authorized;
  activity.checkActive();
  if (format !== receipt.format) throw new EquityLedgerReadError("unavailable");
  const asOf = receipt.authorized_at.slice(0, 10);
  const file =
    format === "ocf"
      ? {
          ...downloadFormats.ocf,
          bytes: prepareOcfDownload(authorized, activity, {
            as_of: asOf,
            generated_at: `${receipt.authorized_at.slice(0, 19)}Z`,
          }),
        }
      : prepareOutstandingCsv(authorized, asOf, activity.checkActive);

  const response = new Response(new Uint8Array(file.bytes), {
    headers: {
      "Cache-Control": "private, no-store, no-transform",
      "Content-Disposition": `attachment; filename="${file.name}"`,
      "Content-Length": String(file.bytes.byteLength),
      "Content-Type": file.mediaType,
      "X-Content-Type-Options": "nosniff",
      "X-Equity-Revision": snapshot.revision,
    },
  });
  activity.checkActive();
  return response;
}
