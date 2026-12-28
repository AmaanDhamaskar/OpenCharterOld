// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ReviewRenditionError,
  type OpenReviewRendition,
  type ReadReviewRendition,
} from "./review-rendition.ts";

// The sealed browser has no standard worker opener.
export const openStandardReviewRendition: OpenReviewRendition = async () => {
  throw new ReviewRenditionError("processing_unavailable");
};
export const readStandardReviewRendition: ReadReviewRendition = () => undefined;
