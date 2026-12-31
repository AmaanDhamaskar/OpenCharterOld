// SPDX-License-Identifier: AGPL-3.0-or-later

import { companyKeyBytes } from "../byte-views.ts";
import { openEnvelopePayload } from "../envelope-payloads.ts";
import { decodeStandardPdfFrame } from "../standard-pdf-frame.ts";
import { snapshotPdfBytes } from "./bytes.ts";
import { createReviewRenditionOpener } from "./review-rendition.ts";

export const {
  open: openStandardReviewRendition,
  read: readStandardReviewRendition,
} = createReviewRenditionOpener(
  "standard",
  (frame, slot, secret, remainingSetBytes, _signal, requireCurrent) => {
    const { frameSha256, payload } = decodeStandardPdfFrame(
      frame,
      slot.artifactPurpose,
      remainingSetBytes,
    );
    if (frameSha256 !== slot.frameSha256) {
      throw new Error("verification_failed");
    }
    const key = snapshotPdfBytes(secret, companyKeyBytes, companyKeyBytes);
    if (!key) {
      throw new Error("verification_failed");
    }
    try {
      requireCurrent?.();
      return openEnvelopePayload(
        key,
        {
          mode: slot.mode,
          companyId: slot.companyId,
          envelopeId: slot.envelopeId,
          reviewRevisionId: slot.reviewRevisionId,
          resourceId: slot.resourceId,
          keyVersion: slot.keyVersion,
          purpose: slot.artifactPurpose,
        },
        payload,
      );
    } finally {
      key.fill(0);
    }
  },
);
