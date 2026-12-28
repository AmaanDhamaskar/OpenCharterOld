// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  certificateChangeReceipt,
  certificateCheckpoint,
  ownerDecisionDigest,
  snapshotChangeEvidence,
  type CertificateCheckpoint,
} from "./certificate-change-evidence.ts";
import {
  checkpointHash,
  coherentCheckpoint,
  matchesReceipt,
} from "./certificate-change-history.ts";
import { createOwnerDecision } from "./owner-decision.ts";

const historyLink = z.strictObject({
  decision: z.unknown(),
  receipt: certificateChangeReceipt,
});
const historyBatch = z.array(historyLink).min(1).max(8);

declare const receiptAncestry: unique symbol;
type ReceiptAncestry = { readonly [receiptAncestry]: true };
const checked = new WeakMap<
  ReceiptAncestry,
  Readonly<{ origin: string; head: string }>
>();

/** Check up to eight consecutive records from a receipt successor or a prior batch. */
export function advanceReceiptAncestry(start: unknown, input: unknown) {
  try {
    const links = historyBatch.parse(snapshotChangeEvidence(input));
    const previous = checked.get(start as ReceiptAncestry);
    let origin: string;
    let head: string;
    if (previous) {
      ({ origin, head } = previous);
    } else {
      const checkpoint = certificateCheckpoint.parse(
        snapshotChangeEvidence(start),
      );
      if (!coherentCheckpoint(checkpoint)) {
        return null;
      }
      origin = checkpointHash(checkpoint);
      head = origin;
    }

    for (const { decision: fields, receipt } of links) {
      const { decision, canonicalText } = createOwnerDecision(fields);
      if (
        checkpointHash(receipt.predecessor) !== head ||
        !matchesReceipt(decision, ownerDecisionDigest(canonicalText), receipt)
      ) {
        return null;
      }
      head = checkpointHash(receipt.successor);
    }

    const continuation = Object.freeze({}) as ReceiptAncestry;
    checked.set(continuation, { origin, head });
    return continuation;
  } catch {
    return null;
  }
}

/** A checked path counts only when both endpoints match fresh replay evidence. */
export function matchesReceiptAncestry(
  ancestry: unknown,
  successor: CertificateCheckpoint,
  tip: CertificateCheckpoint,
) {
  const origin = checkpointHash(successor);
  const head = checkpointHash(tip);
  if (ancestry === undefined) {
    return origin === head;
  }
  const path = checked.get(ancestry as ReceiptAncestry);
  return path !== undefined && path.origin === origin && path.head === head;
}
