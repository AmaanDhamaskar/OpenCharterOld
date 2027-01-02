// SPDX-License-Identifier: AGPL-3.0-or-later

import { scheduledIdentity } from "../guest-redemption/contracts.ts";
import { deliveryCancellation } from "./initial-delivery-cancellation.ts";
import {
  mailBinding,
  mailChannel,
  openedAuthority,
  originalCode,
  type CodeOrigin,
  type InitialDeliveryAdapters,
  type MailHandoff,
  type TransportResult,
} from "./initial-delivery-contracts.ts";
import type { DeliveryCustody } from "./initial-delivery-custody.ts";
import {
  bindOriginal,
  confirmMarker,
  denyDelivery,
} from "./initial-delivery-marker.ts";
import { settleInitialDelivery } from "./initial-delivery-settlement.ts";
import { same } from "./invitation-checks.ts";

const used = new WeakSet<object>();

/** Only the original credential worker may call this with its retained slot. */
export async function deliverInitialSigningMail(
  custody: DeliveryCustody,
  channel: unknown,
  adapters: InitialDeliveryAdapters,
  cancellation: AbortSignal,
): Promise<"accepted" | "unknown" | "unavailable"> {
  if (used.has(custody.slot)) return "unavailable";
  used.add(custody.slot);
  let invoked = false;
  let transferred: Buffer | undefined;
  function discard() {
    transferred?.fill(0);
    custody.discard();
  }

  const initial = deliveryCancellation(
    AbortSignal.any([cancellation, custody.invalidation]),
    discard,
  );
  let admitted: ReturnType<typeof deliveryCancellation> | undefined;
  try {
    custody.check();
    const { original } = custody;
    const authenticated = mailChannel.parse(
      await initial.observe(() =>
        adapters.authenticate(channel, original, initial.onCancel),
      ),
    );
    let codeOrigin: CodeOrigin | undefined;
    if (original.kind === "code") {
      codeOrigin = originalCode.parse(
        await initial.observe(() =>
          adapters.readCodeOrigin(original.target, initial.onCancel),
        ),
      );
      if (!same(codeOrigin.target, scheduledIdentity.parse(original.target))) {
        denyDelivery();
      }
    }
    const binding = bindOriginal(original, authenticated, codeOrigin);
    const access = AbortSignal.any([
      cancellation,
      adapters.invalidation(binding),
    ]);
    const signal = AbortSignal.any([access, custody.invalidation]);
    const active = deliveryCancellation(signal, discard);
    admitted = active;
    const { marker, markerTransaction, current, renew, live } =
      await active.observe(() =>
        confirmMarker(
          custody,
          binding,
          adapters,
          signal,
          active.onCancel,
          codeOrigin,
        ),
      );

    const confirmation = Object.freeze({});
    let confirmedUnknown = false;
    let transferAttempted = false;
    let authenticatedHandoff: AbortSignal | undefined;
    let authorityReads = 0;
    const material = Object.freeze({
      binding,
      expiresAt: current.custodyExpiresAt,
    });
    const handoff: MailHandoff = {
      binding,
      slot: custody.slot,
      deploymentVersionId: current.eligibility.deploymentVersionId,
      async authenticate(peer, requestSignal) {
        if (authenticatedHandoff) denyDelivery();
        const request = deliveryCancellation(
          AbortSignal.any([signal, requestSignal]),
        );
        try {
          const observed = mailBinding.parse(
            await request.observe(() =>
              adapters.authenticateHandoff(peer, binding, request.onCancel),
            ),
          );
          if (!same(observed, binding)) denyDelivery();
          authenticatedHandoff = requestSignal;
          return observed;
        } finally {
          request.close();
        }
      },
      readCommittedDispatch: async () => marker,
      readCurrentIssuance: async () => structuredClone(current.issuance),
      async readCurrentAuthority(requestSignal) {
        if (requestSignal !== authenticatedHandoff) denyDelivery();
        const request = deliveryCancellation(
          AbortSignal.any([signal, requestSignal]),
        );
        try {
          const qualified = await request.observe(() =>
            renew(requestSignal, request.onCancel),
          );
          const recipient = openedAuthority.parse(
            await request.observe(() =>
              adapters.openMailbox(
                structuredClone(qualified),
                request.onCancel,
              ),
            ),
          );
          if (
            requestSignal.aborted ||
            recipient.recipientVersionId !== binding.recipientVersionId ||
            recipient.mailboxBinding !== qualified.eligibility.mailbox ||
            recipient.rosterBinding !== qualified.eligibility.roster
          ) {
            denyDelivery();
          }
          live(marker.sendBy, qualified.checkedAt);
          authorityReads++;
          return {
            binding,
            version: recipient.version,
            reviewedRecipient: recipient.reviewedRecipient,
            checkedAt: qualified.checkedAt,
            endsAt: qualified.endsAt,
            uncertaintyMs: qualified.uncertaintyMs,
          };
        } finally {
          request.close();
        }
      },
      readCurrentCustody() {
        live(marker.sendBy, marker.markedAt);
        return { observation: material, slot: custody.slot };
      },
      takeMaterial(slot) {
        if (
          slot !== custody.slot ||
          transferAttempted ||
          !authenticatedHandoff ||
          authenticatedHandoff.aborted ||
          authorityReads < 2
        ) {
          return undefined;
        }
        live(marker.sendBy, marker.markedAt);
        transferAttempted = true;
        transferred = custody.take();
        if (transferred) return { observation: material, bytes: transferred };
      },
      discardMaterial(slot) {
        if (slot === custody.slot) custody.discard();
      },
      async verifyUnknownCommit(value) {
        if (value === confirmation && confirmedUnknown) {
          return {
            binding,
            status: "unknown",
            command: binding.kind === "invitation" ? "T148" : "T175",
          };
        }
      },
    };

    live(marker.sendBy, marker.markedAt);
    invoked = true;
    let result: TransportResult | undefined;
    try {
      result = await active.observeHandoff(() =>
        adapters.handoff(channel, Object.freeze(handoff), active.onCancel),
      );
    } catch {
      // An exception at either boundary leaves no qualified relay result.
      result = undefined;
    }
    discard();
    const qualified =
      result?.status !== "denied" && mailBinding.safeParse(result?.binding);
    const exact =
      qualified && qualified.success && same(qualified.data, binding);
    const status =
      result?.status === "denied"
        ? "failed"
        : exact && result?.status === "accepted" && transferred
          ? "accepted"
          : "unknown";
    const review = current.eligibility.reviewCommitment;
    const settled = await settleInitialDelivery(
      adapters,
      marker,
      markerTransaction,
      review,
      status,
      result,
    );
    if (!settled) return "unknown";
    if (status === "failed") return "unavailable";
    if (status === "accepted") {
      return !access.aborted &&
        (await settled.providerConfirmed()) &&
        !access.aborted
        ? "accepted"
        : "unknown";
    }

    if (exact && result?.status === "unknown" && transferred) {
      confirmedUnknown = true;
      const late = await result.takeLateAcceptance(
        Promise.resolve(confirmation),
      );
      const reported = mailBinding.safeParse(late?.binding);
      if (
        late?.status === "accepted" &&
        reported.success &&
        same(reported.data, binding)
      ) {
        await settleInitialDelivery(
          adapters,
          marker,
          markerTransaction,
          review,
          "accepted",
          late,
          settled.record,
        );
      }
    }
    return "unknown";
  } catch {
    return invoked ? "unknown" : "unavailable";
  } finally {
    initial.close();
    admitted?.close();
    discard();
  }
}
