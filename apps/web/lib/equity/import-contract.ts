import { equityWireLimits } from "@opencharter/core";

export const importMediaType = "application/octet-stream";
export const importHeaderLimit = 12 * 1024;
export const importBodyLimit =
  equityWireLimits.importSourceBytes + importHeaderLimit + 1;

export const importMessages = {
  invalid_request: "Select one OCF manifest and its sibling JSON files.",
  invalid_files:
    "Use unique, portable JSON file names and stay within the file and package limits.",
  invalid_package:
    "Use an OCF v1.2.1 export with valid UTF-8 and every unchanged file listed in its manifest.",
  invalid_references:
    "The OCF package has missing or incorrect ledger references. Correct the source records and export the full file set again.",
  invalid_history:
    "The OCF package could not produce a valid ledger. Check the source history and export the full file set again.",
  invalid_manifest: "Select the OCF manifest in the manifest field.",
  unauthenticated: "Sign in again before submitting an import.",
  forbidden: "Your current access does not allow Equity imports.",
  changed: "Your Equity selection changed. Reload this page before submitting.",
  posted: "OCF imports require an empty Equity ledger.",
  cancelled: "The import was cancelled before dispatch.",
  timeout: "The import timed out before dispatch. Try again.",
  unavailable: "Equity import is unavailable. Try again.",
  uncertain:
    "Import outcome unconfirmed. Ask a company administrator to check the review queue for this submission.",
} as const;

export type ImportCode = keyof typeof importMessages;

export const importStatusCodes: Record<ImportCode, number> = {
  invalid_request: 400,
  invalid_files: 400,
  invalid_package: 400,
  invalid_references: 422,
  invalid_history: 422,
  invalid_manifest: 400,
  unauthenticated: 401,
  forbidden: 403,
  changed: 409,
  posted: 409,
  cancelled: 408,
  timeout: 408,
  unavailable: 503,
  uncertain: 503,
};

const fileName = /^[A-Z0-9][A-Z0-9_-]*(?:\.[A-Z0-9][A-Z0-9_-]*)*$/i;

export function validImportFiles(
  files: readonly { name: string; size: number }[],
) {
  const { importFiles, importSourceBytes, sourceFrameBytes, fileNameLength } =
    equityWireLimits;
  if (files.length === 0 || files.length > importFiles) return false;
  const names = new Set<string>();
  let total = 0;
  for (const { name, size } of files) {
    const folded = name.toLowerCase();
    total += size;
    if (
      !Number.isSafeInteger(size) ||
      size < 1 ||
      size > sourceFrameBytes ||
      total > importSourceBytes ||
      name.length > fileNameLength ||
      !fileName.test(name) ||
      !folded.endsWith(".json") ||
      /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\./iu.test(name) ||
      names.has(folded)
    ) {
      return false;
    }
    names.add(folded);
  }
  return true;
}
