// SPDX-License-Identifier: AGPL-3.0-or-later

import { mapCheckedPdfFields } from "./field-coordinates.ts";
import { createReviewRenditionSetAccess } from "./review-rendition-set.ts";
import {
  buildCheckedSigningMarkStencils,
  preflightCheckedSigningMarkLayout,
} from "./signing-mark-stencils.ts";
import {
  openStandardReviewRendition,
  readStandardReviewRendition,
} from "./standard-review-rendition.ts";

const { openSet, readForReview } = createReviewRenditionSetAccess(
  "standard",
  openStandardReviewRendition,
  readStandardReviewRendition,
);

export { openSet as openStandardReviewRenditionSet };

export function mapStandardReopenedPdfFields(input: unknown, review: unknown) {
  return mapCheckedPdfFields(readForReview(input, review));
}

export function preflightStandardReopenedSigningMarkLayout(
  input: unknown,
  review: unknown,
  signal?: AbortSignal,
) {
  return preflightCheckedSigningMarkLayout(
    input,
    review,
    signal,
    readForReview,
  );
}

export function buildStandardReopenedSigningMarkStencils(
  request: Parameters<typeof buildCheckedSigningMarkStencils>[0],
) {
  return buildCheckedSigningMarkStencils(request, readForReview);
}
