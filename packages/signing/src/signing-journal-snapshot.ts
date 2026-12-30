// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import { z } from "zod";
import {
  isRecord,
  readData,
  snapshot,
  storedReviewSchema,
} from "./review-commitment-projections.ts";
import {
  SIGNING_EVENT_GENESIS,
  verifySigningEventChain,
  type SigningEvent,
} from "./signing-events.ts";

const digest = z
  .string()
  .length(64)
  .regex(/^[0-9a-f]{64}$/);
const checkpointSchema = z.strictObject({
  companyId: storedReviewSchema.shape.companyId,
  envelopeId: storedReviewSchema.shape.envelopeId,
  head: digest,
  count: z.int().min(0).max(2_147_483_647),
});

/** Verify the complete T10 prefix against an independently read checkpoint. */
export function readVerifiedSigningJournal(
  checkpointInput: unknown,
  rowsInput: unknown,
) {
  try {
    const checkpoint = checkpointSchema.parse(
      snapshot(checkpointInput, 0, { remainingVisits: 5 }),
    );
    if (
      types.isProxy(rowsInput) ||
      !Array.isArray(rowsInput) ||
      Object.getPrototypeOf(rowsInput) !== Array.prototype ||
      rowsInput.length !== checkpoint.count ||
      Reflect.ownKeys(rowsInput).length !== checkpoint.count + 1
    ) {
      return undefined;
    }

    const events: unknown[] = [];
    const digests: string[] = [];
    for (let index = 0; index < checkpoint.count; index += 1) {
      const row = readData(rowsInput, String(index));
      if (!isRecord(row) || Reflect.ownKeys(row).length !== 2) {
        return undefined;
      }
      events.push(
        snapshot(readData(row, "event"), 0, {
          remainingVisits: 13,
          maxStringLength: 64,
        }),
      );
      digests.push(digest.parse(readData(row, "digest")));
    }

    if (checkpoint.count === 0) {
      return checkpoint.head === SIGNING_EVENT_GENESIS
        ? { checkpoint, events: [] }
        : undefined;
    }
    if (!verifySigningEventChain(events, checkpoint)) {
      return undefined;
    }
    const verifiedEvents = events as SigningEvent[];
    // T06 equates each computed digest with the next predecessor or the head.
    if (
      digests.some(
        (stored, index) =>
          stored !==
          (verifiedEvents[index + 1]?.previousDigest ?? checkpoint.head),
      )
    ) {
      return undefined;
    }
    return { checkpoint, events: verifiedEvents };
  } catch {
    return undefined;
  }
}
