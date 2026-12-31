// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { closed, flowId, time, uuid } from "../guest-browser/contracts.ts";
import { documentPreviewBytes } from "../guest-browser/document-preview-frame.ts";
import { transaction } from "../guest-redemption/contracts.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import {
  frameOverhead,
  reviewInstantSchema,
} from "../review-commitment-projections.ts";
import {
  committedNoticeAudit,
  guestServiceRoles,
  guestServiceSettings,
  hexDigest,
  lockedGuestSession,
  noticeConfiguration,
  noticeProofReceipt,
  noticeReviewInputs,
  positive,
  reviewedNoticeScope,
  scopedJournal,
} from "./notice-contracts.ts";

const command = z.enum(["preview", "download"]);
const purpose = z.enum(["sign", "view"]);
const mode = z.enum(["standard", "sealed"]);
const ordinal = z.int().min(1).max(pdfProcessingLimits.documents);
const selection = { command, ordinal };
const access = z.enum(["preview-only", "preview-and-download"]);
const rendition = {
  artifactPurpose: z.literal("normalized-pdf"),
  resourceId: uuid,
  ciphertextVersionId: uuid,
  frameSha256: hexDigest,
  keyVersion: z.int().positive().nullable(),
};
const resolvedSelection = closed({
  ...selection,
  document: closed({
    documentId: uuid,
    documentVersionId: uuid,
    slot: ordinal,
    access,
  }),
  rendition: closed(rendition),
});

export const documentConfiguration = noticeConfiguration;
export const documentSelector = closed({
  ...guestServiceSettings,
  purpose,
  flowId,
  sessionId: uuid,
  operationId: flowId,
  requestExpiresAt: time,
  selection: closed(selection),
});

const requestArguments = closed({
  origin: guestServiceSettings.origin,
  proofKeyGeneration: guestServiceSettings.proofKeyGeneration,
  credentialKeyVersion: guestServiceSettings.credentialKeyVersion,
  workloadExpiresAt: time,
  requestExpiresAt: time,
});

const documentScopeShape = {
  locked: lockedGuestSession,
  access: closed({
    scope: closed({
      companyId: uuid,
      envelopeId: uuid,
      reviewRevisionId: uuid,
      assignmentId: uuid,
      purpose,
      attemptId: z.null(),
    }),
    expiresAt: reviewInstantSchema,
    checkedAt: reviewInstantSchema,
  }),
  receipt: noticeProofReceipt,
  review: reviewedNoticeScope,
  journal: scopedJournal,
  selection: resolvedSelection,
};

const reviewContext = {
  link: z.union([
    closed({ kind: z.literal("none") }),
    closed({ kind: z.literal("governance-consent"), approvalRevisionId: uuid }),
  ]),
  recipient: closed({
    assignmentId: uuid,
    principalId: uuid,
    contactVersionId: uuid,
    role: z.enum(["signer", "viewer"]),
    verificationOperationId: flowId,
  }),
  stageResult: z.enum(["individual-signing", "viewer-only"]),
};

export const documentAuthority = closed({
  ...documentScopeShape,
  ...reviewContext,
});
const xid = z
  .string()
  .min(1)
  .max(20)
  .regex(/^[1-9][0-9]*$/);
const proofCheck = closed({
  stage: z.literal("verify-document"),
  operationId: flowId,
  companyId: uuid,
  flowId,
  sessionId: uuid,
  principal: uuid,
  purpose,
  backendPid: positive,
  xid,
  ...guestServiceRoles,
  workloadExpiresAt: time,
  requestExpiresAt: time,
  checkedAt: reviewInstantSchema,
  projection: hexDigest,
});

export const lockingDocument = closed({
  ...documentScopeShape,
  ...reviewContext,
  proofCheck,
});
export const documentAuthorization = closed({
  authority: documentAuthority,
  // Authenticated PostgreSQL digest of the T233 projection without observation times.
  scopeDigest: hexDigest,
  review: noticeReviewInputs,
  disclosure: committedNoticeAudit,
});

export const artifact = closed({
  ...rendition,
  artifactPurpose: z.enum(["input-pdf", "document", "normalized-pdf"]),
  documentSlot: ordinal,
  documentId: uuid,
  documentVersionId: uuid,
  pageCount: z.int().min(1).max(pdfProcessingLimits.pagesPerDocument),
  frameBytes: z
    .int()
    .min(frameOverhead + 1)
    .max(pdfProcessingLimits.standardBytesPerArtifact + frameOverhead),
  sealedUploadId: uuid.nullable(),
});
const artifacts = z
  .array(artifact)
  .min(2)
  .max(2 * pdfProcessingLimits.documents);
export const preparedDocument = closed({
  status: z.literal("prepared"),
  operationId: flowId,
  preparationId: flowId,
  selection: resolvedSelection,
  journal: scopedJournal,
  deadline: time,
  artifacts,
});

export const documentOutput = closed({
  kind: z.enum(["rendered-preview", "normalized-pdf", "sealed-ciphertext"]),
  sha256: hexDigest,
  bytes: z.int().min(1).max(documentPreviewBytes),
});
export const releasedDocument = closed({
  status: z.literal("released"),
  operationId: flowId,
  preparationId: flowId,
  releaseId: flowId,
  selection: resolvedSelection,
  output: documentOutput,
  deadline: time,
  journal: scopedJournal,
});

const confirmation = {
  selector: documentSelector,
  transaction,
  source: z.literal("original"),
  commandTag: z.literal("COMMIT"),
  readyStatus: z.literal("I"),
};
export const preparationCommit = closed({
  ...confirmation,
  result: preparedDocument,
  checkedAt: reviewInstantSchema,
});
export const releaseCommit = closed({
  ...confirmation,
  result: releasedDocument,
});

export const preparationAudit = closed({
  selector: documentSelector,
  transaction,
  executionRole: guestServiceRoles.executionRole,
  request: requestArguments,
  // Hydrated from the committed row, including saved release_request.
  scopeDigest: hexDigest,
  ...reviewContext,
  commitment: hexDigest,
  reviewRevisionId: uuid,
  reviewRevisionNumber: positive,
  envelopeId: uuid,
  mode,
  disclosureOperationId: flowId,
  reviewExpiresAt: reviewInstantSchema,
  preparedAt: reviewInstantSchema,
  checkedAt: reviewInstantSchema,
  result: preparedDocument,
});

export const releaseAudit = closed({
  companyId: uuid,
  envelopeId: uuid,
  transactionId: xid,
  preparationId: flowId,
  operationId: flowId,
  releaseId: flowId,
  output: documentOutput,
  journal: scopedJournal,
  acceptedAt: reviewInstantSchema,
  checkedAt: reviewInstantSchema,
});

export type DocumentConfiguration = z.output<typeof documentConfiguration>;
export type DocumentSelector = Readonly<z.output<typeof documentSelector>>;
export type DocumentAuthority = z.output<typeof documentAuthority>;
export type DocumentAuthorization = z.output<typeof documentAuthorization>;
export type DocumentScope = Omit<
  DocumentAuthority,
  "link" | "recipient" | "stageResult"
>;
export type DocumentArtifact = z.output<typeof artifact>;
export type DocumentOutput = z.output<typeof documentOutput>;
export type PreparedDocument = z.output<typeof preparedDocument>;
export type ReleasedDocument = z.output<typeof releasedDocument>;
type Physical = Readonly<z.output<typeof transaction>>;
export type DocumentGuard = Readonly<{
  signal: AbortSignal;
  requireLive: () => number;
}>;
type TransactionGuard = DocumentGuard & Readonly<{ beforeCommit: () => void }>;
export type PreparationVerdict = Readonly<
  z.output<typeof proofCheck> &
    Pick<
      DocumentAuthority,
      "review" | "journal" | "selection" | "recipient" | "link" | "stageResult"
    > & {
      verified: true;
      eligible: true;
      disclosureOperationId: string;
    }
>;

export function originalRequest(selector: DocumentSelector) {
  const {
    origin,
    proofKeyGeneration,
    credentialKeyVersion,
    workloadExpiresAt,
    requestExpiresAt,
  } = selector;
  return {
    origin,
    proofKeyGeneration,
    credentialKeyVersion,
    workloadExpiresAt,
    requestExpiresAt,
  };
}

export type DocumentReleaseVerdict = Readonly<
  Pick<DocumentAuthority, "recipient" | "link" | "stageResult"> & {
    verified: true;
    eligible: true;
    preparationId: string;
    operationId: string;
    request: ReturnType<typeof originalRequest>;
    loginRole: string;
    executionRole: string;
    principal: string;
    scope: Omit<DocumentScope, "locked" | "access"> & {
      locked: Omit<DocumentScope["locked"], "checkedAt">;
      access: Omit<DocumentScope["access"], "checkedAt">;
    };
    artifacts: DocumentArtifact[];
    output: DocumentOutput;
  }
>;

type PreparationCommands = Readonly<{
  prepare: () => Promise<unknown>;
  finish: (
    verdict: PreparationVerdict,
    beforeSubmit: () => void,
  ) => Promise<unknown>;
}>;
type ReleaseCommands = Readonly<{
  accept: (
    verdict: DocumentReleaseVerdict,
    beforeSubmit: () => void,
  ) => Promise<unknown>;
}>;

export type DocumentDatabase = Readonly<{
  // Read independent committed T224/T04/T79/T231 inputs and current T233
  // authority. The reader closes its transactions before returning.
  readAuthorization: (
    selector: DocumentSelector,
    guard: DocumentGuard,
  ) => Promise<unknown>;
  // Use T113 Read Committed on one qualified connection per exchange. Call
  // the guards immediately before sends and return only original COMMIT/idle.
  runPreparation: (
    selector: DocumentSelector,
    use: (connection: unknown, commands: PreparationCommands) => Promise<void>,
    guard: TransactionGuard,
  ) => Promise<unknown>;
  readPreparation: (
    selector: DocumentSelector,
    physical: Physical,
    preparationId: string,
    guard: DocumentGuard,
  ) => Promise<unknown>;
  runRelease: (
    selector: DocumentSelector,
    use: (connection: unknown, commands: ReleaseCommands) => Promise<void>,
    guard: TransactionGuard,
  ) => Promise<unknown>;
  readRelease: (
    selector: DocumentSelector,
    physical: Physical,
    releaseId: string,
    guard: DocumentGuard,
  ) => Promise<unknown>;
  // Synchronously consult qualified revocation and custody state. Loss of
  // that feed must deny. The original signal independently carries aborts.
  stillCurrent: (selector: DocumentSelector) => boolean;
}>;

export const documentArtifactScope = closed({
  companyId: uuid,
  envelopeId: uuid,
  reviewRevisionId: uuid,
  commitment: hexDigest,
  mode,
  operationId: flowId,
  preparationId: flowId,
  preparationTransaction: transaction,
  preparedAt: reviewInstantSchema,
  scopeDigest: hexDigest,
  journal: scopedJournal,
  selection: resolvedSelection,
  artifacts,
  kind: z.enum(["rendered-preview", "normalized-pdf", "sealed-ciphertext"]),
  expiresAt: time,
});

export type DocumentArtifactScope = Readonly<
  z.output<typeof documentArtifactScope>
>;

export type DocumentArtifactLease = Readonly<{
  // Independently measured and qualified against the original preparation.
  scope: unknown;
  output: unknown;
  // Return exactly the requested number of owned bytes, or undefined at EOF.
  read: (bytes: number) => Promise<Uint8Array | undefined>;
  // Fence reads immediately and settle only when private cleanup completes.
  // Must be safe during a read. Rejection denies release.
  dispose: () => void | Promise<void>;
}>;

export type DocumentArtifactAdapter = (
  scope: DocumentArtifactScope,
  guard: DocumentGuard,
) => Promise<DocumentArtifactLease>;
