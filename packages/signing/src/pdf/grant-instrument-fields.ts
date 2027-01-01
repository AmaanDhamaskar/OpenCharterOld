// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { isDeepStrictEqual, types } from "node:util";
import { companyKeyBytes } from "../byte-views.ts";
import {
  readEnvelopePayloadFields,
  standardEnteredFieldsLimitBytes,
} from "../envelope-payloads.ts";
import { envelopePlanLimits } from "../envelope-plan.ts";
import { readGrantRecipientJournalProgressSnapshot } from "../grant-recipient-journal-progress.ts";
import { isRecord, readData } from "../review-commitment-projections.ts";
import { parseGrantReviewOrigin } from "../review-grant-link.ts";
import { snapshotPdfBytes } from "./bytes.ts";
import { grantReviewWorkingBytes } from "./grant-review-working-bytes.ts";
import { readPdfDrawingCancellation } from "./job-cancellation.ts";
import { matchesStandardReopenedSigningReview } from "./review-rendition-set.ts";
import { bindStandardSigningMarkSetDrawing } from "./signing-mark-drawing.ts";
import {
  readAuthenticatedStandardDraft,
  renditionSlots,
  type FrozenStandardSigningReview,
} from "./standard-signing-mark-drawing.ts";

type Input = Readonly<{
  reviewInput: unknown;
  storedReview: unknown;
  selectedOrigin: unknown;
  checkpoint: unknown;
  rows: unknown;
  history: unknown;
  submissions: unknown;
  envelopeKey: Uint8Array;
}>;
type Checked = Extract<
  ReturnType<typeof readGrantRecipientJournalProgressSnapshot>,
  { success: true }
>;
type Draft = NonNullable<ReturnType<typeof readAuthenticatedStandardDraft>>;
type DrawingSource = Parameters<typeof bindStandardSigningMarkSetDrawing>[0];

export type GrantSigningSource = DrawingSource & Omit<Input, "selectedOrigin">;
export type FrozenGrantSigningReview = FrozenStandardSigningReview &
  Readonly<{ journalHead: string; selectedOrigin: unknown }>;

const denial = Object.freeze({
  success: false,
  code: "invalid_grant_instrument_fields",
} as const);
const maxCiphertextLength = Math.ceil(
  (standardEnteredFieldsLimitBytes * 4) / 3,
);
const inputKeys = [
  "reviewInput",
  "storedReview",
  "selectedOrigin",
  "checkpoint",
  "rows",
  "history",
  "submissions",
  "envelopeKey",
] as const;

function readCommittedFields(input: unknown, checked: Checked) {
  const { review, progress } = checked;
  const { signatures, checkpoint } = progress;
  if (
    types.isProxy(input) ||
    !Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Array.prototype ||
    input.length !== signatures.length ||
    input.length > envelopePlanLimits.recipients ||
    Reflect.ownKeys(input).length !== input.length + 1
  ) {
    return undefined;
  }
  const expected = new Map(
    signatures.map((signer) => [signer.signature.receiptId, signer]),
  );
  const fields = new Map<
    string,
    ReturnType<typeof readEnvelopePayloadFields>
  >();
  let bytes =
    4_096 +
    4_096 * signatures.length +
    256 * review.assignment.grantReview.plan.fields.length;
  for (let index = 0; index < input.length; index++) {
    const row = readData(input, String(index));
    if (!isRecord(row) || Reflect.ownKeys(row).length !== 7) return undefined;
    const receiptId = readData(row, "receiptId");
    const signer = typeof receiptId === "string" && expected.get(receiptId);
    const wrapped = readData(row, "wrappedFields");
    if (
      !signer ||
      readData(row, "assignmentId") !== signer.assignmentId ||
      readData(row, "evidenceId") !== signer.signature.evidenceId ||
      readData(row, "companyId") !== checkpoint.companyId ||
      readData(row, "envelopeId") !== checkpoint.envelopeId ||
      readData(row, "keyVersion") !== review.keyVersion ||
      !isRecord(wrapped)
    ) {
      return undefined;
    }
    const payload = readEnvelopePayloadFields(wrapped);
    const { formatVersion, nonce, ciphertext, tag } = payload;
    if (
      formatVersion !== 1 ||
      typeof nonce !== "string" ||
      nonce.length !== 16 ||
      typeof tag !== "string" ||
      tag.length !== 22 ||
      typeof ciphertext !== "string" ||
      ciphertext.length < 2 ||
      ciphertext.length > maxCiphertextLength
    ) {
      return undefined;
    }
    bytes += 32 * ciphertext.length;
    fields.set(signer.signature.receiptId, Object.freeze(payload));
    expected.delete(signer.signature.receiptId);
  }
  return { fields, bytes };
}

function checkFields(
  input: Input,
  reserveWorkingBytes?: (bytes: number) => boolean,
  frozen?: FrozenGrantSigningReview,
) {
  if (!isRecord(input) || Reflect.ownKeys(input).length !== inputKeys.length) {
    return undefined;
  }
  const {
    reviewInput,
    storedReview,
    selectedOrigin,
    checkpoint,
    rows,
    history,
    submissions,
    envelopeKey,
  } = Object.fromEntries(inputKeys.map((key) => [key, readData(input, key)]));
  let reviewAndJournalBytes = 0;
  if (frozen) {
    if (
      types.isProxy(rows) ||
      !Array.isArray(rows) ||
      !isRecord(frozen.history) ||
      rows.length !== readData(frozen.history, "journalCount")
    ) {
      return undefined;
    }
    // T231 copies and validates every event before checking the signatures.
    const journalBytes = 4_096 + 4_096 * rows.length;
    reviewAndJournalBytes =
      grantReviewWorkingBytes(reviewInput, selectedOrigin) + journalBytes;
    if (reserveWorkingBytes && !reserveWorkingBytes(reviewAndJournalBytes)) {
      return undefined;
    }
  }
  const checked = readGrantRecipientJournalProgressSnapshot(
    reviewInput,
    storedReview,
    selectedOrigin,
    checkpoint,
    rows,
    history,
  );
  if (
    !checked.success ||
    checked.progress.stage.stage !== "standard-signatures-committed" ||
    !isRecord(reviewInput)
  ) {
    return undefined;
  }

  const { review, progress } = checked;
  const { assignment, keyVersion } = review;
  if (typeof keyVersion !== "number") return undefined;
  const { plan } = assignment.grantReview;
  const { companyId, envelopeId, reviewRevisionId } = assignment.context;
  const scope = { companyId, envelopeId, reviewRevisionId };
  if (
    frozen &&
    (companyId !== frozen.companyId ||
      envelopeId !== frozen.envelopeId ||
      reviewRevisionId !== frozen.reviewRevisionId ||
      progress.review.reviewCommitment !== frozen.reviewCommitment ||
      progress.checkpoint.head !== frozen.journalHead ||
      !isDeepStrictEqual(
        review.link.origin,
        parseGrantReviewOrigin(frozen.selectedOrigin),
      ) ||
      !isDeepStrictEqual(checked.history, frozen.history) ||
      assignment.documents.length !== frozen.slots.length ||
      assignment.documents.some(
        ({ documentSlot, documentId, documentVersionId }, index) => {
          const slot = frozen.slots[index];
          return (
            documentSlot !== slot.documentSlot ||
            documentId !== slot.documentId ||
            documentVersionId !== slot.documentVersionId
          );
        },
      ))
  ) {
    return undefined;
  }
  const [instrument] = review.link.coverage.sources;
  const [, documentId, documentVersionId, slot] = instrument;
  const document = slot === null ? undefined : assignment.documents[slot - 1];
  if (
    instrument[0] !== "instrument" ||
    !document ||
    document.documentSlot !== slot ||
    document.documentId !== documentId ||
    document.documentVersionId !== documentVersionId
  ) {
    return undefined;
  }

  // Snapshot all protected rows and pin exact renditions before opening any
  // fields. The optional budget is shared with the surrounding standard job.
  const inputs = readCommittedFields(submissions, checked);
  if (!inputs) return undefined;
  const slots = renditionSlots(reviewInput, assignment);
  const workingBytes = reviewAndJournalBytes + inputs.bytes;
  if (reserveWorkingBytes && !reserveWorkingBytes(workingBytes)) {
    return undefined;
  }
  const key = snapshotPdfBytes(envelopeKey, companyKeyBytes, companyKeyBytes);
  if (!key) return undefined;
  try {
    const required = new Set(
      review.link.coverage.roster
        .filter(
          ({ requiresInstrumentSignature }) => requiresInstrumentSignature,
        )
        .map(({ assignmentId }) => assignmentId),
    );
    const drafts: Draft[] = [];
    const binding = createHash("sha256").update(
      JSON.stringify([
        "opencharter.signing.grant-instrument-fields",
        1,
        progress.review,
        progress.origin,
        progress.checkpoint,
        instrument,
        checked.history,
      ]),
    );
    for (const signer of progress.signatures) {
      const { assignmentId, signature } = signer;
      const fields = inputs.fields.get(signature.receiptId);
      if (!fields) return undefined;
      const draft = readAuthenticatedStandardDraft(
        fields,
        key,
        keyVersion,
        signature.evidenceId,
        { ...scope, plan },
        { ...scope, recipientId: assignmentId },
      );
      if (!draft) return undefined;
      if (required.delete(assignmentId)) {
        const placements = plan.fields.filter(
          (field) =>
            field.documentId === documentId &&
            field.recipientId === assignmentId &&
            field.kind === "signature",
        );
        const entered = new Set(
          draft.entries
            .filter(({ kind }) => kind === "signature")
            .map(({ fieldId }) => fieldId),
        );
        if (
          placements.length === 0 ||
          placements.some(({ id }) => !entered.has(id))
        ) {
          return undefined;
        }
      }
      // The verified journal orders the signers. Commit to the exact T249
      // wrappers so the binding need not contain any plaintext field values.
      binding.update(JSON.stringify([signer, fields]));
      drafts.push(draft);
    }
    if (required.size !== 0) return undefined;
    const partyBinding = createHash("sha256")
      .update(
        JSON.stringify([
          "opencharter.signing.grant-candidate-parties",
          1,
          review.link.coverage.roster.map(
            ({ assignmentId, mailboxBindingId, expiresAt }) => [
              assignmentId,
              mailboxBindingId,
              expiresAt,
            ],
          ),
        ]),
        "utf8",
      )
      .digest("hex");
    return {
      binding: binding.digest("hex"),
      partyBinding,
      checked,
      assignment,
      slots,
      drafts: Object.freeze(drafts),
    };
  } finally {
    key.fill(0);
  }
}

const drawingCustody = new WeakMap<
  object,
  NonNullable<ReturnType<typeof checkFields>>
>();

/** Check the exact committed prefix before granting private drawing custody. */
export function verifyGrantInstrumentFields(
  input: Input,
  reserveWorkingBytes?: (bytes: number) => boolean,
) {
  return grantInstrumentFieldsProof(input, reserveWorkingBytes);
}

function grantInstrumentFieldsProof(
  input: Input,
  reserveWorkingBytes?: (bytes: number) => boolean,
  frozen?: FrozenGrantSigningReview,
) {
  try {
    const checked = checkFields(input, reserveWorkingBytes, frozen);
    if (checked) {
      const proof = Object.freeze({
        success: true as const,
        binding: checked.binding,
      });
      drawingCustody.set(proof, checked);
      return proof;
    }
  } catch {
    return denial;
  }
  return denial;
}

/** Recompute the field binding and return only the reconciled private evidence. */
export function readRecheckedGrantInstrumentFields(
  input: Input,
  binding: unknown,
  lease?: Readonly<{
    attempt: FrozenGrantSigningReview;
    partyBinding: string;
    remainingWorkingBytes: number;
  }>,
) {
  try {
    if (typeof binding === "string" && /^[a-f0-9]{64}$/.test(binding)) {
      const verified = checkFields(
        input,
        lease && ((bytes) => bytes <= lease.remainingWorkingBytes),
        lease?.attempt,
      );
      if (
        verified?.binding === binding &&
        (!lease || verified.partyBinding === lease.partyBinding)
      ) {
        return verified.checked;
      }
    }
  } catch {
    // Deny without disclosing private fields or diagnostics.
  }
  return undefined;
}

/** Recheck independently read evidence against an authenticated completion binding. */
export function recheckGrantInstrumentFields(input: Input, binding: unknown) {
  return readRecheckedGrantInstrumentFields(input, binding)
    ? Object.freeze({ success: true as const })
    : denial;
}

/** Transfer the exact checked drafts to a one-use standard drawing job. */
export function createGrantSigningMarkDrawingJob(
  proof: object,
  input: DrawingSource,
) {
  const checked = drawingCustody.get(proof);
  if (!checked) return denial;
  drawingCustody.delete(proof);
  try {
    if (!isRecord(input) || Reflect.ownKeys(input).length !== 3) return denial;
    const normalized = readData(input, "normalized");
    const review = readData(input, "review");
    const owner = readPdfDrawingCancellation(readData(input, "signal"));
    if (
      !owner ||
      owner.isRevoked() ||
      !matchesStandardReopenedSigningReview(
        normalized,
        review,
        owner.signal,
        checked.assignment.grantReview,
        checked.slots,
      )
    ) {
      return denial;
    }
    return bindStandardSigningMarkSetDrawing(
      Object.freeze({ normalized, review, signal: owner.signal }),
      checked.drafts,
    );
  } catch {
    return denial;
  }
}

/** Derive the stage binding from this phase's independently loaded records. */
export function createFrozenGrantSigningMarkDrawingJob(
  input: GrantSigningSource,
  frozen: FrozenGrantSigningReview,
  reserveWorkingBytes?: (bytes: number) => boolean,
) {
  const mismatch = Object.freeze({
    success: false as const,
    code: "review_mismatch" as const,
  });
  try {
    if (
      !isRecord(input) ||
      !Object.isFrozen(input) ||
      Reflect.ownKeys(input).length !== 10
    ) {
      return mismatch;
    }
    const normalized = readData(input, "normalized");
    const review = readData(input, "review");
    const owner = readPdfDrawingCancellation(readData(input, "signal"));
    const envelopeKey = readData(input, "envelopeKey");
    if (!owner || owner.isRevoked() || !types.isUint8Array(envelopeKey)) {
      return mismatch;
    }
    let limited = false;
    const proof = grantInstrumentFieldsProof(
      {
        reviewInput: readData(input, "reviewInput"),
        storedReview: readData(input, "storedReview"),
        selectedOrigin: frozen.selectedOrigin,
        checkpoint: readData(input, "checkpoint"),
        rows: readData(input, "rows"),
        history: readData(input, "history"),
        submissions: readData(input, "submissions"),
        envelopeKey,
      },
      (bytes) => {
        limited = reserveWorkingBytes?.(bytes) === false;
        return !limited;
      },
      frozen,
    );
    if (!proof.success) {
      return limited
        ? Object.freeze({
            success: false as const,
            code: "processing_limit" as const,
          })
        : mismatch;
    }
    const partyBinding = drawingCustody.get(proof)?.partyBinding;
    if (!partyBinding) return mismatch;
    const drawing = createGrantSigningMarkDrawingJob(
      proof,
      Object.freeze({ normalized, review, signal: owner.signal }),
    );
    if (!drawing.success) {
      return drawing.code === "invalid_grant_instrument_fields"
        ? mismatch
        : drawing;
    }
    return Object.freeze({
      ...drawing,
      approval: proof.binding,
      partyBinding,
    });
  } catch {
    return mismatch;
  }
}
