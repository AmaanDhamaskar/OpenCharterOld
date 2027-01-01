// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import {
  sealEnvelopePayload,
  standardEnteredFieldsLimitBytes,
} from "../envelope-payloads.ts";
import { grantJournalFixture } from "../grant-recipient-journal-progress.fixture.ts";
import { id } from "../review-commitment.fixture.ts";
import {
  grantFixture,
  kinds,
  type Kind,
} from "../review-grant-link.fixture.ts";
import {
  createGrantSigningMarkDrawingJob,
  recheckGrantInstrumentFields,
  verifyGrantInstrumentFields,
} from "./grant-instrument-fields.ts";
import { standardDrawingFixture } from "./standard-signing-mark-drawing.fixture.ts";

const denial = { success: false, code: "invalid_grant_instrument_fields" };
const key = new Uint8Array(32).fill(23);

type Journal = ReturnType<typeof grantJournalFixture>;
type Signature = ReturnType<Journal["sign"]>["signature"];

function protectedRow(
  signature: Signature,
  draft: unknown,
  keyVersion: number,
) {
  const { companyId, envelopeId, reviewRevisionId, evidenceId, ...signer } =
    signature;
  const plaintext = Buffer.from(JSON.stringify(draft), "utf8");
  try {
    return {
      companyId,
      envelopeId,
      assignmentId: signer.assignmentId,
      receiptId: signer.receiptId,
      evidenceId,
      keyVersion,
      wrappedFields: sealEnvelopePayload(
        key,
        {
          companyId,
          envelopeId,
          reviewRevisionId,
          resourceId: evidenceId,
          keyVersion,
          mode: "standard",
          purpose: "entered-fields",
        },
        plaintext,
      ),
    };
  } finally {
    plaintext.fill(0);
  }
}

function inputsFor(run: Journal, submissions: unknown) {
  return {
    reviewInput: run.input,
    storedReview: run.stored,
    selectedOrigin: run.selectedOrigin,
    checkpoint: run.checkpoint(),
    rows: run.rows,
    history: run.history(),
    submissions,
    envelopeKey: key,
  };
}

function completed(kind: Kind) {
  const { input, selectedOrigin } = grantFixture(
    kind,
    kind === "posted-equity-grant" ? "parallel" : "serial",
    3,
    true,
  );
  const { assignment } = input;
  const [holderField] = assignment.fields;
  const consent = assignment.documents[1];
  const consentField = {
    ...holderField,
    fieldId: id(900),
    fieldSlot: assignment.fields.length + 1,
    documentId: consent.documentId,
    documentVersionId: consent.documentVersionId,
    pageCount: consent.pageCount,
  };
  assignment.fields.push(consentField);
  assignment.review.plan.fields.push({
    ...assignment.review.plan.fields[0],
    id: consentField.fieldId,
    documentId: consentField.documentId,
  });

  const run = grantJournalFixture(input, selectedOrigin);
  const { companyId, envelopeId, reviewRevisionId } = assignment.context;
  const signatures = run.assignmentIds.map(
    (assignmentId) => run.sign(assignmentId).signature,
  );
  const drafts = signatures.map(({ assignmentId: recipientId }) => ({
    companyId,
    envelopeId,
    reviewRevisionId,
    recipientId,
    entries: assignment.review.plan.fields
      .filter((field) => field.recipientId === recipientId)
      .map(({ id: fieldId, kind }) => ({ fieldId, kind, value: "Synthetic" })),
  }));
  const keyVersion = 9;
  const submitted = signatures.map((signature, index) =>
    protectedRow(signature, drafts[index], keyVersion),
  );
  const holderIndex = signatures.findIndex(
    ({ assignmentId }) => assignmentId === holderField.assignmentId,
  );
  return {
    run,
    submitted,
    holderIndex,
    holderDraft: drafts[holderIndex],
    instrumentFieldId: holderField.fieldId,
    consentFieldId: consentField.fieldId,
    replaceDraft(draft: unknown) {
      return submitted.map((row, index) =>
        index === holderIndex
          ? protectedRow(signatures[index], draft, keyVersion)
          : row,
      );
    },
  };
}

describe.each(kinds)("%s committed instrument fields", (kind) => {
  it("requires complete authenticated progress and all three committed submissions", () => {
    const { run, submitted } = completed(kind);
    const input = inputsFor(run, submitted);
    const result = verifyGrantInstrumentFields(input);
    assert(result.success);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.keys(result)).toEqual(["success", "binding"]);

    const reordered = { ...input, submissions: [...submitted].reverse() };
    expect(verifyGrantInstrumentFields(reordered)).toEqual(result);
    expect(recheckGrantInstrumentFields(reordered, result.binding)).toEqual({
      success: true,
    });
    expect(
      verifyGrantInstrumentFields({
        ...input,
        history: {
          ...input.history,
          signatures: input.history.signatures.slice(1),
        },
      }),
    ).toEqual(denial);
    const partialRows = input.rows.slice(0, -3);
    const partialCheckpoint = {
      ...input.checkpoint,
      count: partialRows.length,
      head: partialRows[partialRows.length - 1].digest,
    };
    const partialHistory = {
      journalCount: partialRows.length,
      signatures: input.history.signatures.slice(0, -1),
    };
    expect(
      run.verify({
        anchor: partialCheckpoint,
        events: partialRows,
        proof: partialHistory,
      }),
    ).toMatchObject({ success: true, stage: { stage: "individual-signing" } });
    expect(
      verifyGrantInstrumentFields({
        ...input,
        checkpoint: partialCheckpoint,
        rows: partialRows,
        history: partialHistory,
        submissions: submitted.slice(0, -1),
      }),
    ).toEqual(denial);
    const staleOrigin = structuredClone(run.selectedOrigin);
    staleOrigin.binding.sources.instrument.documentVersionId = id(995);
    expect(
      verifyGrantInstrumentFields({ ...input, selectedOrigin: staleOrigin }),
    ).toEqual(denial);
    expect(
      verifyGrantInstrumentFields({
        ...input,
        checkpoint: { ...input.checkpoint, head: "a".repeat(64) },
      }),
    ).toEqual(denial);
    expect(
      verifyGrantInstrumentFields({
        ...input,
        storedReview: { ...input.storedReview, reviewRevisionId: id(991) },
      }),
    ).toEqual(denial);
  });

  it("denies a consent-only signature and altered field entries", () => {
    const {
      run,
      submitted,
      holderDraft,
      instrumentFieldId,
      consentFieldId,
      replaceDraft,
    } = completed(kind);
    const input = inputsFor(run, submitted);
    const original = verifyGrantInstrumentFields(input);
    assert(original.success);
    const instrument = holderDraft.entries.find(
      ({ fieldId }) => fieldId === instrumentFieldId,
    );
    const consent = holderDraft.entries.find(
      ({ fieldId }) => fieldId === consentFieldId,
    );
    assert(instrument && consent);
    for (const entries of [
      [consent],
      [consent, { ...instrument, fieldId: id(992) }],
      [consent, { ...instrument, kind: "initials" }],
      [consent, { ...instrument, value: " " }],
      [consent, instrument, instrument],
    ]) {
      const changed = {
        ...input,
        submissions: replaceDraft({ ...holderDraft, entries }),
      };
      expect(verifyGrantInstrumentFields(changed)).toEqual(denial);
      expect(recheckGrantInstrumentFields(changed, original.binding)).toEqual(
        denial,
      );
    }
    const resealed = {
      ...input,
      submissions: replaceDraft({
        ...holderDraft,
        entries: [consent, { ...instrument, value: "Other" }],
      }),
    };
    const changed = verifyGrantInstrumentFields(resealed);
    assert(changed.success);
    expect(changed.binding).not.toBe(original.binding);
    expect(recheckGrantInstrumentFields(resealed, original.binding)).toEqual(
      denial,
    );
  });

  it("denies crossed and oversized protected rows before any opening", () => {
    const { run, submitted } = completed(kind);
    const input = inputsFor(run, submitted);
    const [first, second, third] = submitted;
    const approve = vi.fn(() => true);
    for (const submissions of [
      [first, second],
      [first, second, third, third],
      [first, second, second],
      [{ ...first, assignmentId: second.assignmentId }, second, third],
      [{ ...first, receiptId: second.receiptId }, second, third],
      [{ ...first, evidenceId: second.evidenceId }, second, third],
      [{ ...first, companyId: id(993) }, second, third],
      [{ ...first, keyVersion: first.keyVersion + 1 }, second, third],
      [
        first,
        second,
        {
          ...third,
          wrappedFields: {
            ...third.wrappedFields,
            ciphertext: "A".repeat(2 * standardEnteredFieldsLimitBytes),
          },
        },
      ],
    ]) {
      expect(
        verifyGrantInstrumentFields({ ...input, submissions }, approve),
      ).toEqual(denial);
    }
    expect(approve).not.toHaveBeenCalled();
    expect(
      verifyGrantInstrumentFields({
        ...input,
        submissions: [
          { ...first, wrappedFields: second.wrappedFields },
          second,
          third,
        ],
      }),
    ).toEqual(denial);
    const release = vi.fn(() => false);
    expect(verifyGrantInstrumentFields(input, release)).toEqual(denial);
    expect(release).toHaveBeenCalledOnce();
  });
});

it("hands only snapshotted grant drafts to one standard drawing", async () => {
  const { input, cancellation, clearance, keyVersion } =
    await standardDrawingFixture();
  try {
    const base = input.reviewInput;
    const {
      input: { link },
      selectedOrigin,
    } = grantFixture("pending-equity-grant");
    const { context, assignments, documents } = base.assignment;
    const sources = documents.map(({ documentId, documentVersionId }) => ({
      documentId,
      documentVersionId,
    }));
    const origin = {
      ...selectedOrigin,
      binding: {
        ...selectedOrigin.binding,
        scope: context,
        sources: { instrument: sources[0], corporateConsent: sources[1] },
      },
    };
    const { selected, authoritative } = link.coverage;
    const parties = selected.parties.map((party, index) => ({
      ...party,
      assignmentId: assignments[index].assignmentId,
      deliveryContactVersionId: assignments[index].contactVersionId,
    }));
    const linked = {
      ...base,
      linkInventory: {
        ...base.linkInventory,
        links: [{ kind: origin.kind, originId: id(146) }],
      },
      link: {
        ...origin,
        coverage: {
          selected: {
            ...selected,
            ...context,
            sources: selected.sources.map((source, index) => ({
              ...source,
              ...sources[index],
            })),
            parties,
          },
          authoritative: {
            ...authoritative,
            ...context,
            sources: authoritative.sources.map((source, index) => ({
              ...source,
              ...sources[index],
              companyId: context.companyId,
            })),
            parties: authoritative.parties.map((party, index) => ({
              ...party,
              ...parties[index],
              companyId: context.companyId,
              principalId: assignments[index].principalId,
              instrument: sources[0],
            })),
          },
        },
      },
    };
    const journal = grantJournalFixture(linked, origin);
    const submissions = journal.assignmentIds.map((assignmentId) => {
      const { signature } = journal.sign(assignmentId);
      const draft = input.submissions.find(
        ({ draft }) => draft.recipientId === assignmentId,
      );
      assert(draft);
      return protectedRow(signature, draft.draft, keyVersion);
    });

    const source = {
      normalized: input.normalized,
      review: input.review,
      signal: input.signal,
    };
    const proof = verifyGrantInstrumentFields(
      inputsFor(journal, submissions),
      () => {
        Object.assign(submissions[0].wrappedFields, { ciphertext: "AA" });
        return true;
      },
    );
    assert(proof.success);
    expect(createGrantSigningMarkDrawingJob({ ...proof }, source)).toEqual(
      denial,
    );
    journal.rows[0].event.evidenceId = id(994);
    submissions.length = 0;
    const drawing = createGrantSigningMarkDrawingJob(proof, source);
    assert(drawing.success);
    expect(createGrantSigningMarkDrawingJob(proof, source)).toEqual(denial);

    const approve = vi.fn(() => true);
    expect(await drawing.build({ clearance }, approve)).toMatchObject({
      success: true,
    });
    expect(approve.mock.calls).toHaveLength(1);
    expect(await drawing.build({ clearance }, approve)).toMatchObject({
      success: false,
      code: "processing_unavailable",
    });
  } finally {
    cancellation.revoke();
  }
});
