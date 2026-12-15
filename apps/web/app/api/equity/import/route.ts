import "server-only";

import { previewEquityPosting } from "@opencharter/equity/server";
import { z } from "zod";
import { appOrigin } from "../../../../lib/auth/config";
import {
  importBodyLimit,
  importMediaType,
  importStatusCodes,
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
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(request: Request) {
  function fail(code: ImportCode, submissionId?: string) {
    if (!request.bodyUsed) void request.body?.cancel().catch(() => {});
    return Response.json(
      { code, submissionId },
      { status: importStatusCodes[code], headers },
    );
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

  const { submissionId } = parsed.data;
  const refuse = (code: ImportCode) => fail(code, submissionId);
  const deadline = AbortSignal.timeout(20_000);
  const uploadSignal = AbortSignal.any([request.signal, deadline]);
  let handedOff = false;
  try {
    const { snapshot, selection, digest } =
      await readImportSelection(uploadSignal);
    if (parsed.data.digest !== digest) return refuse("changed");
    if (selection.revision !== "0") return refuse("posted");

    const { files, decoded } = await readImportUpload(request, uploadSignal);
    uploadSignal.throwIfAborted();
    const preview = previewEquityPosting(
      snapshot,
      {
        stage: "prepare",
        draft: {
          companyId: selection.companyId,
          expectedRevision: selection.revision,
          intent: "import_ocf",
          source: "external",
          objects: decoded.objects,
          evidence: [],
          importContext: decoded.importContext,
        },
      },
      decoded.manifest,
    );
    uploadSignal.throwIfAborted();
    if (!preview.ok) {
      if (preview.code === "snapshot_mismatch") return refuse("changed");
      return refuse(
        preview.code === "missing_reference" ||
          preview.code === "wrong_reference_type"
          ? "invalid_references"
          : "invalid_history",
      );
    }

    handedOff = true;
    const { receipt } = await submitEquityProposal(
      {
        kind: "import",
        selection,
        submissionId,
        files,
        evidence: [],
      },
      request.signal,
    );
    return Response.json(
      { requestId: receipt.request_id, submissionId },
      { status: 201, headers },
    );
  } catch (error) {
    if (error instanceof EquityProposalSubmissionError)
      return refuse(error.code);
    if (handedOff) return refuse("uncertain");
    if (request.signal.aborted) return refuse("cancelled");
    if (deadline.aborted) return refuse("timeout");
    if (
      error instanceof ImportUploadError ||
      error instanceof EquityLedgerReadError
    ) {
      return refuse(error.code);
    }
    return refuse("unavailable");
  }
}
