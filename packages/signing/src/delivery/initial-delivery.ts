// SPDX-License-Identifier: AGPL-3.0-or-later

import { same } from "./invitation-checks.ts";
import {
  mailBinding,
  openedAuthority,
  type InitialDeliveryAdapters,
  type MailHandoff,
} from "./initial-delivery-contracts.ts";
import type { DeliveryCustody } from "./initial-delivery-custody.ts";
import {
  bindOriginal,
  confirmMarker,
  denyDelivery,
} from "./initial-delivery-marker.ts";
import { settleInitialDelivery } from "./initial-delivery-settlement.ts";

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
  try {
    const initial = AbortSignal.any([cancellation, custody.invalidation]);
    if (initial.aborted) return "unavailable";
    custody.check();
    const binding = bindOriginal(
      custody.original,
      await adapters.authenticate(channel, custody.original, initial),
    );
    const access = AbortSignal.any([
      cancellation,
      adapters.invalidation(binding),
    ]);
    const signal = AbortSignal.any([access, custody.invalidation]);
    const { marker, markerTransaction, current, renew, live } =
      await confirmMarker(custody, binding, adapters, signal);

    const confirmation = Object.freeze({});
    let confirmedUnknown = false;
    let transferAttempted = false;
    const material = Object.freeze({
      binding,
      expiresAt: current.custodyExpiresAt,
    });
    const handoff: MailHandoff = {
      binding,
      slot: custody.slot,
      deploymentVersionId: current.eligibility.deploymentVersionId,
      invalidation: signal,
      authenticate: (peer, requestSignal) =>
        adapters.authenticateHandoff(peer, binding, requestSignal),
      readCommittedDispatch: async () => marker,
      readCurrentIssuance: async () => structuredClone(current.issuance),
      async readCurrentAuthority(requestSignal) {
        const qualified = await renew(requestSignal);
        const recipient = openedAuthority.parse(
          await adapters.openMailbox(structuredClone(qualified), requestSignal),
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
        return {
          binding,
          version: recipient.version,
          reviewedRecipient: recipient.reviewedRecipient,
          checkedAt: qualified.checkedAt,
          endsAt: qualified.endsAt,
          uncertaintyMs: qualified.uncertaintyMs,
        };
      },
      readCurrentCustody() {
        live(marker.sendBy, marker.markedAt);
        return { observation: material, slot: custody.slot };
      },
      takeMaterial(slot) {
        if (slot !== custody.slot || transferAttempted) return;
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
    const result = await adapters
      .handoff(channel, Object.freeze(handoff), signal)
      .catch(() => undefined);
    transferred?.fill(0);
    custody.discard();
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
    transferred?.fill(0);
    custody.discard();
  }
}
