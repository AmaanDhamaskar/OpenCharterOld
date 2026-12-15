import "server-only";

import { z } from "zod";
import { appOrigin } from "../../../../lib/auth/config";
import {
  importBodyLimit,
  importMediaType,
  type ImportCode,
} from "../../../../lib/equity/import-contract";
import { readImportSelection } from "../../../../lib/equity/import-selection";
import {
  ImportUploadError,
  readImportUpload,
} from "../../../../lib/equity/import-upload";
import { EquityLedgerReadError } from "../../../../lib/equity/ledger-read";
import {
  EquityProposalSubmissionError,
  submitEquityProposal,
} from "../../../../lib/equity/proposal-submission";

export const runtime = "nodejs";

const identity = z.strictObject({
  digest: z
    .string()
    .length(64)
    .regex(/^[0-9a-f]+$/u),
  submissionId: z.uuid().refine((id) => id === id.toLowerCase()),
});
const statusCodes: Record<ImportCode, number> = {
  invalid_request: 400,
  invalid_files: 400,
  invalid_package: 400,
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
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(request: Request) {
  function fail(code: ImportCode) {
    if (!request.bodyUsed) void request.body?.cancel().catch(() => {});
    return Response.json({ code }, { status: statusCodes[code], headers });
  }

  const origin = appOrigin();
  if (!origin) return fail("unavailable");
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (
    request.headers.get("Origin") !== origin.origin ||
    request.headers.get("Host")?.toLowerCase() !== origin.host ||
    (fetchSite !== null && fetchSite !== "same-origin")
  ) {
    return fail("forbidden");
  }

  const advertisedLength = request.headers.get("Content-Length");
  if (
    request.headers.get("Content-Type") !== importMediaType ||
    request.headers.has("Content-Encoding") ||
    request.headers.has("Sec-Purpose") ||
    request.headers.has("Purpose") ||
    new URL(request.url).search ||
    (advertisedLength !== null &&
      (!/^\d+$/u.test(advertisedLength) ||
        Number(advertisedLength) > importBodyLimit))
  ) {
    return fail("invalid_request");
  }
  const parsed = identity.safeParse({
    digest: request.headers.get("X-Equity-Selection"),
    submissionId: request.headers.get("X-Equity-Submission"),
  });
  if (!parsed.success) return fail("invalid_request");

  const deadline = AbortSignal.timeout(20_000);
  const uploadSignal = AbortSignal.any([request.signal, deadline]);
  try {
    const { selection, digest } = await readImportSelection(uploadSignal);
    if (parsed.data.digest !== digest) return fail("changed");
    if (selection.revision !== "0") return fail("posted");

    const files = await readImportUpload(request, uploadSignal);
    const { receipt } = await submitEquityProposal(
      {
        kind: "import",
        selection,
        submissionId: parsed.data.submissionId,
        files,
        evidence: [],
      },
      request.signal,
    );
    return Response.json(
      { requestId: receipt.request_id },
      { status: 201, headers },
    );
  } catch (error) {
    if (error instanceof EquityProposalSubmissionError) return fail(error.code);
    if (request.signal.aborted) return fail("cancelled");
    if (deadline.aborted) return fail("timeout");
    if (
      error instanceof ImportUploadError ||
      error instanceof EquityLedgerReadError
    ) {
      return fail(error.code);
    }
    return fail("unavailable");
  }
}
