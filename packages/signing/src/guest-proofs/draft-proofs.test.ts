// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DraftCommand } from "../guest-browser/draft-command.ts";
import {
  sessionCommandFixture,
  sessionCookie,
} from "../guest-browser/session-command.fixture.ts";
import {
  fixture,
  id,
  instant,
  storedReview,
} from "../review-commitment.fixture.ts";
import {
  digestSigningEvent,
  SIGNING_EVENT_GENESIS,
  type SigningEvent,
} from "../signing-events.ts";

const verifiedAt = Date.parse(instant);
const now = verifiedAt + 1_000;
const consentDeadline = now + 5_000;
const values = ["Test Signer", "TS", "2028-02-29", "Example", true];
const committed = {
  source: "original",
  commandTag: "COMMIT",
  readyStatus: "I",
};
const physical = {
  backendPid: 12,
  xid: "41",
  loginRole: "guest_fixture",
};

function requireResult<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected a synthetic result.");
  return value;
}

function utc(at: number) {
  return new Date(at).toISOString();
}

function setup(
  routing: "parallel" | "serial" = "parallel",
  mode: "standard" | "sealed" = "standard",
  purpose: "sign" | "view" = "sign",
  consentFor: "own" | "other" = "own",
) {
  const review = fixture(mode, purpose === "sign" ? "signing" : "secure-send");
  const { assignments, fields, documents } = review.assignment;
  const { plan } = review.assignment.review;
  if (routing === "serial") {
    assignments.forEach((assignment, index) => {
      assignment.routing = "serial";
      assignment.serialSlot = index + 1;
    });
    plan.routing = {
      kind: "serial",
      recipientIds: assignments.map(({ assignmentId }) => assignmentId),
    };
  }

  if (purpose === "sign") {
    const first = fields[0];
    const firstPlan = plan.fields[0];
    const kinds = ["initials", "date", "text", "checkbox"] as const;
    for (const [index, kind] of kinds.entries()) {
      const fieldId = id(700 + index);
      const x = 100 * (index + 1);
      fields.push({ ...first, fieldId, fieldSlot: index + 3, kind, x });
      plan.fields.push({
        ...firstPlan,
        id: fieldId,
        kind,
        rect: { ...firstPlan.rect, x },
      });
    }
  }

  const { companyId, envelopeId, reviewRevisionId, reviewRevisionNumber } =
    review.review;
  const { assignmentId, principalId, contactVersionId } = assignments[0];
  const browser = sessionCommandFixture(purpose, {
    companyId,
    envelopeId,
    reviewRevisionId,
    assignmentId,
    verifiedAt,
  });
  const { flowId, live, worker } = browser;
  const { slot, session, authorityExpiresAt } = live;
  const stored = storedReview(review);
  const commitment = Buffer.from(stored.reviewCommitment).toString("hex");
  const events: { event: SigningEvent; digest: string }[] = [];
  function append(type: SigningEvent["type"], recipient: string, at: number) {
    const event: SigningEvent = {
      version: 1,
      companyId,
      envelopeId,
      reviewRevisionId,
      sequence: events.length + 1,
      occurredAt: utc(at),
      type,
      principalKind: "recipient",
      principalId: recipient,
      sourceCommitment: commitment,
      evidenceId: id(800 + events.length),
      previousDigest: events.at(-1)?.digest ?? SIGNING_EVENT_GENESIS,
    };
    const digest = requireResult(digestSigningEvent(event));
    events.push({ event, digest });
    return { event, digest };
  }

  const verified = append("verified", assignmentId, verifiedAt);
  const initialJournal = { count: 1, head: verified.digest };
  const disclosureAt = verifiedAt + 100;
  const { expiresAt } = review.terms;
  const source = {
    locked: { checkedAt: disclosureAt, state: live, durable: browser.stored },
    review,
    storedReview: stored,
    history: { journalCount: 1, signatures: [] },
    access: { scope: browser.scope, expiresAt, checkedAt: utc(disclosureAt) },
  };
  const signal = new AbortController();
  const open = browser.broker.readGuestCommand(
    browser.request("open-notice"),
    disclosureAt,
  );
  if (open?.command !== "open-notice") {
    throw new Error("Expected a synthetic notice.");
  }
  const disclosureId = id(600);
  const heldNotice = requireResult(
    worker.notice.prepare(
      open.request,
      source,
      disclosureId,
      disclosureAt,
      now,
      signal.signal,
    ),
  );
  const receipt = {
    operationId: disclosureId,
    verifiers: heldNotice.verifiers,
  };
  const notice = requireResult(
    heldNotice.takeTransient(receipt, source, disclosureAt + 1),
  );
  const proof = notice.proofs.consent ?? browser.tab.commands["open-notice"];
  const consentRequest = { ...open.request, proof };

  const servicePrincipalId = id(604);
  const disclosure = {
    ...receipt,
    companyId,
    envelopeId,
    reviewRevisionId,
    reviewRevisionNumber,
    assignmentId,
    purpose,
    mode,
    commitment,
    expiresAt,
    policies: {
      disclosure: 1,
      accessLogging: 1,
      consent: review.terms.electronicConsentVersion,
      retention: review.terms.privateEvidenceRetentionVersion,
      retentionDays: review.retentionPolicy?.retentionDays ?? null,
    },
    flowId,
    sessionId: session.id,
    servicePrincipalId,
    transaction: physical,
    executionRole: "guest_notice_fixture",
    journal: initialJournal,
    workloadExpiresAt: authorityExpiresAt,
    authorityExpiresAt,
    sessionExpiresAt: session.expiresAt,
    responseExpiresAt: now,
    checkedAt: utc(disclosureAt),
    recordedAt: utc(disclosureAt + 1),
  };

  if (routing === "parallel" && purpose === "sign" && consentFor === "own") {
    append("consented", assignments[1].assignmentId, verifiedAt + 150);
  }
  const consented = append(
    "consented",
    consentFor === "own" ? assignmentId : assignments[1].assignmentId,
    verifiedAt + 200,
  );
  const consent = {
    companyId,
    envelopeId,
    reviewRevisionId,
    reviewRevisionNumber,
    mode,
    purpose: "signing",
    reviewCommitment: commitment,
    reviewExpiresAt: expiresAt,
    assignmentId,
    signerPrincipalId: principalId,
    contactVersionId,
    flowId,
    sessionId: session.id,
    verificationOperationId: slot.operationId,
    disclosureOperationId: disclosureId,
    operationId: id(602),
    receiptId: id(603),
    accepted: true,
    consentVersion: 1,
    assignedDocuments: documents.map(({ documentId, documentVersionId }) => ({
      documentId,
      documentVersionId,
      access: "preview-and-download",
    })),
    evidenceId: consented.event.evidenceId,
    eventSequence: consented.event.sequence,
    eventDigest: consented.digest,
    occurredAt: consented.event.occurredAt,
    deadline: consentDeadline,
    servicePrincipalId,
    transaction: { ...physical, xid: "42" },
  };
  const ack = {
    ...committed,
    transaction: consent.transaction,
    operationId: consent.operationId,
    receiptId: consent.receiptId,
    occurredAt: consent.occurredAt,
  };
  function current(at = now, checkedDraft: unknown = null) {
    return {
      locked: { ...source.locked, checkedAt: at },
      checkedAt: utc(at),
      workloadExpiresAt: authorityExpiresAt,
      inputs: {
        review,
        storedReview: stored,
        events: events.slice(),
        history: { journalCount: events.length, signatures: [] },
        checkpoint: {
          companyId,
          envelopeId,
          count: events.length,
          head: requireResult(events.at(-1)).digest,
        },
      },
      disclosure,
      consent,
      checkedDraft,
    };
  }

  function checkedPreview(version: string, entries = values) {
    const { count, head } = current().inputs.checkpoint;
    return {
      version,
      sessionId: session.id,
      assignmentId,
      reviewRevisionId,
      reviewCommitment: commitment,
      expiresAt: now + 9_000,
      journal: { count, head },
      values: entries,
      slots: review.artifacts
        .filter(({ artifactPurpose }) => artifactPurpose === "normalized-pdf")
        .map(
          ({
            documentSlot,
            documentId,
            documentVersionId,
            resourceId,
            ciphertextVersionId,
          }) => ({
            documentSlot,
            documentId,
            documentVersionId,
            resourceId,
            ciphertextVersionId,
            releaseIds: [randomUUID(), randomUUID()],
            pageDigests: Array.from(
              { length: documents[documentSlot - 1].pageCount },
              () => "a".repeat(64),
            ),
          }),
        ),
    };
  }

  let xid = 42;
  function issuance(at = now) {
    return {
      operationId: randomUUID(),
      requestId: randomUUID(),
      transaction: { ...physical, xid: String(++xid) },
      responseExpiresAt: at + 2_000,
    };
  }

  function observation(command: DraftCommand, proof: string, raw: string) {
    const request = browser.request("open-notice", raw);
    request.path = "/signing/guest/" + command;
    request.headers["x-opencharter-csrf"] = [proof];
    return request;
  }

  function admit(command: DraftCommand, proof: string, entries = values) {
    const body =
      command === "field-plan"
        ? { flowId }
        : command === "submit-draft"
          ? { flowId, values: entries }
          : { flowId, confirmed: true };
    return browser.broker.readGuestCommand(
      observation(command, proof, JSON.stringify(body)),
      now,
    );
  }

  function start() {
    return worker.draft.preparePlan(
      consentRequest,
      ack,
      current(),
      issuance(),
      now,
      signal.signal,
    );
  }
  function planRequest() {
    const held = requireResult(start());
    const next = requireResult(
      held.takeTransient({ ...committed, token: held.durable }, current(), now),
    );
    const authorized = worker.draft.authorize(
      admit("field-plan", next.proof),
      current(),
      held.durable,
      now,
      signal.signal,
    );
    if (authorized?.command !== "field-plan") {
      throw new Error("Expected authorized synthetic field plan.");
    }
    return { held, next, authorized };
  }
  function submitRequest() {
    const plan = planRequest();
    const held = requireResult(
      plan.authorized.prepareNext(current(), issuance(), now),
    );
    const next = requireResult(
      held.takeTransient({ ...committed, token: held.durable }, current(), now),
    );
    return { held, next };
  }
  function confirmRequest() {
    const { held, next } = submitRequest();
    const submitted = worker.draft.authorize(
      admit(next.command, next.proof),
      current(),
      held.durable,
      now,
      signal.signal,
    );
    if (submitted?.command !== "submit-draft" || !submitted.draftVersion) {
      throw new Error("Expected authorized synthetic draft.");
    }
    const preview = checkedPreview(submitted.draftVersion);
    const previewCurrent = current(now, preview);
    const confirm = requireResult(
      submitted.prepareNext(previewCurrent, issuance(), now),
    );
    const confirmation = requireResult(
      confirm.takeTransient(
        { ...committed, token: confirm.durable },
        previewCurrent,
        now,
      ),
    );
    return { submitted, confirm, confirmation, preview };
  }

  return {
    browser,
    signal,
    ack,
    consentRequest,
    current,
    issuance,
    observation,
    admit,
    start,
    planRequest,
    submitRequest,
    confirmRequest,
  };
}

beforeEach(() => {
  vi.stubEnv(
    "APP_SIGNING_GUEST_LANDING_KEY",
    Buffer.alloc(32, 1).toString("base64"),
  );
  vi.stubEnv(
    "APP_SIGNING_GUEST_PROOF_KEY",
    Buffer.alloc(32, 2).toString("base64"),
  );
  vi.stubEnv("APP_SIGNING_GUEST_KEY", Buffer.alloc(32, 3).toString("base64"));
});
afterEach(() => vi.unstubAllEnvs());

describe("verified standard draft requests", () => {
  it.each(["serial", "parallel"] as const)(
    "checks assigned fields, distinct proofs and confirmation in %s routing",
    (routing) => {
      const f = setup(routing);
      const { draft } = f.browser.worker;
      const plan = f.planRequest();
      expect(plan.authorized.fields).toEqual([
        [1, 1, "signature", 0, 0, 70, 70],
        [1, 1, "initials", 100, 0, 70, 70],
        [1, 1, "date", 200, 0, 70, 70],
        [1, 1, "text", 300, 0, 70, 70],
        [1, 1, "checkbox", 400, 0, 70, 70],
      ]);
      expect(
        draft.authorize(
          f.admit("submit-draft", plan.next.proof),
          f.current(),
          plan.held.durable,
          now,
          f.signal.signal,
        ),
      ).toBeUndefined();

      const { confirm, confirmation, preview, submitted } = f.confirmRequest();
      const request = f.admit("confirm-draft", confirmation.proof);
      expect(submitted.draft?.entries.map(({ value }) => value)).toEqual(
        values,
      );
      const authorized = draft.authorize(
        request,
        f.current(now, preview),
        confirm.durable,
        now,
        f.signal.signal,
      );
      expect(authorized?.command).toBe("confirm-draft");
      expect(
        draft.authorize(
          request,
          f.current(now, preview),
          confirm.durable,
          now,
          f.signal.signal,
        ),
      ).toBeUndefined();
    },
  );

  it("requires the signer's current consent and original disclosure", () => {
    const other = setup("parallel", "standard", "sign", "other");
    expect(other.start()).toBeUndefined();
    expect(setup("parallel", "standard", "view").start()).toBeUndefined();
    expect(setup("parallel", "sealed").start()).toBeUndefined();
    const f = setup();
    const { draft } = f.browser.worker;
    const source = f.current();
    for (const current of [
      { ...source, consent: null },
      { ...source, consent: { ...source.consent, evidenceId: id(999) } },
      {
        ...source,
        consent: {
          ...source.consent,
          occurredAt: source.consent.occurredAt.replace("Z", "000Z"),
        },
      },
      { ...source, consent: { ...source.consent, sessionId: id(999) } },
      { ...source, disclosure: { ...source.disclosure, operationId: id(999) } },
      {
        ...source,
        inputs: { ...source.inputs, events: source.inputs.events.slice(0, 1) },
      },
    ]) {
      expect(
        draft.preparePlan(
          f.consentRequest,
          f.ack,
          current,
          f.issuance(),
          now,
          f.signal.signal,
        ),
      ).toBeUndefined();
    }

    const held = requireResult(f.start());
    const { proof } = requireResult(
      held.takeTransient(
        { ...committed, token: held.durable },
        f.current(),
        now,
      ),
    );
    const body = JSON.stringify({ flowId: f.browser.flowId });
    const first = f.observation("field-plan", proof, body);
    const crossed = {
      ...first,
      headers: {
        ...first.headers,
        cookie: [sessionCookie(f.browser.flowId, setup().browser.credential)],
      },
    };
    expect(
      draft.authorize(
        f.browser.broker.readGuestCommand(crossed, now),
        source,
        held.durable,
        now,
        f.signal.signal,
      ),
    ).toBeUndefined();
  });

  it("rejects invalid values and any old draft or changed page scope", () => {
    const f = setup();
    const { draft } = f.browser.worker;
    const submit = f.submitRequest();
    for (const entries of [
      values.slice(1),
      [true, ...values.slice(1)],
      ["  ", ...values.slice(1)],
      ["\u200b", ...values.slice(1)],
      ["X".repeat(129), ...values.slice(1)],
      [values[0], "X".repeat(17), ...values.slice(2)],
      [values[0], values[1], "2027-02-29", "Example", true],
      [...values.slice(0, 4), "false"],
    ]) {
      expect(
        draft.authorize(
          f.admit("submit-draft", submit.next.proof, entries),
          f.current(),
          submit.held.durable,
          now,
          f.signal.signal,
        ),
      ).toBeUndefined();
    }

    const { confirmation, confirm, preview } = f.confirmRequest();
    const replacements = [
      { ...preview, version: randomUUID() },
      { ...preview, assignmentId: id(999) },
      { ...preview, slots: preview.slots.slice().reverse() },
      { ...preview, slots: preview.slots.slice(0, 1) },
      {
        ...preview,
        slots: preview.slots.map((slot) => ({
          ...slot,
          pageDigests: slot.pageDigests.map(() => "b".repeat(64)),
        })),
      },
      { ...preview, values: ["Edited", ...values.slice(1)] },
      { ...preview, expiresAt: now },
    ];
    for (const revised of replacements) {
      expect(
        draft.authorize(
          f.admit("confirm-draft", confirmation.proof),
          f.current(now, revised),
          confirm.durable,
          now,
          f.signal.signal,
        ),
      ).toBeUndefined();
    }
  });

  it("drops custody on a crossed commit, deadline, or cancellation", () => {
    const f = setup();
    const held = requireResult(f.start());
    const result = { ...committed, token: held.durable };
    expect(
      held.takeTransient(
        { ...result, token: { ...result.token, requestId: randomUUID() } },
        f.current(),
        now,
      ),
    ).toBeUndefined();
    expect(held.takeTransient(result, f.current(), now)).toBeUndefined();

    const late = requireResult(f.start());
    const deadline = late.durable.responseExpiresAt;
    expect(
      late.takeTransient(
        { ...committed, token: late.durable },
        f.current(deadline),
        deadline,
      ),
    ).toBeUndefined();

    const canceled = requireResult(f.start());
    f.signal.abort();
    expect(
      canceled.takeTransient(
        { ...committed, token: canceled.durable },
        f.current(),
        now,
      ),
    ).toBeUndefined();
    expect(f.start()).toBeUndefined();
  });
});
