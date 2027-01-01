// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { closed, flowId, time, uuid } from "../guest-browser/contracts.ts";
import { draftIssuanceToken } from "../guest-proofs/draft-proofs.ts";
import { transaction } from "../guest-redemption/contracts.ts";
import {
  guestServiceRoles,
  guestServiceSettings,
  hexDigest,
} from "./notice-contracts.ts";

export const issuanceConfiguration = closed({
  ...guestServiceSettings,
  ...guestServiceRoles,
});

const scope = {
  ...guestServiceSettings,
  flowId,
  sessionId: uuid,
  responseExpiresAt: time,
};
const issuanceSelector = closed({
  ...scope,
  requestId: flowId,
  operationId: flowId,
});
const active = closed({
  draftVersion: flowId.nullable(),
  token: draftIssuanceToken,
});
const transition = closed({
  companyId: uuid,
  flowId,
  sessionId: uuid,
  operationId: flowId,
  requestId: flowId,
  consentReceiptId: flowId,
  predecessorOperationId: flowId.nullable(),
  servicePrincipalId: uuid,
  executionRole: guestServiceRoles.executionRole,
  transaction,
  recordedAt: time,
  deadline: time,
  workloadExpiresAt: time,
  responseExpiresAt: time,
});

export const issuanceSnapshot = closed({
  // Normalize the current T255 lock projection and independently verified inputs
  // into the T248 context. Observe the active slot and its transition together.
  context: z.unknown(),
  // Independently read committed T241 preparations and guest releases.
  previewAccess: z.unknown().optional(),
  scopeDigest: hexDigest,
  deadline: time,
  active: active.nullable(),
  transition: transition.nullable(),
});

export const issuanceApplied = closed({ operationId: flowId, active });
export const issuanceCommit = closed({
  selector: issuanceSelector,
  transaction,
  source: z.literal("original"),
  commandTag: z.literal("COMMIT"),
  readyStatus: z.literal("I"),
});

export type IssuanceConfiguration = z.output<typeof issuanceConfiguration>;
export type IssuanceSelector = Readonly<z.output<typeof issuanceSelector>>;
export type DraftReadSelector = Omit<
  IssuanceSelector,
  "operationId" | "requestId"
>;
export type DraftGuard = Readonly<{
  signal: AbortSignal;
  requireLive: () => number;
}>;
export type DraftToken = Readonly<z.output<typeof draftIssuanceToken>>;
export type DraftRetirementReason = "cancel" | "edit" | "replace" | "revoke";
export type DraftIssuanceVerdict = Readonly<{
  verified: true;
  operationId: string;
  requestId: string;
  scopeDigest: string;
  verifiedAt: number;
  transaction: DraftToken["transaction"];
  executionRole: string;
  workloadExpiresAt: number;
  responseExpiresAt: number;
  consentOperationId: string;
  consentTransaction: DraftToken["transaction"];
  predecessorOperationId: string | null;
  token: DraftToken;
}> &
  Readonly<
    | {
        action: "field-plan";
        command: "consent";
        draftVersion: null;
        draftExpiresAt: null;
      }
    | {
        action: "submit-draft";
        command: "field-plan";
        draftVersion: null;
        draftExpiresAt: null;
      }
    | {
        action: "confirm-draft";
        command: "submit-draft";
        draftVersion: string;
        draftExpiresAt: number;
      }
  >;

/** Private T113/T255 boundary. No recovery read can stand in for a COMMIT. */
export type DraftIssuanceAdapter = Readonly<{
  readCurrent: (
    selector: DraftReadSelector,
    guard: DraftGuard,
  ) => Promise<unknown>;
  runIssuance: (
    selector: IssuanceSelector,
    use: (
      connection: unknown,
      apply: (
        verdict: DraftIssuanceVerdict,
        beforeSubmit: () => void,
      ) => Promise<unknown>,
    ) => Promise<void>,
    guard: DraftGuard & Readonly<{ beforeCommit: () => void }>,
  ) => Promise<unknown>;
  retire: (
    selector: DraftReadSelector,
    request: Readonly<{
      predecessorOperationId: string;
      operationId: string;
      requestId: string;
      reason: DraftRetirementReason;
      deadline: number;
    }>,
  ) => Promise<unknown>;
}>;
