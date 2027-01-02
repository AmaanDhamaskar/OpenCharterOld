// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { same } from "./invitation-checks.ts";
import {
  foundObservation,
  observation,
  recordedObservation,
  type InitialDeliveryAdapters,
  type LiveEligibility,
  type Marker,
  type Observation,
  type RecordedObservation,
  type TransportEvidence,
} from "./initial-delivery-contracts.ts";
import { denyDelivery, separate } from "./initial-delivery-marker.ts";

export async function settleInitialDelivery(
  adapters: InitialDeliveryAdapters,
  marker: Marker,
  markerTransaction: LiveEligibility["transaction"],
  reviewCommitment: string,
  status: Observation["status"],
  evidence: TransportEvidence | undefined,
  previous?: RecordedObservation,
) {
  const { binding } = marker;
  try {
    const { observerId, evidenceId } = await adapters.attest(
      marker,
      status,
      evidence,
    );
    const request = observation.parse({
      binding,
      command: binding.kind === "invitation" ? "T148" : "T175",
      commandId: randomUUID(),
      observerId,
      status,
      evidenceId,
      receiptId: status === "accepted" ? randomUUID() : null,
      reviewCommitment,
    });
    Object.freeze(request.binding.scope);
    Object.freeze(request.binding);
    Object.freeze(request);
    let staged: RecordedObservation | undefined;
    let closed = false;
    try {
      await adapters.record(request, (tentative) => {
        if (closed || staged) denyDelivery();
        const result = recordedObservation.parse(tentative);
        const { journal } = result;
        if (
          !same(request, result.observation) ||
          result.transaction.transactionId ===
            markerTransaction.transactionId ||
          journal.companyId !== binding.scope.companyId ||
          journal.envelopeId !== binding.scope.envelopeId ||
          journal.assignmentId !== binding.scope.assignmentId ||
          journal.dispatchId !== binding.dispatchId ||
          journal.kind !== binding.kind ||
          journal.type !== "delivery_" + status ||
          journal.evidenceId !== evidenceId ||
          journal.reviewCommitment !== reviewCommitment ||
          journal.recordedAt < marker.markedAt ||
          (previous &&
            (journal.sequence <= previous.journal.sequence ||
              journal.recordedAt < previous.journal.recordedAt ||
              evidenceId === previous.observation.evidenceId ||
              !separate(previous.transaction, result.transaction)))
        ) {
          denyDelivery();
        }
        staged = result;
      });
    } catch {
      // A staged record is tentative even if a COMMIT reply appears successful.
    } finally {
      closed = true;
    }
    if (!staged) return;
    const expected = staged;

    async function find(forProvider: boolean) {
      const found = foundObservation.parse(
        await adapters.findObservation(request, forProvider),
      );
      if (
        !same(found.observation, expected.observation) ||
        !same(found.journal, expected.journal) ||
        !same(found.transaction, expected.transaction) ||
        !separate(expected.transaction, found.lookupTransaction)
      ) {
        denyDelivery();
      }
      return found;
    }

    const historical = await find(false);
    return {
      record: expected,
      async providerConfirmed() {
        try {
          const current = await find(true);
          return (
            !!request.receiptId &&
            separate(historical.lookupTransaction, current.lookupTransaction)
          );
        } catch {
          return false;
        }
      },
    };
  } catch {
    return undefined;
  }
}
