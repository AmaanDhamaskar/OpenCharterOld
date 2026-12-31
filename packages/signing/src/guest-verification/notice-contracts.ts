// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  canonicalOrigin,
  closed,
  encodedSecret,
  flowId,
  time,
  uuid,
} from "../guest-browser/contracts.ts";
import { generation } from "../guest-proofs/contracts.ts";
import { active, durable } from "../guest-proofs/verified-contracts.ts";
import { transaction } from "../guest-redemption/contracts.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import { reviewInstantSchema } from "../review-commitment-projections.ts";

export const positive = z.int().min(1).max(2_147_483_647);
export const hexDigest = z
  .string()
  .length(64)
  .regex(/^[0-9a-f]{64}$/);
const command = z.literal("open-notice");
const purpose = z.enum(["sign", "view"]);
const loginRole = z
  .string()
  .min(1)
  .max(63)
  .regex(/^[a-z_][a-z0-9_]*$/);
export const guestServiceSettings = {
  companyId: uuid,
  origin: canonicalOrigin,
  proofKeyGeneration: generation,
  credentialKeyVersion: z.int().positive(),
  servicePrincipalId: uuid,
  workloadExpiresAt: time,
};

export const guestServiceRoles = { loginRole, executionRole: loginRole };

export const noticeConfiguration = closed({
  ...guestServiceSettings,
  ...guestServiceRoles,
  purpose,
});

const selector = closed({
  ...guestServiceSettings,
  purpose,
  flowId,
  sessionId: uuid,
  operationId: flowId,
  responseExpiresAt: time,
});

const review = {
  envelopeId: uuid,
  reviewRevisionId: uuid,
  reviewRevisionNumber: positive,
  assignmentId: uuid,
  purpose,
  mode: z.enum(["standard", "sealed"]),
  commitment: hexDigest,
  expiresAt: reviewInstantSchema,
  policies: closed({
    disclosure: z.literal(1),
    accessLogging: z.literal(1),
    consent: z.literal(1).nullable(),
    retention: positive.nullable(),
    retentionDays: positive.nullable(),
  }),
};

const journal = { count: positive, head: hexDigest };
export const scopedJournal = closed({
  companyId: uuid,
  envelopeId: uuid,
  ...journal,
});

const reviewedDocument = closed({
  documentId: uuid,
  documentVersionId: uuid,
  access: z.enum(["preview-only", "preview-and-download"]),
});
export const reviewedDocuments = z
  .array(reviewedDocument)
  .min(1)
  .max(pdfProcessingLimits.documents);
const scope = {
  companyId: uuid,
  ...review,
  attemptId: z.null(),
  documents: reviewedDocuments,
};

const proofCheck = closed({
  stage: z.literal("verified"),
  command,
  operationId: flowId,
  companyId: uuid,
  flowId,
  sessionId: uuid,
  backendPid: positive,
  xid: z.string().max(20),
  loginRole,
  executionRole: loginRole,
  principal: uuid,
  workloadExpiresAt: time,
  responseExpiresAt: time,
  checkedAt: reviewInstantSchema,
  projection: hexDigest,
});

const lockedState = { checkedAt: time, state: active, durable };
export const lockedGuestSession = closed(lockedState);
export const reviewedNoticeScope = closed(scope);
export const preparedNotice = closed({
  ...lockedState,
  proofCheck,
  noticeScope: closed({ ...scope, journal: closed(journal) }),
});
export const finishedNotice = closed({ status: z.literal("recorded") });

export const noticeCommit = closed({
  selector,
  transaction,
  source: z.literal("original"),
  commandTag: z.literal("COMMIT"),
  readyStatus: z.literal("I"),
});

const verifiers = closed({
  binding: encodedSecret,
  documents: z
    .array(
      closed({ preview: encodedSecret, download: encodedSecret.nullable() }),
    )
    .min(1)
    .max(pdfProcessingLimits.documents),
  consent: encodedSecret.nullable(),
});

export const noticeProofReceipt = closed({ operationId: flowId, verifiers });

export const noticeReviewInputs = closed({
  review: z.unknown(),
  storedReview: z.unknown(),
  history: z.unknown(),
  checkpoint: z.unknown(),
  events: z.unknown(),
});

export const committedNoticeAudit = closed({
  ...review,
  companyId: uuid,
  operationId: flowId,
  flowId,
  sessionId: uuid,
  servicePrincipalId: uuid,
  transaction,
  executionRole: loginRole,
  journal: closed(journal),
  workloadExpiresAt: time,
  authorityExpiresAt: time,
  sessionExpiresAt: time,
  responseExpiresAt: time,
  checkedAt: reviewInstantSchema,
  recordedAt: reviewInstantSchema,
  verifiers,
});

export const committedNotice = closed({
  audit: committedNoticeAudit,
  locked: lockedGuestSession,
  checkedAt: reviewInstantSchema,
  review: noticeReviewInputs,
});

export type NoticeConfiguration = z.output<typeof noticeConfiguration>;
export type NoticeSelector = Readonly<z.output<typeof selector>>;
export type PreparedNotice = z.output<typeof preparedNotice>;
type NoticeScope = z.output<typeof preparedNotice>["noticeScope"];
type Review = Readonly<Omit<NoticeScope, "journal">>;
type Verdict = Readonly<
  z.output<typeof proofCheck> & {
    verified: true;
    review: Review;
    progress: Readonly<{
      scope: Review;
      journal: NoticeScope["journal"];
      stage: "individual-signing" | "viewer-only";
      eligible: true;
    }>;
    verifiers: Readonly<{
      binding: string;
      documents: readonly Readonly<{
        preview: string;
        download: string | null;
      }>[];
      consent: string | null;
    }>;
  }
>;
type Physical = Readonly<z.output<typeof transaction>>;
type Live = Readonly<{ signal: AbortSignal; requireLive: () => number }>;
type NoticeCommands = Readonly<{
  prepare: () => Promise<unknown>;
  readReview: (
    scope: Readonly<
      Pick<Review, "companyId" | "envelopeId" | "reviewRevisionId">
    >,
  ) => Promise<unknown>;
  finish: (verdict: Verdict, beforeSubmit: () => void) => Promise<unknown>;
}>;

/** Drive the exact T224 prepare and finish pair on one qualified connection. */
export type NoticeAdapter = Readonly<{
  runLocked: (
    selector: NoticeSelector,
    use: (connection: unknown, commands: NoticeCommands) => Promise<void>,
    guard: Live & Readonly<{ beforeCommit: () => void }>,
  ) => Promise<unknown>;
  /** Independently read the unique committed audit and a fresh T206 projection. */
  readCommitted: (
    selector: NoticeSelector,
    physical: Physical,
    guard: Live,
  ) => Promise<unknown>;
}>;
