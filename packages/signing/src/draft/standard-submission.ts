// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { types } from "node:util";
import { companyKeySchema } from "../byte-views.ts";
import {
  sealEnvelopePayload,
  standardEnteredFieldsLimitBytes,
} from "../envelope-payloads.ts";
import { isPdfJobAborted } from "../pdf/job-cancellation.ts";
import {
  readStandardSigningPreviewAuthority,
  type PreviewAuthority,
  type PreviewSnapshot,
} from "../pdf/standard-signing-preview-authority.ts";
import { readPreviewSubmissionLease } from "../pdf/standard-signing-preview-set.ts";
import { reviewUuidSchema } from "../review-commitment-projections.ts";
import { selectSigningAddressEvidence } from "../signing-ingress.ts";
import { sealSigningMetadata } from "../signing-metadata.ts";
import {
  isReadyDraftDisplayCurrentAt,
  readReadyDraftDisplay,
} from "./preview-display.ts";
import {
  readStandardSubmissionConsent,
  type StandardConsentBinding,
} from "./standard-submission-consent.ts";

type Checked = NonNullable<
  ReturnType<typeof readStandardSigningPreviewAuthority>
>;
type Preview = NonNullable<ReturnType<typeof readPreviewSubmissionLease>>;
type Presentation = NonNullable<ReturnType<typeof readReadyDraftDisplay>>;
type Live = StandardConsentBinding &
  Readonly<{
    authority: PreviewAuthority;
    operationId: string;
    snapshot: PreviewSnapshot;
    consent: unknown;
  }>;
type Confirmation = Readonly<{
  command: "confirm-signature";
  accepted: true;
  operationId: string;
  sessionId: string;
  consentReceiptId: string;
  draftVersion: object;
  presentation: Presentation;
}>;
type AddressObservation = Readonly<{
  transport: Parameters<typeof selectSigningAddressEvidence>[0];
  value: unknown;
}>;
type Options = Readonly<{
  lease: object;
  display: object;
  confirmation: Confirmation;
  // The worker resolves this original, authorized signature exchange under
  // its live locks and returns a stable observation until any binding changes.
  current: () => Live | undefined;
  signal: AbortSignal;
  envelopeKey: Uint8Array;
  companyKey: Uint8Array;
  address: AddressObservation;
}>;

const unavailable = Object.freeze({
  success: false,
  code: "submission_unavailable",
} as const);
const spent = new WeakSet<object>();

function sameDocuments(preview: Preview, { selected }: Checked) {
  return (
    preview.scope.length === selected.length &&
    selected.every(
      (
        {
          documentSlot,
          documentId,
          documentVersionId,
          resourceId,
          ciphertextVersionId,
          pageCount,
        },
        index,
      ) => {
        const slot = preview.scope[index];
        return (
          slot.documentSlot === documentSlot &&
          slot.documentId === documentId &&
          slot.documentVersionId === documentVersionId &&
          slot.resourceId === resourceId &&
          slot.ciphertextVersionId === ciphertextVersionId &&
          slot.pageDigests.length === pageCount
        );
      },
    )
  );
}

/** Encode a frozen T17 record after checking its complete UTF-8 size. */
export function encodeStandardEnteredFields(draft: Checked["draft"]) {
  let bytes = Buffer.byteLength(JSON.stringify({ ...draft, entries: [] }));
  for (const [index, entry] of draft.entries.entries()) {
    bytes += Buffer.byteLength(JSON.stringify(entry)) + Number(index > 0);
    if (bytes > standardEnteredFieldsLimitBytes) return undefined;
  }
  return Buffer.from(JSON.stringify(draft), "utf8");
}

/** Prepare both protected inputs inside the authenticated worker exchange. */
export function prepareStandardSigningSubmission(options: Options) {
  let plaintext: Buffer | undefined;
  try {
    const { lease, display, confirmation, current, signal } = options;
    if (!signal || isPdfJobAborted(signal) || spent.has(lease)) {
      return unavailable;
    }
    const live = current();
    const preview = readPreviewSubmissionLease(lease);
    if (
      !live ||
      !Object.isFrozen(live) ||
      !preview ||
      preview.authority !== live.authority
    ) {
      return unavailable;
    }

    const handoff = preview.display;
    const presentation = readReadyDraftDisplay(display, handoff);
    if (
      !presentation ||
      !Object.isFrozen(confirmation) ||
      confirmation.presentation !== presentation ||
      confirmation.command !== "confirm-signature" ||
      confirmation.accepted !== true ||
      confirmation.operationId !== live.operationId ||
      !reviewUuidSchema.safeParse(live.operationId).success ||
      confirmation.sessionId !== live.authority.sessionId ||
      confirmation.draftVersion !== preview.draftVersion
    ) {
      return unavailable;
    }

    const checked = readStandardSigningPreviewAuthority(
      live.authority,
      preview.draftVersion,
      live.snapshot,
    );
    const keyVersion = checked?.selected[0]?.keyVersion;
    if (!checked || keyVersion == null || !sameDocuments(preview, checked)) {
      return unavailable;
    }
    const consent = readStandardSubmissionConsent(
      live.consent,
      live,
      checked,
      live.snapshot.rows,
    );
    if (
      !consent ||
      consent.receiptId !== confirmation.consentReceiptId ||
      live.operationId === consent.operationId ||
      live.operationId === consent.verificationOperationId ||
      live.operationId === consent.disclosureOperationId
    ) {
      return unavailable;
    }

    const isCurrent = () => {
      if (
        current() !== live ||
        readPreviewSubmissionLease(lease) !== preview ||
        readReadyDraftDisplay(display, handoff) !== presentation
      ) {
        return false;
      }

      // The live reads can retire either binding or outlast either deadline.
      const wallTime = Date.now();
      const timestamp = performance.now();
      return (
        preview.isLiveAt(wallTime, timestamp) &&
        isReadyDraftDisplayCurrentAt(display, presentation, timestamp) &&
        !isPdfJobAborted(signal)
      );
    };
    if (!isCurrent() || spent.has(lease)) return unavailable;
    spent.add(lease);

    const envelopeKey = companyKeySchema.parse(options.envelopeKey);
    const companyKey = companyKeySchema.parse(options.companyKey);
    if (
      types.isSharedArrayBuffer(envelopeKey.buffer) ||
      types.isSharedArrayBuffer(companyKey.buffer) ||
      timingSafeEqual(envelopeKey, companyKey)
    ) {
      return unavailable;
    }

    plaintext = encodeStandardEnteredFields(checked.draft);
    if (!plaintext) return unavailable;
    const { companyId, envelopeId, reviewRevisionId, assignmentId } =
      checked.session;
    const evidenceId = randomUUID();
    const context = {
      companyId,
      envelopeId,
      reviewRevisionId,
      mode: "standard",
      resourceId: evidenceId,
    } as const;
    const enteredFields = sealEnvelopePayload(
      envelopeKey,
      { ...context, keyVersion, purpose: "entered-fields" },
      plaintext,
    );
    plaintext.fill(0);
    plaintext = undefined;
    const address = selectSigningAddressEvidence(
      options.address.transport,
      options.address.value,
    );
    const addressEvidence = sealSigningMetadata(
      companyKey,
      { ...context, assignmentId, purpose: "signing-evidence" },
      address,
    );
    const prepared = Object.freeze({
      success: true as const,
      operationId: live.operationId,
      consentReceiptId: consent.receiptId,
      evidenceId,
      fieldKeyVersion: keyVersion,
      enteredFields: Object.freeze(enteredFields),
      addressEvidence: Object.freeze(addressEvidence),
    });
    return isCurrent() ? prepared : unavailable;
  } catch {
    return unavailable;
  } finally {
    plaintext?.fill(0);
  }
}
