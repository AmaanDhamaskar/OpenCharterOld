// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual as same } from "node:util";
import {
  encodeStandardEnteredFields,
  prepareStandardSigningSubmission,
} from "../draft/standard-submission.ts";
import {
  openEnvelopePayload,
  type SealedEnvelopePayload,
} from "../envelope-payloads.ts";
import type { CommittedDraftConsent } from "../guest-proofs/draft-context.ts";
import {
  fixtureSession,
  guestCommitExecutor,
  guestCommitLogin,
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import { verifyRecipientJournalProgress } from "../recipient-journal-progress.ts";
import { selectSigningAddressEvidence } from "../signing-ingress.ts";
import {
  openSigningMetadata,
  sealSigningMetadata,
} from "../signing-metadata.ts";
import { bindVerdict } from "./isolated-document-release.ts";
import type { Options } from "./isolated-notice.ts";
import { readStandardSignatureHistory } from "./isolated-standard-signature-history.ts";
import type { SignaturePreview } from "./isolated-standard-signature-preview.ts";

type Consume = {
  operationId: string;
  requestId: string;
  predecessorOperationId: string | null;
  draftVersion: string | null;
};
type Current = {
  consent: CommittedDraftConsent;
  inputs: {
    review: { artifacts: { keyVersion: number | null }[] };
    storedReview: unknown;
    checkpoint: Awaited<ReturnType<Options["readJournal"]>>["anchor"];
    events: Awaited<ReturnType<Options["readJournal"]>>["entries"];
    history: unknown;
  };
};
type Reply = {
  status: "signed";
  operationId: string;
  receiptId: string;
  evidenceId: string;
  journal: Current["inputs"]["checkpoint"];
};
type CommitFixture = {
  options: Options;
  db: FixtureSession;
  argumentsFor: string;
  current: Current;
  pageSet: {
    version: string;
    sessionId: string;
    assignmentId: string;
    reviewRevisionId: string;
    reviewCommitment: string;
    expiresAt: number;
    journal: { count: number; head: string };
    slots: SignaturePreview["slots"];
  };
  draft: Parameters<typeof encodeStandardEnteredFields>[0];
  accessReleaseIds: string[];
  retiredReference: string | undefined;
  envelopeKey: Uint8Array;
  preview: SignaturePreview;
  presentation: ReturnType<SignaturePreview["present"]>;
  earlyRequest: { operationId: string; requestId: string };
  authorized: {
    command: "confirm-draft";
    draftVersion: string;
    deadline: number;
  };
  request: {
    operationId: string;
    requestId: string;
    responseExpiresAt: number;
    signal: AbortSignal;
  };
  consumption: (deadline: number, db: FixtureSession) => Promise<Consume>;
};

function digest(wrapper: SealedEnvelopePayload) {
  return createHash("sha256")
    .update([wrapper.nonce, wrapper.ciphertext, wrapper.tag].join(":"))
    .digest("hex");
}

function prepareProtectedSubmission(
  options: Options,
  current: Current,
  preview: SignaturePreview,
  presentation: ReturnType<SignaturePreview["present"]>,
  request: CommitFixture["request"],
  envelopeKey: Uint8Array,
  companyKey: Uint8Array,
  operationId = request.operationId,
) {
  const { companyId, envelopeId, reviewRevisionId, assignmentId } =
    options.scope;
  const { inputs, consent } = current;
  const consentRow = inputs.events[consent.eventSequence - 1];
  requireFixture(consentRow?.event.type === "consented");
  const live = Object.freeze({
    authority: preview.authority,
    operationId: request.operationId,
    flowId: options.flowId,
    verificationOperationId: options.verificationOperationId,
    disclosureOperationId: consent.disclosureOperationId,
    snapshot: {
      reviewInput: inputs.review,
      storedReview: inputs.storedReview,
      checkpoint: inputs.checkpoint,
      rows: inputs.events,
      history: inputs.history,
    },
    consent: {
      companyId,
      envelopeId,
      reviewRevisionId,
      reviewRevisionNumber: consent.reviewRevisionNumber,
      reviewCommitment: consent.reviewCommitment,
      mode: consent.mode,
      purpose: consent.purpose,
      assignmentId,
      signerPrincipalId: consent.signerPrincipalId,
      contactVersionId: consent.contactVersionId,
      flowId: consent.flowId,
      sessionId: consent.sessionId,
      verificationOperationId: consent.verificationOperationId,
      disclosureOperationId: consent.disclosureOperationId,
      operationId: consent.operationId,
      receiptId: consent.receiptId,
      evidenceId: consent.evidenceId,
      accepted: consent.accepted,
      consentVersion: consent.consentVersion,
      documents: consent.assignedDocuments,
      sequence: consent.eventSequence,
      previousDigest: consentRow.event.previousDigest,
      eventDigest: consent.eventDigest,
      occurredAt: consent.occurredAt,
    },
  });
  return prepareStandardSigningSubmission({
    lease: preview.lease,
    display: presentation.display,
    confirmation: Object.freeze({
      command: "confirm-signature",
      accepted: true,
      operationId,
      sessionId: consent.sessionId,
      consentReceiptId: consent.receiptId,
      draftVersion: preview.draftVersion,
      presentation: presentation.presentation,
    }),
    current: () => live,
    signal: request.signal,
    envelopeKey,
    companyKey,
    address: { transport: "direct", value: undefined },
  });
}

/** Bind a retired T239 presentation to its still-live lease and reject it. */
export function assertRetiredSignaturePresentation(
  options: Options,
  current: Current,
  preview: SignaturePreview,
  fixtureKey: Uint8Array,
) {
  const presentation = preview.present();
  const envelopeKey = Uint8Array.from(fixtureKey);
  const companyKey = new Uint8Array(32).fill(73);
  const request = {
    operationId: randomUUID(),
    requestId: randomUUID(),
    responseExpiresAt: preview.expiresAt,
    signal: new AbortController().signal,
  };
  try {
    presentation.retire();
    requireFixture(
      !prepareProtectedSubmission(
        options,
        current,
        preview,
        presentation,
        request,
        envelopeKey,
        companyKey,
      ).success,
    );
    return presentation.reference;
  } finally {
    envelopeKey.fill(0);
    companyKey.fill(0);
  }
}

/** Exercise the protected SQL boundary with a real T248 command and T231 read. */
export async function commitStandardSignature(fixture: CommitFixture) {
  const {
    options,
    db,
    argumentsFor,
    current,
    pageSet,
    draft,
    preview,
    presentation: presenting,
    authorized,
    request,
    earlyRequest,
  } = fixture;
  const deadline = request.responseExpiresAt;
  requireFixture(
    authorized.draftVersion === pageSet.version &&
      Date.now() < authorized.deadline &&
      pageSet.slots === presenting.slots &&
      pageSet.expiresAt === preview.expiresAt,
  );
  const { observer, scope } = options;
  const { companyId, envelopeId, reviewRevisionId, assignmentId } = scope;
  const { inputs, consent } = current;
  const progress = verifyRecipientJournalProgress(
    inputs.review,
    inputs.storedReview,
    inputs.checkpoint,
    inputs.events,
    inputs.history,
  );
  requireFixture(
    progress.success && progress.stage.stage === "individual-signing",
  );
  const pending = progress.pendingConsents.find(
    (item) => item.assignmentId === assignmentId,
  );
  requireFixture(
    progress.stage.eligibleAssignmentIds.includes(assignmentId) &&
      pending &&
      pending.sequence === consent.eventSequence &&
      pending.evidenceId === consent.evidenceId,
  );
  const { checkpoint } = progress;
  const keyVersion = inputs.review.artifacts[0]?.keyVersion;
  requireFixture(typeof keyVersion === "number" && keyVersion > 0);
  const fieldKeyVersion = keyVersion;
  const envelopeKey = Uint8Array.from(fixture.envelopeKey);
  const companyKey = new Uint8Array(32).fill(73);
  const encoded = encodeStandardEnteredFields(draft);
  requireFixture(encoded);
  const raw = encoded;
  const keyContext = {
    companyId,
    envelopeId,
    reviewRevisionId,
    mode: "standard",
  } as const;
  const finish = (
    prepared: object,
    display: object,
    consume: Consume,
    until: number,
  ) => `select opencharter_private.finish_signing_standard_signature(
    ${argumentsFor}, ${until}, ${values(consume)}::jsonb,
    ${values(display)}::jsonb, ${values(prepared)}::jsonb,
    current_setting('oc_fixture.release_verdict')::jsonb);`;
  const count = () =>
    observer.row<number>(`
      select to_jsonb(count(*)) from opencharter_private.signing_standard_signature_receipts
      where (company_id, envelope_id, review_revision_id) = (${values(companyId, envelopeId, reviewRevisionId)});
    `);

  async function start(
    writer: FixtureSession,
    prepared: Extract<
      ReturnType<typeof prepareStandardSigningSubmission>,
      { success: true }
    >,
    until = deadline,
  ) {
    await writer.tag("begin;", "BEGIN");
    const consume = await fixture.consumption(until, writer);
    requireFixture(
      consume.operationId === prepared.operationId &&
        consume.requestId === request.requestId &&
        consume.draftVersion === authorized.draftVersion,
    );
    const { evidenceId, enteredFields, addressEvidence } = prepared;
    const display = {
      reference: presenting.reference,
      operationId: request.operationId,
      requestId: request.requestId,
      confirmationOperationId: consume.predecessorOperationId,
      draftVersion: authorized.draftVersion,
      sessionId: pageSet.sessionId,
      assignmentId,
      reviewRevisionId,
      reviewCommitment: pageSet.reviewCommitment,
      expiresAt: pageSet.expiresAt,
      journal: pageSet.journal,
      slots: presenting.slots.map(({ pageDigests, ...slot }, index) => ({
        ...slot,
        accessReleaseId: fixture.accessReleaseIds[index],
        pageCount: pageDigests.length,
      })),
    };
    const verdict = {
      confirmation: {
        command: authorized.command,
        intent: "confirm-signature",
        operationId: consume.operationId,
        requestId: consume.requestId,
        predecessorOperationId: consume.predecessorOperationId,
        draftVersion: pageSet.version,
        sessionId: pageSet.sessionId,
        displayReference: display.reference,
      },
      stage: "individual-signing",
      eligibleAssignmentId: assignmentId,
      pendingConsent: { ...pending, receiptId: consent.receiptId },
      journal: checkpoint,
      consume,
      display,
      protected: {
        evidenceId,
        fieldKeyVersion,
        enteredFields: digest(enteredFields),
        addressEvidence: digest(addressEvidence),
      },
    };
    await bindVerdict(writer, verdict);
    return {
      display,
      consume,
      verdict,
      prepared,
      call: (
        ciphertext: object = prepared,
        presentation: object = display,
        consumption = consume,
      ) => finish(ciphertext, presentation, consumption, until),
    };
  }

  const waiter = fixtureSession(options.container, "signature_waiter", true);
  try {
    const prepare = (operationId = request.operationId) =>
      prepareProtectedSubmission(
        options,
        current,
        preview,
        presenting,
        request,
        envelopeKey,
        companyKey,
        operationId,
      );
    requireFixture(!prepare(earlyRequest.operationId).success);
    const prepared = prepare();
    requireFixture(
      prepared.success &&
        prepared.operationId === request.operationId &&
        prepared.consentReceiptId === consent.receiptId &&
        prepared.fieldKeyVersion === fieldKeyVersion &&
        !prepare().success,
    );
    const before = await count();
    await db.denied(
      "select * from opencharter_private.signing_standard_entered_fields;",
      "42501",
    );
    const rollback = await start(db, prepared);
    const earlyIdentity = {
      operationId: earlyRequest.operationId,
      requestId: earlyRequest.requestId,
    };
    await db.tag("savepoint early_request;", "SAVEPOINT");
    await db.denied(
      rollback.call(
        { ...prepared, operationId: earlyIdentity.operationId },
        { ...rollback.display, ...earlyIdentity },
        { ...rollback.consume, ...earlyIdentity },
      ),
      "42501",
    );
    await db.tag("rollback to early_request;", "ROLLBACK");
    await db.tag("savepoint crossed_request;", "SAVEPOINT");
    const crossedRequest = randomUUID();
    await db.denied(
      rollback.call(
        prepared,
        { ...rollback.display, requestId: crossedRequest },
        { ...rollback.consume, requestId: crossedRequest },
      ),
      "42501",
    );
    await db.tag("rollback to crossed_request;", "ROLLBACK");
    if (fixture.retiredReference) {
      await db.tag("savepoint retired_display;", "SAVEPOINT");
      await db.denied(
        rollback.call(prepared, {
          ...rollback.display,
          reference: fixture.retiredReference,
        }),
        "42501",
      );
      await db.tag("rollback to retired_display;", "ROLLBACK");
    }
    await db.tag("savepoint substituted;", "SAVEPOINT");
    await db.denied(
      rollback.call({
        ...rollback.prepared,
        addressEvidence: sealSigningMetadata(
          companyKey,
          {
            ...keyContext,
            resourceId: randomUUID(),
            assignmentId,
            purpose: "signing-evidence",
          },
          selectSigningAddressEvidence("direct", undefined),
        ),
      }),
      "42501",
    );
    await db.tag("rollback to substituted;", "ROLLBACK");
    const missing = {
      ...rollback.display,
      slots: rollback.display.slots.map((slot) => ({
        ...slot,
        pageCount: 0,
      })),
    };
    await db.tag("savepoint absent_pages;", "SAVEPOINT");
    await bindVerdict(db, { ...rollback.verdict, display: missing });
    await db.denied(rollback.call(rollback.prepared, missing), "42501");
    await db.tag("rollback to absent_pages;", "ROLLBACK");
    const crossed = {
      ...rollback.display,
      slots: rollback.display.slots.map((slot) => ({
        ...slot,
        accessReleaseId: slot.releaseIds[0],
      })),
    };
    await db.tag("savepoint crossed_release;", "SAVEPOINT");
    await bindVerdict(db, { ...rollback.verdict, display: crossed });
    await db.denied(rollback.call(rollback.prepared, crossed), "42501");
    await db.tag("rollback to crossed_release;", "ROLLBACK");
    await db.row<Reply>(rollback.call());
    if (options.signatureChecks) {
      await options.signatureChecks.raceRollback(() =>
        db.tag("rollback;", "ROLLBACK"),
      );
    } else {
      await db.denied("set constraints all immediate;", "42501");
      await db.tag("rollback;", "ROLLBACK");
    }
    requireFixture((await count()) === before);

    if (before === 0) {
      const short = Date.now() + 850;
      const late = await start(db, prepared, short);
      await db.row<Reply>(late.call());
      await pause(Math.max(0, short - Date.now()) + 20);
      await db.denied("commit;", "42501");
      requireFixture((await count()) === before);
    }

    const winner = await start(db, prepared);
    const loser = await start(waiter, prepared);
    const reply = await db.row<Reply>(winner.call());
    const denied = waiter.denied(loser.call(), "42501");
    try {
      let waiting = false;
      for (let attempt = 0; attempt < 50 && !waiting; attempt++) {
        waiting = await observer.row<boolean>(`
          select to_jsonb(exists (select from pg_stat_activity as a
            where a.application_name = 'signature_waiter'
              and cardinality(pg_blocking_pids(a.pid)) > 0));
        `);
        if (!waiting) await pause(10);
      }
      requireFixture(waiting && (await count()) === before);
      if (options.signatureChecks) {
        await options.signatureChecks.raceCommit(() =>
          db.tag("commit;", "COMMIT"),
        );
      } else {
        await db.tag("commit;", "COMMIT");
      }
    } finally {
      await denied;
    }
    await waiter.tag("rollback;", "ROLLBACK");
    const recover = (operationId: string) =>
      `select opencharter_private.recover_signing_standard_signature(
        ${argumentsFor}, ${Date.now() + 4000}, ${values(operationId)});`;
    requireFixture(
      same(await db.row<Reply>(recover(reply.operationId)), reply),
    );
    await db.denied(recover(earlyRequest.operationId), "42501");
    await db.denied(recover(randomUUID()), "42501");
    await db.denied(winner.call(), "42501");
    options.signatureChecks?.keepRecovery(async () => {
      const reader = fixtureSession(
        options.container,
        "serial_receipt_recovery",
        true,
      );
      const unqualified = fixtureSession(
        options.container,
        "serial_recovery_without_progress",
        true,
        false,
      );
      try {
        const statement = recover(reply.operationId);
        await unqualified.denied(statement, "42501");
        requireFixture(same(await reader.row<Reply>(statement), reply));
      } finally {
        await Promise.all([reader.close(), unqualified.close()]);
      }
    });

    const { anchor, entries } = await options.readJournal(observer);
    const history = await readStandardSignatureHistory(
      observer,
      scope,
      anchor.count,
    );
    const after = verifyRecipientJournalProgress(
      inputs.review,
      inputs.storedReview,
      anchor,
      entries,
      history,
    );
    requireFixture(
      after.success &&
        same(after.checkpoint, reply.journal) &&
        (await count()) === before + 1 &&
        after.signatures.length === before + 1 &&
        same(after.signatures.slice(0, -1), progress.signatures) &&
        !after.pendingConsents.some(
          (item) => item.assignmentId === assignmentId,
        ),
    );
    const pair = after.signatures.at(-1);
    requireFixture(
      pair?.assignmentId === assignmentId &&
        pair.signature.receiptId === reply.receiptId &&
        pair.signature.evidenceId === reply.evidenceId &&
        pair.consent.receiptId === consent.receiptId &&
        pair.consent.evidenceId === consent.evidenceId &&
        pair.consent.sequence === consent.eventSequence &&
        reply.journal.count === inputs.checkpoint.count + 1,
    );
    const expectedLink = options.signatureDrawing?.input.reviewInput.link;
    const director =
      expectedLink?.kind === "governance-consent"
        ? expectedLink.binding.directors.find(
            (item) => item.assignmentId === assignmentId,
          )
        : undefined;
    if (expectedLink?.kind === "governance-consent") requireFixture(director);
    requireFixture(
      !director ||
        director.deliveryContactVersionId === consent.contactVersionId,
    );
    const durable = await observer.row<SealedEnvelopePayload>(`
      select f.wrapped_fields
      from opencharter_private.signing_standard_signature_receipts r
      join opencharter_private.signing_standard_entered_fields f using (company_id, envelope_id, evidence_id)
      join opencharter_private.signing_address_evidence a
        on (a.company_id, a.evidence_id) = (r.company_id, r.evidence_id)
      join opencharter_private.signing_draft_transitions t
        on (t.company_id, t.flow_id, t.operation_id) = (r.company_id, r.flow_id, r.operation_id)
      where (r.company_id, r.receipt_id, r.login_role, r.execution_role, t.action, a.wrapped_address) =
        (${values(
          companyId,
          reply.receiptId,
          guestCommitLogin,
          guestCommitExecutor,
          "consume",
          winner.prepared.addressEvidence,
        )}::jsonb)
        and r.operation_id = ${values(request.operationId)}
        and r.request_id = ${values(request.requestId)}
        and r.display_reference = ${values(presenting.reference)}
        and r.draft_version = ${values(authorized.draftVersion)}
        and r.confirmation_operation_id = ${values(winner.consume.predecessorOperationId)}
        and r.contact_version_id = ${values(consent.contactVersionId)}
        and r.director_person_id is not distinct from ${values(director?.personId ?? null)}::uuid
        and r.director_contact_record_id is not distinct from ${values(director?.contactRecordId ?? null)}::uuid
        and r.director_contact_revision_id is not distinct from ${values(director?.contactRevisionId ?? null)}::uuid
        and r.director_evidence_version_id is not distinct from ${values(director?.evidenceVersionId ?? null)}::uuid
        and t.transaction_id = r.transaction_id and t.request_id = r.request_id
        and not exists (select from opencharter_private.signing_draft_issuances i
          where (i.company_id, i.flow_id) = (r.company_id, r.flow_id));
    `);
    const opened = openEnvelopePayload(
      envelopeKey,
      {
        ...keyContext,
        resourceId: reply.evidenceId,
        keyVersion: fieldKeyVersion,
        purpose: "entered-fields",
      },
      durable,
    );
    try {
      requireFixture(
        raw.equals(opened) &&
          same(
            openSigningMetadata(
              companyKey,
              {
                ...keyContext,
                resourceId: reply.evidenceId,
                assignmentId,
                purpose: "signing-evidence",
              },
              prepared.addressEvidence,
            ),
            {
              purpose: "signing-evidence",
              addressSource: "unavailable",
              ipAddress: null,
            },
          ),
      );
    } finally {
      opened.fill(0);
    }
  } finally {
    presenting.retire();
    raw.fill(0);
    envelopeKey.fill(0);
    companyKey.fill(0);
    await waiter.close();
  }
}
