// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ScheduledTarget } from "../guest-redemption/contracts.ts";
import type {
  DispatchBinding,
  Eligibility,
  PhysicalTransaction,
} from "./invitation-contracts.ts";

export type OriginalDelivery =
  | Readonly<{
      kind: "invitation";
      binding: DispatchBinding;
      issuanceTransaction: Readonly<PhysicalTransaction>;
      eligibility: Eligibility;
      issuedAtUs: number;
    }>
  | Readonly<{
      kind: "code";
      target: ScheduledTarget;
      issuedAt: number;
      challengeExpiresAt: number;
    }>;

/** Available only inside the original credential worker. */
export type DeliveryCustody = Readonly<{
  original: OriginalDelivery;
  slot: object;
  invalidation: AbortSignal;
  check: () => void;
  take: () => Buffer | undefined;
  discard: () => void;
}>;

export type InitialDeliveryStatus = "accepted" | "unknown" | "unavailable";

export type DeliverInitialMail = (
  channel: unknown,
  cancellation: AbortSignal,
) => Promise<InitialDeliveryStatus>;

export type RetainedCodeDelivery = Readonly<{
  original: Extract<OriginalDelivery, { kind: "code" }>;
  deliver: DeliverInitialMail;
}>;
