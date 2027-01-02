import "server-only";

import {
  decodeOcfJsonBytes,
  previewEquityPosting,
} from "@opencharter/equity/server";
import { validateOcfObject } from "@opencharter/equity/validation";
import { isDeepStrictEqual } from "node:util";
import {
  pendingGrantCandidateOrigin,
  pendingGrantCandidateRecords,
} from "./pending-grant-candidate-records";
import { preparePendingGrantSigningSource } from "./pending-grant-signing-source";

type SourceReads = Parameters<typeof preparePendingGrantSigningSource>[1];
type Records = ReturnType<typeof pendingGrantCandidateRecords.parse>;

const unavailable = Object.freeze({ ok: false, code: "unavailable" } as const);

function sameBytes(left: Uint8Array, right: Uint8Array) {
  return Buffer.from(left).equals(right);
}

function matchesPartyAuthority(
  party: Records["reviewedRoster"]["parties"][number],
  origin: Records["signing"]["origin"],
  holderIsIndividual: boolean,
) {
  if ((party.organizationId === null) !== (party.authority === null)) {
    return false;
  }
  switch (party.role) {
    case "holder":
      return (
        party.partyId === origin.stakeholderId &&
        party.requiresInstrumentSignature &&
        (party.authority === null) === holderIsIndividual
      );
    case "issuer":
      return party.partyId === origin.issuerId && party.organizationId !== null;
    case "other":
      return (
        party.partyId !== origin.issuerId &&
        party.partyId !== origin.stakeholderId
      );
  }
}

function matchesRoster(
  { signing, reviewedRoster, currentRoster }: Records,
  holderIsIndividual: boolean,
) {
  const { review, origin } = signing;
  if (
    !isDeepStrictEqual(reviewedRoster.review, review) ||
    !isDeepStrictEqual(currentRoster.review, review) ||
    currentRoster.asOf < origin.cutoff ||
    currentRoster.asOf < signing.send.decidedAt ||
    currentRoster.parties.length !== reviewedRoster.parties.length
  ) {
    return false;
  }

  const current = new Map(
    currentRoster.parties.map((party) => [party.assignmentId, party]),
  );
  for (const party of reviewedRoster.parties) {
    if (
      !matchesPartyAuthority(party, origin, holderIsIndividual) ||
      !isDeepStrictEqual(current.get(party.assignmentId), party) ||
      (party.expiresAt !== null && party.expiresAt <= currentRoster.asOf)
    ) {
      return false;
    }
    current.delete(party.assignmentId);
  }

  return (
    current.size === 0 &&
    reviewedRoster.parties.some(({ role }) => role === "holder")
  );
}

function matchesReservation(
  records: Records,
  origin: Records["signing"]["origin"],
) {
  const {
    companyId,
    grantId,
    grantRevisionId,
    grantRevisionNumber,
    ledgerRevision,
    transactionId,
    securityId,
    sourceReviewer,
  } = origin;
  const identity = {
    companyId,
    grantId,
    grantRevisionId,
    grantRevisionNumber,
    ledgerRevision,
    transactionId,
    securityId,
  };
  return (
    isDeepStrictEqual(records.reservations[0], {
      ...identity,
      state: "active",
    }) &&
    isDeepStrictEqual(records.submissions[0], {
      ...identity,
      state: "reserved",
      completionId: records.publication.completionId,
      submissionId: records.candidateSubmissionId,
      proposer: sourceReviewer,
    })
  );
}

function matchesPublication({
  signing,
  completion,
  publication,
  deposit,
}: Records) {
  const { review, instrument, signingCheckpoint, origin, send } = signing;
  const { checkpoint, certificate, finalInstrument, completionId } =
    publication;
  return (
    isDeepStrictEqual(completion.signing, signing) &&
    isDeepStrictEqual(completion.publication, publication) &&
    isDeepStrictEqual(publication.review, review) &&
    send.eventSequence < signingCheckpoint.count &&
    send.decidedAt >= origin.cutoff &&
    checkpoint.count > signingCheckpoint.count &&
    checkpoint.head !== signingCheckpoint.head &&
    certificate.resourceId !== finalInstrument.resourceId &&
    certificate.ciphertextVersionId !== finalInstrument.ciphertextVersionId &&
    instrument.documentSlot === finalInstrument.documentSlot &&
    isDeepStrictEqual(deposit.review, review) &&
    isDeepStrictEqual(deposit.proposer, origin.sourceReviewer) &&
    deposit.companyId === review.companyId &&
    deposit.completionId === completionId &&
    deposit.documentSlot === finalInstrument.documentSlot &&
    deposit.issuanceReceiptId === finalInstrument.issuanceReceiptId &&
    deposit.resourceId === finalInstrument.resourceId &&
    deposit.ciphertextVersionId === finalInstrument.ciphertextVersionId &&
    deposit.fileSha256 === finalInstrument.fileSha256 &&
    deposit.documentVersionId !== instrument.documentVersionId &&
    deposit.documentVersionId !==
      origin.sources.corporateConsent.documentVersionId &&
    deposit.documentId !== origin.sources.corporateConsent.documentId
  );
}

/** Reconcile private authenticated observations into one native submission input. */
export function preparePendingGrantEquityCandidate(
  sourceRequest: unknown,
  sourceReads: SourceReads,
  authenticatedRecords: unknown,
) {
  try {
    const rebuilt = preparePendingGrantSigningSource(
      sourceRequest,
      sourceReads,
    );
    if (!rebuilt.ok) return unavailable;
    const records =
      pendingGrantCandidateRecords.safeParse(authenticatedRecords);
    if (!records.success) return unavailable;

    const { kind, companyId, proposer, nativeSourceBytes, binding } =
      rebuilt.value;
    const origin = pendingGrantCandidateOrigin.parse({
      kind,
      companyId,
      ...binding,
    });
    const { frozen, signing, completion, deposit, candidateSubmissionId } =
      records.data;
    const holderType = sourceReads.current.snapshot.objects.find(
      ({ id }) => id === origin.stakeholderRowId,
    )?.payload.stakeholder_type;

    if (
      (holderType !== "INDIVIDUAL" && holderType !== "INSTITUTION") ||
      signing.review.companyId !== companyId ||
      !isDeepStrictEqual(frozen.review, signing.review) ||
      !isDeepStrictEqual(frozen.origin, origin) ||
      !isDeepStrictEqual(signing.origin, origin) ||
      signing.instrument.documentId !== origin.sources.instrument.documentId ||
      signing.instrument.documentVersionId !==
        origin.sources.instrument.documentVersionId ||
      !sameBytes(nativeSourceBytes, frozen.nativeSourceBytes) ||
      !sameBytes(nativeSourceBytes, completion.nativeSourceBytes) ||
      !matchesRoster(records.data, holderType === "INDIVIDUAL") ||
      !matchesReservation(records.data, origin) ||
      !matchesPublication(records.data)
    ) {
      return unavailable;
    }

    const evidence = Object.freeze([
      Object.freeze({
        transaction_id: origin.transactionId,
        kind: "instrument" as const,
        document_id: deposit.documentId,
        document_version_id: deposit.documentVersionId,
      }),
      Object.freeze({ ...rebuilt.value.evidence[1] }),
    ]);
    const decoded = decodeOcfJsonBytes(nativeSourceBytes);
    if (
      !decoded.ok ||
      !Array.isArray(decoded.value) ||
      decoded.value.length !== 1
    ) {
      return unavailable;
    }
    const object = validateOcfObject(decoded.value[0]);
    if (!object.ok) return unavailable;

    const preview = previewEquityPosting(
      sourceReads.current.snapshot,
      {
        stage: "prepare",
        draft: {
          companyId,
          expectedRevision: origin.ledgerRevision,
          intent: "post_native",
          source: "native",
          objects: [object.value],
          importContext: null,
          evidence,
        },
      },
      {
        as_of: origin.cutoff.slice(0, 10),
        generated_at: origin.cutoff.slice(0, 19) + "Z",
      },
    );
    if (!preview.ok) return unavailable;
    const transaction = preview.value.evidence.at(-1);
    if (
      transaction?.transaction_id !== origin.transactionId ||
      transaction.transaction_row_id !== null ||
      transaction.instrument === null ||
      transaction.consent === null
    ) {
      return unavailable;
    }

    return {
      ok: true,
      value: {
        submission: {
          kind: "native",
          selection: proposer,
          submissionId: candidateSubmissionId,
          bytes: new Uint8Array(nativeSourceBytes),
          evidence,
        },
        transaction,
        provenance: {
          signing,
          publication: records.data.publication,
          originalInstrument: origin.sources.instrument,
        },
      },
    } as const;
  } catch {
    // Keep source, receipt, signer and parser diagnostics private.
    return unavailable;
  }
}
