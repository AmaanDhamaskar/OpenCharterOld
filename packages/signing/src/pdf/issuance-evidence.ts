// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { recordData } from "../sealed/browser-data.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { PDF_SEAL_PROFILE_V1 } from "./seal-reservation.ts";

const id = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const sha256 = z
  .string()
  .length(64)
  .regex(/^[0-9a-f]{64}$/);
const slotFields = {
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  finalizationId: id,
  documentSlot: z.int().min(1).max(pdfProcessingLimits.documents),
  documentId: id,
  sourceVersionId: id,
};
const sealFields = {
  profile: z.literal(PDF_SEAL_PROFILE_V1),
  leafFingerprintSha256: sha256,
};
const issuanceFields = {
  ...slotFields,
  ...sealFields,
  manifestSha256: sha256,
};
const issuerDigests = {
  coveredSha256: sha256,
  tokenSha256: sha256,
};
const artifactFields = { artifactVersionId: id };
const sealedReleaseFields = {
  ciphertextVersionId: id,
  issuanceReceiptId: id,
  purpose: z.literal("final-output"),
  resourceId: id,
  revision: z.int().min(1).max(2_147_483_647),
};
const standardMode = { mode: z.literal("standard") };
const sealedMode = { mode: z.literal("sealed") };

const standardSelection = {
  ...standardMode,
  ...issuanceFields,
  ...artifactFields,
};
const sealedSelection = {
  ...sealedMode,
  ...issuanceFields,
  ...artifactFields,
  ...sealedReleaseFields,
};
const selectionSchema = z
  .discriminatedUnion("mode", [
    z.strictObject(standardSelection),
    z.strictObject(sealedSelection),
  ])
  .readonly();
const receiptSchema = z
  .discriminatedUnion("mode", [
    z.strictObject({ ...standardMode, ...issuanceFields, ...issuerDigests }),
    z.strictObject({
      ...sealedMode,
      ...issuanceFields,
      ...issuerDigests,
      issuanceReceiptId: id,
    }),
  ])
  .readonly();
const completionSchema = z
  .discriminatedUnion("mode", [
    z.strictObject({ ...standardSelection, fileSha256: sha256 }),
    z.strictObject({ ...sealedSelection, fileSha256: sha256 }),
  ])
  .readonly();

const fileFields = {
  ...sealFields,
  ...issuerDigests,
  ...artifactFields,
  fileSha256: sha256,
};
const sealedFile = {
  ...sealedMode,
  ...fileFields,
  ...slotFields,
  ...sealedReleaseFields,
};
const fileSchema = z
  .discriminatedUnion("mode", [
    z.strictObject({ ...standardMode, ...fileFields }),
    z.strictObject(sealedFile),
  ])
  .readonly();

const maxProjectionFields = Object.keys(sealedFile).length;
const match = Object.freeze({
  issuanceBinding: "match",
  wholeFile: "match",
} as const);

export class PdfIssuanceEvidenceError extends Error {
  readonly code = "verification_failed";

  constructor() {
    super("verification_failed");
    this.name = "PdfIssuanceEvidenceError";
  }
}

function snapshot(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== "object") {
    throw new PdfIssuanceEvidenceError();
  }
  const prototype: unknown = Object.getPrototypeOf(input);
  if (prototype !== null && prototype !== Object.prototype) {
    throw new PdfIssuanceEvidenceError();
  }
  return recordData(input, 1, maxProjectionFields);
}

function sameFields<Key extends string>(
  fields: Record<Key, unknown>,
  expected: Record<NoInfer<Key>, unknown>,
  actual: Record<NoInfer<Key>, unknown>,
): boolean {
  return (Object.keys(fields) as Key[]).every(
    (key) => expected[key] === actual[key],
  );
}

/** Compare authenticated record projections and independently verified local facts. */
export function matchPdfIssuanceEvidence(
  selectionInput: unknown,
  receiptInput: unknown,
  completionInput: unknown,
  fileInput: unknown,
): typeof match {
  try {
    const selection = selectionSchema.parse(snapshot(selectionInput));
    const receipt = receiptSchema.parse(snapshot(receiptInput));
    const completion = completionSchema.parse(snapshot(completionInput));
    const file = fileSchema.parse(snapshot(fileInput));

    if (
      selection.mode !== receipt.mode ||
      selection.mode !== completion.mode ||
      selection.mode !== file.mode ||
      !sameFields(issuanceFields, selection, receipt) ||
      !sameFields(issuanceFields, selection, completion) ||
      !sameFields(artifactFields, selection, completion) ||
      !sameFields(artifactFields, selection, file) ||
      !sameFields(sealFields, receipt, file) ||
      !sameFields(issuerDigests, receipt, file) ||
      completion.fileSha256 !== file.fileSha256
    ) {
      throw new PdfIssuanceEvidenceError();
    }

    if (
      selection.mode === "sealed" &&
      (receipt.mode !== "sealed" ||
        completion.mode !== "sealed" ||
        file.mode !== "sealed" ||
        selection.issuanceReceiptId !== receipt.issuanceReceiptId ||
        !sameFields(sealedReleaseFields, selection, completion) ||
        !sameFields(sealedReleaseFields, selection, file) ||
        !sameFields(slotFields, selection, file))
    ) {
      throw new PdfIssuanceEvidenceError();
    }
    return match;
  } catch {
    // Keep evidence, Zod issues and input exceptions out of the failure.
    throw new PdfIssuanceEvidenceError();
  }
}
