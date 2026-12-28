// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  createReviewRenditionOpener,
  requireActiveRendition,
} from "../pdf/review-rendition.ts";
import { maxPassphraseBytes, openSharedPdf } from "./payloads.ts";
import { decodeSealedPdfFrame } from "./shared-pdf-frame.ts";

export const {
  open: openSealedReviewRendition,
  read: readSealedReviewRendition,
} = createReviewRenditionOpener(
  "sealed",
  async (frame, slot, secret, remainingSetBytes, signal) => {
    if (typeof secret !== "string" || secret.length > maxPassphraseBytes) {
      throw new Error("verification_failed");
    }
    const { frameSha256, payload } = await decodeSealedPdfFrame(
      frame,
      slot.artifactPurpose,
      remainingSetBytes,
    );
    try {
      requireActiveRendition(signal);
      if (frameSha256 !== slot.frameSha256) {
        throw new Error("verification_failed");
      }
      // T20 copies the payload synchronously before deriving its local key.
      return openSharedPdf(
        secret,
        slot.sealedKeyParameters,
        {
          companyId: slot.companyId,
          envelopeId: slot.envelopeId,
          revision: slot.reviewRevisionNumber,
          reviewRevisionId: slot.reviewRevisionId,
          resourceId: slot.resourceId,
          documentId: slot.documentId,
          documentSlot: slot.documentSlot,
          sourceVersionId: slot.documentVersionId,
          purpose: slot.artifactPurpose,
        },
        payload,
      );
    } finally {
      payload.nonce.fill(0);
      payload.ciphertext.fill(0);
    }
  },
);
