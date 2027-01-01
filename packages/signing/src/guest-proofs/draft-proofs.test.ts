// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { TextEncoder } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDraftDisplay } from "../draft/preview-display.ts";
import type { DraftCommand } from "../guest-browser/draft-command.ts";
import {
  origin,
  sessionCommandFixture,
  sessionCookie,
} from "../guest-browser/session-command.fixture.ts";
import type { ConsentAdapter } from "../guest-verification/consent-contracts.ts";
import { loadGuestConsentWorker } from "../guest-verification/consent-worker.ts";
import type { DraftPreviewRenderer } from "../guest-verification/draft-worker-preview.ts";
import { readDraftProjection } from "../draft/presentation-projection.ts";
import { loadGuestDraftWorker } from "../guest-verification/draft-worker.ts";
import type {
  DraftIssuanceAdapter,
  DraftIssuanceVerdict,
} from "../guest-verification/field-plan-contracts.ts";
import type { FieldPlanWriter } from "../guest-verification/field-plan-response.ts";
import type { SignatureAdapter } from "../guest-verification/signature-transaction.ts";
import { loadGuestFieldPlanWorker } from "../guest-verification/field-plan-worker.ts";
import { readGuestNotice } from "../guest-notice.ts";
import { custodyWindow } from "../guest-redemption/contracts.ts";
import { createPdfDrawingCancellation } from "../pdf/job-cancellation.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import { writer } from "../pdf/signing-mark-preview.fixture.ts";
import { standardDrawingFixture } from "../pdf/standard-signing-mark-drawing.fixture.ts";
import { createStandardSigningPreviewDraft } from "../pdf/standard-signing-preview-authority.ts";
import {
  readStagedStandardSigningPreviewSet,
  stageStandardSigningPreviewSet,
} from "../pdf/standard-signing-preview-set.ts";
import {
  budget,
  observe,
  wholeSetPixels,
} from "../pdf/standard-signing-set.fixture.ts";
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
import { readDraftContext } from "./draft-context.ts";

const verifiedAt = Date.parse(instant);
const now = verifiedAt + 1_000;
const consentDeadline = now + 5_000;
const values = ["Test Signer", "TS", "2028-02-29", "Example", true];
const committed = {
  source: "original",
  commandTag: "COMMIT",
  readyStatus: "I",
};
type Drawing = Awaited<ReturnType<typeof standardDrawingFixture>>;
type ConsentWorker = ReturnType<typeof loadGuestConsentWorker>;
type Exchange = Parameters<NonNullable<Parameters<ConsentWorker>[2]>>[0];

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
  drawing?: Drawing,
) {
  const template = fixture(
    mode,
    purpose === "sign" ? "signing" : "secure-send",
  );
  const { assignments: planned, fields } = template.assignment;
  const { plan } = template.assignment.review;
  if (routing === "serial") {
    planned.forEach((assignment, index) => {
      assignment.routing = "serial";
      assignment.serialSlot = index + 1;
    });
    plan.routing = {
      kind: "serial",
      recipientIds: planned.map(({ assignmentId }) => assignmentId),
    };
  }

  if (purpose === "sign" && !drawing) {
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

  const review = drawing?.input.reviewInput ?? template;
  const { assignments } = review.assignment;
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
  const stored = drawing?.input.storedReview ?? storedReview(template);
  const commitment = Buffer.from(stored.reviewCommitment).toString("hex");
  const events: { event: SigningEvent; digest: string }[] = [];
  function append(
    type: SigningEvent["type"],
    recipient: string,
    at: number,
    evidenceId = id(800 + events.length),
  ) {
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
      evidenceId,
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
  const assignedDocuments = requireResult(
    readGuestNotice(review, stored, source.history, source.access),
  ).assignedDocuments;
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

  if (routing === "parallel" && purpose === "sign") {
    append("consented", assignments[1].assignmentId, verifiedAt + 150);
  }

  const signer = {
    assignmentId,
    signerPrincipalId: principalId,
    contactVersionId,
    verificationOperationId: slot.operationId,
  };
  const executionRole = "guest_consent_fixture";
  const consentTransaction = { ...physical, xid: "42" };
  const selection = { command: "consent", version: 1, accepted: true } as const;
  let clock = now;
  let consent: Record<string, unknown> | undefined;

  function inputs() {
    return {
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
    };
  }

  const adapter: ConsentAdapter = {
    async runLocked(selector, use, guard) {
      const { checkpoint: journal } = inputs();
      const event: SigningEvent = {
        ...verified.event,
        sequence: journal.count + 1,
        occurredAt: utc(clock),
        type: "consented",
        evidenceId: id(850),
        previousDigest: journal.head,
      };
      const digest = requireResult(digestSigningEvent(event));
      const result = {
        status: "recorded",
        operationId: selector.operationId,
        receiptId: id(603),
        evidenceId: event.evidenceId,
        occurredAt: event.occurredAt,
        journal: { ...journal, count: event.sequence, head: digest },
      };
      await use(consentTransaction, {
        async prepare() {
          return {
            locked: { ...source.locked, checkedAt: clock },
            access: { ...source.access, checkedAt: utc(clock) },
            receipt,
            review: {
              companyId,
              envelopeId,
              reviewRevisionId,
              reviewRevisionNumber,
              assignmentId,
              attemptId: null,
              purpose,
              mode,
              commitment,
              expiresAt,
              policies: disclosure.policies,
              documents: assignedDocuments,
            },
            journal,
            signer,
            selection: { ...selection, documents: assignedDocuments },
            proofCheck: {
              ...consentTransaction,
              stage: "verified",
              command: selection.command,
              operationId: selector.operationId,
              companyId,
              flowId,
              sessionId: session.id,
              principal: servicePrincipalId,
              executionRole,
              workloadExpiresAt: selector.workloadExpiresAt,
              requestExpiresAt: selector.requestExpiresAt,
              checkedAt: utc(clock),
              projection: "a".repeat(64),
            },
          };
        },
        async readAuthorization() {
          return { disclosure, review: inputs() };
        },
        async finish(_verdict, beforeSubmit) {
          beforeSubmit();
          return result;
        },
      });
      guard.beforeCommit();
      events.push({ event, digest });
      consent = {
        companyId,
        envelopeId,
        reviewRevisionId,
        reviewRevisionNumber,
        mode,
        purpose: "signing",
        reviewCommitment: commitment,
        reviewExpiresAt: expiresAt,
        ...signer,
        flowId,
        sessionId: session.id,
        disclosureOperationId: disclosureId,
        operationId: result.operationId,
        receiptId: result.receiptId,
        accepted: true,
        consentVersion: 1,
        assignedDocuments,
        evidenceId: event.evidenceId,
        eventSequence: event.sequence,
        eventDigest: digest,
        occurredAt: event.occurredAt,
        deadline: consentDeadline,
        servicePrincipalId,
        transaction: consentTransaction,
      };
      return {
        ...committed,
        selector,
        transaction: consentTransaction,
        result,
      };
    },
  };
  const configuration = {
    companyId,
    origin,
    servicePrincipalId,
    workloadExpiresAt: authorityExpiresAt,
    credentialKeyVersion: 1,
    proofKeyGeneration: 1,
    loginRole: physical.loginRole,
    executionRole,
  };
  const respond = loadGuestConsentWorker(configuration, adapter);

  function consentHandoff() {
    const body = JSON.stringify({ flowId, version: 1, accepted: true });
    const observation = browser.request("open-notice", body);
    observation.path = "/signing/guest/consent";
    observation.headers["x-opencharter-csrf"] = [proof];
    return browser.broker.readGuestCommand(observation, now);
  }

  function options(requestExpiresAt = consentDeadline) {
    return { trustedNow: () => clock, requestExpiresAt, signal: signal.signal };
  }

  async function exchange<T>(use: (reply: Exchange) => T | Promise<T>) {
    const continuation: { work?: Promise<T> } = {};
    const response = await respond(consentHandoff(), options(), (reply) => {
      const result = Promise.resolve().then(() => use(reply));
      continuation.work = result;
      return result.then(() => undefined);
    });
    return { response, result: await continuation.work };
  }

  function current(at = now, checkedDraft: unknown = null) {
    return {
      locked: { ...source.locked, checkedAt: at },
      checkedAt: utc(at),
      workloadExpiresAt: authorityExpiresAt,
      inputs: inputs(),
      disclosure,
      consent: requireResult(consent),
      checkedDraft,
    };
  }

  let xid = 42;
  function issuance(at = now, requestId: string = randomUUID()) {
    return {
      operationId: randomUUID(),
      requestId,
      transaction: { ...physical, xid: String(++xid) },
      responseExpiresAt: at + 2_000,
    };
  }

  function requestFrame(at = now, owner = signal.signal) {
    return { responseExpiresAt: at + 2_000, signal: owner };
  }

  function nextIssuance(reply: {
    requestId: string;
    responseExpiresAt: number;
  }) {
    return { ...issuance(), ...reply };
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

  function start(
    reply: Exchange,
    source: unknown = current(),
    next = issuance(now, reply.requestId),
  ) {
    return worker.draft.preparePlan(reply.handoff, source, next);
  }

  function planRequest(reply: Exchange, request = requestFrame()) {
    const held = requireResult(start(reply));
    const next = requireResult(
      held.takeTransient({ ...committed, token: held.durable }, current(), now),
    );
    const authorized = worker.draft.authorize(
      admit("field-plan", next.proof),
      current(),
      held.durable,
      now,
      request,
    );
    if (authorized?.command !== "field-plan") {
      throw new Error("Expected authorized synthetic field plan.");
    }
    return { held, next, authorized };
  }

  function submitRequest(plan: ReturnType<typeof planRequest>) {
    const held = requireResult(
      plan.authorized.prepareNext(
        current(),
        nextIssuance(plan.authorized.reply),
        now,
      ),
    );
    const next = requireResult(
      held.takeTransient({ ...committed, token: held.durable }, current(), now),
    );
    return { held, next };
  }

  function submit(
    { held, next }: ReturnType<typeof submitRequest>,
    entries = values,
    request = requestFrame(),
  ) {
    const submitted = worker.draft.authorize(
      admit(next.command, next.proof, entries),
      current(),
      held.durable,
      now,
      request,
    );
    if (
      submitted?.command !== "submit-draft" ||
      !submitted.draft ||
      !submitted.draftVersion
    ) {
      throw new Error("Expected authorized synthetic draft.");
    }
    return {
      ...submitted,
      draft: submitted.draft,
      version: submitted.draftVersion,
    };
  }

  return {
    browser,
    signal,
    append,
    configuration,
    consentAdapter: adapter,
    consentHandoff,
    options,
    exchange,
    current,
    issuance,
    requestFrame,
    nextIssuance,
    observation,
    admit,
    start,
    planRequest,
    submitRequest,
    submit,
    setClock(at: number) {
      clock = at;
    },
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

function previewFixture(
  drawing: Drawing,
  f: ReturnType<typeof setup>,
  submission: ReturnType<ReturnType<typeof setup>["submit"]>["draft"],
) {
  const current = f.current();
  const { inputs, locked } = current;
  const { session, slot } = locked.state;
  const { companyId, envelopeId, reviewRevisionId, assignmentId } =
    slot.source.challenge.scope;
  const { principalId, contactVersionId } =
    drawing.input.reviewInput.assignment.assignments[0];
  const reviewCommitment = Buffer.from(
    drawing.input.storedReview.reviewCommitment,
  ).toString("hex");
  const { count, head } = inputs.checkpoint;
  const startedAt = performance.now();
  const firstReleaseDeadline = startedAt + 12_000;
  const authority = Object.freeze({
    companyId,
    envelopeId,
    reviewRevisionId,
    reviewCommitment,
    role: "signer" as const,
    sessionId: session.id,
    assignmentId,
    principalId,
    contactVersionId,
    journalHead: head,
    journalCount: count,
    deadline: startedAt + 15_000,
  });
  const snapshot = {
    reviewInput: inputs.review,
    storedReview: inputs.storedReview,
    checkpoint: inputs.checkpoint,
    rows: inputs.events,
    history: inputs.history,
  };
  const draft = requireResult(
    createStandardSigningPreviewDraft(authority, snapshot),
  );
  let currentVersion = requireResult(draft.replace(submission));
  const runtime = Object.freeze({});
  type Options = Parameters<typeof stageStandardSigningPreviewSet>[1];
  type Lease = Parameters<
    Parameters<typeof readStagedStandardSigningPreviewSet>[2]
  >[0];

  function readPreview(lease: Lease, version: string, releases: number[]) {
    const slots = lease.display.scope();
    if (!slots) return undefined;
    const deadline = Math.min(authority.deadline, ...releases);
    return {
      version,
      sessionId: session.id,
      assignmentId,
      reviewRevisionId,
      reviewCommitment,
      expiresAt: now + Math.floor(deadline - startedAt),
      journal: { count, head },
      values: submission.entries.map(({ value }) => value),
      slots,
    };
  }

  async function withPreview(
    version: string,
    use: (
      preview: NonNullable<ReturnType<typeof readPreview>>,
      lease: Lease,
    ) => void,
  ) {
    const releases: number[] = [];
    const options = {
      authority,
      snapshot,
      runtime,
      draftVersion: currentVersion,
      owner: createPdfDrawingCancellation().signal,
      current: () => ({ authority, runtime, draftVersion: currentVersion }),
      async authorizeRelease(request) {
        const { slot } = drawing.loadPreviewSlot(request.expected.documentSlot);
        const expiresAt =
          request.phase === "readback" &&
          request.scope === "preview" &&
          request.target.documentSlot === 1
            ? firstReleaseDeadline
            : request.deadline;
        releases.push(expiresAt);
        return {
          id: randomUUID(),
          request,
          slot,
          sessionId: authority.sessionId,
          assignmentId: authority.assignmentId,
          reviewCommitment,
          journalHead: head,
          phase: request.phase,
          scope: request.scope,
          targetDocumentSlot: request.target.documentSlot,
          expiresAt,
        };
      },
      async loadRelease({ slot }) {
        const { frame, key } = drawing.loadPreviewSlot(slot.documentSlot);
        return { frame, key };
      },
      clearance: drawing.clearance.render,
      async render(request) {
        return observe(request, { omitSecondDirector: true }).observation;
      },
      shutdownResource: async () => undefined,
      budget,
      remainingClearanceBytes: 4 * pdfProcessingLimits.bytesPerSet,
      remainingRenderPages: 18,
      remainingPixels: 14 * wholeSetPixels,
      reservedProcessBytes: 128 * 1024 * 1024,
    } satisfies Options;
    const result = await stageStandardSigningPreviewSet(writer, options);
    if (!result.success) {
      throw new Error("Synthetic preview failed: " + result.code);
    }
    let failure: unknown;
    const consumed = await readStagedStandardSigningPreviewSet(
      result,
      options,
      (lease) => {
        try {
          use(requireResult(readPreview(lease, version, releases)), lease);
        } catch (error) {
          failure = error;
        }
      },
    );
    if (failure) throw failure;
    return consumed;
  }

  return {
    withPreview,
    expiresAt: now + Math.floor(firstReleaseDeadline - startedAt),
    replace(value: unknown) {
      currentVersion = requireResult(draft.replace(value));
    },
  };
}

describe("verified standard draft requests", () => {
  it.each(["serial", "parallel"] as const)(
    "checks assigned fields and distinct proofs in %s routing",
    async (routing) => {
      const f = setup(routing);
      const { draft } = f.browser.worker;
      const { response } = await f.exchange((reply) => {
        const plan = f.planRequest(reply);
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
            f.requestFrame(),
          ),
        ).toBeUndefined();
        const { entries } = f.submit(f.submitRequest(plan)).draft;
        expect(entries.map(({ value }) => value)).toEqual(values);
      });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('{"status":"recorded"}');
    },
  );

  it("spends one capability from the admitted consent reply", async () => {
    const f = setup();
    const { response, result } = await f.exchange((reply) => {
      expect(
        f.browser.worker.draft.preparePlan({}, f.current(), f.issuance()),
      ).toBeUndefined();
      const held = requireResult(f.start(reply));
      expect(held.durable.requestId).toBe(reply.requestId);
      expect(f.start(reply)).toBeUndefined();
      return held;
    });
    expect(response.status).toBe(200);
    const held = requireResult(result);
    expect(
      held.takeTransient(
        { ...committed, token: held.durable },
        f.current(),
        now,
      ),
    ).toBeUndefined();
  });

  it("denies a crossed consent exchange or request ID", async () => {
    const f = setup();
    const other = setup();
    const { response } = await f.exchange(async (reply) => {
      const crossed = await other.exchange((otherReply) => {
        expect(
          f.start(reply, f.current(), f.issuance(now, otherReply.requestId)),
        ).toBeUndefined();
        expect(f.start(reply)).toBeUndefined();
        expect(f.start(otherReply)).toBeUndefined();
        expect(other.start(otherReply)).toBeUndefined();
      });
      expect(crossed.response.status).toBe(200);
    });
    expect(response.status).toBe(200);
  });

  it("denies bootstrap for viewers and sealed signers", async () => {
    const continuation = vi.fn();
    const viewer = await setup("parallel", "standard", "view").exchange(
      continuation,
    );
    const sealed = await setup("parallel", "sealed").exchange(continuation);
    expect(viewer.response.status).toBe(400);
    expect(sealed.response.status).toBe(200);
    expect(continuation).not.toHaveBeenCalled();
  });

  it("requires current consent, original disclosure and session", async () => {
    const f = setup();
    const { draft } = f.browser.worker;
    const { response } = await f.exchange((reply) => {
      const source = f.current();
      const plan = f.planRequest(reply);
      const consent = source.consent;
      const previous = requireResult(source.inputs.events.at(-2));
      const count = source.inputs.events.length - 1;
      const withoutOwnConsent = {
        ...source.inputs,
        events: source.inputs.events.slice(0, count),
        history: { journalCount: count, signatures: [] },
        checkpoint: {
          ...source.inputs.checkpoint,
          count,
          head: previous.digest,
        },
      };
      expect(readDraftContext(source, now)).toBeDefined();
      for (const current of [
        { ...source, consent: null },
        { ...source, consent: { ...consent, evidenceId: id(999) } },
        {
          ...source,
          consent: { ...consent, occurredAt: utc(now).replace("Z", "000Z") },
        },
        { ...source, consent: { ...consent, sessionId: id(999) } },
        {
          ...source,
          disclosure: { ...source.disclosure, operationId: id(999) },
        },
        { ...source, inputs: withoutOwnConsent },
      ]) {
        expect(
          draft.authorize(
            f.admit("field-plan", plan.next.proof),
            current,
            plan.held.durable,
            now,
            f.requestFrame(),
          ),
        ).toBeUndefined();
      }

      const body = JSON.stringify({ flowId: f.browser.flowId });
      const first = f.observation("field-plan", plan.next.proof, body);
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
          plan.held.durable,
          now,
          f.requestFrame(),
        ),
      ).toBeUndefined();
    });
    expect(response.status).toBe(200);
  });

  it("requires the same login and separate transactions", async () => {
    const f = setup();
    const { response } = await f.exchange(() => {
      const current = f.current();
      expect(readDraftContext(current, now)).toBeDefined();
      for (const transaction of [
        { ...physical, xid: "42", loginRole: "other_guest_fixture" },
        { ...physical, backendPid: 99 },
      ]) {
        expect(
          readDraftContext(
            { ...current, consent: { ...current.consent, transaction } },
            now,
          ),
        ).toBeUndefined();
      }
    });
    expect(response.status).toBe(200);
  });

  it("rejects invalid values", async () => {
    const f = setup();
    const { draft } = f.browser.worker;
    const { response } = await f.exchange((reply) => {
      const submit = f.submitRequest(f.planRequest(reply));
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
            f.requestFrame(),
          ),
        ).toBeUndefined();
      }
    });
    expect(response.status).toBe(200);
  });

  it.each(["serial", "parallel"] as const)(
    "confirms the exact T238 preview and retires restored values in %s routing",
    async (routing) => {
      const drawing = await standardDrawingFixture({
        routing,
        reverse: routing === "serial",
        expiresAt: "2099-01-01T00:00:00.000000Z",
      });
      const f = setup(routing, "standard", "sign", drawing);
      const { draft } = f.browser.worker;
      const values = drawing.input.submissions[0].draft.entries.map(
        ({ value }) => value,
      );
      const { result } = await f.exchange((reply) =>
        f.submit(f.submitRequest(f.planRequest(reply)), values),
      );
      const submitted = requireResult(result);
      const checked = previewFixture(drawing, f, submitted.draft);
      const original: {
        authorize?: (preview: unknown) => unknown;
        pages?: readonly (readonly string[])[];
      } = {};
      const consumed = await checked.withPreview(
        submitted.version,
        (preview, lease) => {
          const initial = f.current(now, preview);
          const confirm = requireResult(
            submitted.prepareNext(
              initial,
              f.nextIssuance(submitted.reply),
              now,
            ),
          );
          const { proof } = requireResult(
            confirm.takeTransient(
              { ...committed, token: confirm.durable },
              initial,
              now,
            ),
          );
          const authorize = (checkedDraft: unknown, at = now) =>
            draft.authorize(
              f.admit("confirm-draft", proof),
              f.current(at, checkedDraft),
              confirm.durable,
              at,
              f.requestFrame(at),
            );
          expect(
            preview.slots.map(({ pageDigests }) => pageDigests.length),
          ).toEqual([2, 1]);
          expect(preview.expiresAt).toBe(checked.expiresAt);
          expect(confirm.durable.expiresAt).toBe(checked.expiresAt);
          expect(authorize(preview, checked.expiresAt - 1)).toEqual({
            command: "confirm-draft",
            draftVersion: submitted.version,
            deadline: checked.expiresAt,
          });
          expect(authorize(preview, checked.expiresAt)).toBeUndefined();
          const admitted = f.admit("confirm-draft", proof);
          expect(
            draft.authorize(
              admitted,
              initial,
              confirm.durable,
              now,
              f.requestFrame(),
            )?.command,
          ).toBe("confirm-draft");
          expect(
            draft.authorize(
              admitted,
              initial,
              confirm.durable,
              now,
              f.requestFrame(),
            ),
          ).toBeUndefined();

          for (const changed of [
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
          ]) {
            expect(authorize(changed)).toBeUndefined();
          }
          original.pages = preview.slots.map(({ pageDigests }) => pageDigests);
          original.authorize = authorize;
          checked.replace({
            ...submitted.draft,
            entries: submitted.draft.entries.map((entry) =>
              entry.kind === "signature"
                ? { ...entry, value: "Edited" }
                : entry,
            ),
          });
          checked.replace(submitted.draft);
          expect(lease.display.scope()).toBeUndefined();
          expect(authorize(null)).toBeUndefined();
        },
      );
      expect(consumed).toBe(false);
      const restored = await checked.withPreview(randomUUID(), (preview) => {
        expect(preview.values).toEqual(values);
        expect(preview.slots.map(({ pageDigests }) => pageDigests)).toEqual(
          original.pages,
        );
        expect(requireResult(original.authorize)(preview)).toBeUndefined();
      });
      expect(restored).toBe(true);
    },
    20_000,
  );

  it.each(["field-plan", "submit-draft"] as const)(
    "keeps %s follow-on issuance and release on the original exchange",
    async (command) => {
      const drawing = await standardDrawingFixture({
        routing: "parallel",
        expiresAt: "2099-01-01T00:00:00.000000Z",
      });
      const values = drawing.input.submissions[0].draft.entries.map(
        ({ value }) => value,
      );

      for (const scenario of [
        "crossed issuance",
        "later issuance deadline",
        "earlier issuance deadline",
        "expired preparation",
        "crossed commit",
        "changed commit deadline",
        "expired release",
        "canceled release",
        "live release",
      ]) {
        const f = setup("parallel", "standard", "sign", drawing);
        const owner = new AbortController();
        const exchange = f.requestFrame(now, owner.signal);
        const { responseExpiresAt } = exchange;
        type Verdict = ReturnType<typeof f.planRequest>["authorized"];

        function check(
          { reply, prepareNext }: Pick<Verdict, "reply" | "prepareNext">,
          priorRequestId: string,
          checkedDraft: unknown = null,
        ) {
          expect(reply.requestId, scenario).not.toBe(priorRequestId);
          expect(reply.responseExpiresAt, scenario).toBe(responseExpiresAt);

          const issuance = f.nextIssuance(reply);
          const received = { ...issuance };
          switch (scenario) {
            case "crossed issuance":
              received.requestId = priorRequestId;
              break;
            case "later issuance deadline":
              received.responseExpiresAt += 1;
              break;
            case "earlier issuance deadline":
              received.responseExpiresAt -= 1;
              break;
          }

          const at =
            scenario === "expired preparation" ? responseExpiresAt : now;
          const current = f.current(at, checkedDraft);
          const held = prepareNext(current, received, at);
          expect(
            prepareNext(f.current(now, checkedDraft), issuance, now),
            scenario,
          ).toBeUndefined();
          if (
            received.requestId !== issuance.requestId ||
            received.responseExpiresAt !== issuance.responseExpiresAt ||
            at === responseExpiresAt
          ) {
            expect(held, scenario).toBeUndefined();
            return;
          }

          const { durable, takeTransient } = requireResult(held);
          expect(durable.requestId, scenario).toBe(reply.requestId);
          expect(durable.responseExpiresAt, scenario).toBe(responseExpiresAt);
          const token = { ...durable };
          if (scenario === "crossed commit") token.requestId = priorRequestId;
          if (scenario === "changed commit deadline") token.responseExpiresAt++;
          if (scenario === "canceled release") owner.abort();
          const releasedAt =
            scenario === "expired release"
              ? responseExpiresAt
              : responseExpiresAt - 1;
          const refreshed = f.current(releasedAt, checkedDraft);
          const transient = takeTransient(
            { ...committed, token },
            refreshed,
            releasedAt,
          );
          if (scenario === "live release") {
            expect(transient).toEqual({
              command:
                command === "field-plan" ? "submit-draft" : "confirm-draft",
              proof: expect.stringMatching(/^gc1\./),
            });
          } else {
            expect(transient, scenario).toBeUndefined();
          }
          expect(
            takeTransient(
              { ...committed, token: durable },
              refreshed,
              releasedAt,
            ),
            scenario,
          ).toBeUndefined();
        }

        if (command === "field-plan") {
          const { response } = await f.exchange((reply) => {
            const plan = f.planRequest(reply, exchange);
            check(plan.authorized, plan.held.durable.requestId);
          });
          expect(response.status).toBe(200);
        } else {
          const { result } = await f.exchange((reply) => {
            const request = f.submitRequest(f.planRequest(reply));
            return {
              submitted: f.submit(request, values, exchange),
              priorRequestId: request.held.durable.requestId,
            };
          });
          const { submitted, priorRequestId } = requireResult(result);
          const checked = previewFixture(drawing, f, submitted.draft);
          expect(
            await checked.withPreview(submitted.version, (preview) => {
              check(submitted, priorRequestId, preview);
            }),
          ).toBe(true);
        }
      }
    },
    45_000,
  );

  it("drops custody on a crossed commit, expiry or cancellation", async () => {
    const crossed = setup();
    await crossed.exchange((reply) => {
      const held = requireResult(crossed.start(reply));
      const result = { ...committed, token: held.durable };
      expect(
        held.takeTransient(
          { ...result, token: { ...result.token, requestId: randomUUID() } },
          crossed.current(),
          now,
        ),
      ).toBeUndefined();
      expect(
        held.takeTransient(result, crossed.current(), now),
      ).toBeUndefined();
    });

    const late = setup();
    await late.exchange((reply) => {
      const held = requireResult(
        late.start(reply, late.current(), {
          ...late.issuance(now, reply.requestId),
          responseExpiresAt: consentDeadline,
        }),
      );
      expect(
        held.takeTransient(
          { ...committed, token: held.durable },
          late.current(consentDeadline),
          consentDeadline,
        ),
      ).toBeUndefined();
    });

    const canceled = setup();
    const { response } = await canceled.exchange((reply) => {
      const held = requireResult(canceled.start(reply));
      canceled.signal.abort();
      expect(
        held.takeTransient(
          { ...committed, token: held.durable },
          canceled.current(),
          now,
        ),
      ).toBeUndefined();
    });
    expect(response.status).toBe(400);
  });

  it("retires only the acknowledged issuance on a terminal event", async () => {
    const f = setup();
    const { result } = await f.exchange((reply) => {
      const held = requireResult(f.start(reply));
      return { held, ack: { ...committed, token: held.durable } };
    });
    const { held, ack } = requireResult(result);
    const requests: object[] = [];
    const retire = async (request: object) => {
      requests.push(request);
    };
    expect(
      held.retireCommitted(
        { ...ack, token: { ...ack.token, requestId: randomUUID() } },
        "cancel",
        retire,
      ),
    ).toBeUndefined();
    expect(requests).toEqual([]);
    f.signal.abort();
    await held.retireCommitted(ack, "cancel", retire);
    expect(requests).toEqual([
      expect.objectContaining({
        predecessorOperationId: held.durable.operationId,
        reason: "cancel",
        windowMs: custodyWindow,
      }),
    ]);
  });

  it("ends preparation at the original response deadline", async () => {
    const f = setup();
    const { response } = await f.exchange((reply) => {
      f.setClock(consentDeadline);
      expect(f.start(reply)).toBeUndefined();
    });
    expect(response.status).toBe(400);
  });
});

type RotationFault =
  | "rollback"
  | "missing-commit"
  | "crossed-request"
  | "crossed-transaction"
  | "crossed-projection"
  | "crossed-workload"
  | "stale-projection"
  | "late-commit"
  | "interrupt";

function fieldPlanFixture(f = setup()) {
  const executionRole = "guest_draft_fixture";
  const { configuration, consentAdapter } = f;
  let active: DraftIssuanceVerdict | undefined;
  let fault: RotationFault | undefined;
  let crossedOperation: string | undefined;
  let previewAccess: unknown;
  let rewrite: ((context: ReturnType<typeof f.current>) => unknown) | undefined;
  let seq = 42;
  let reads = 0;
  let workloadExpiresAt = configuration.workloadExpiresAt;
  let transitionDeadline = consentDeadline;
  let activeDeadline = 0;
  let databaseClock: number | undefined;
  const writes: string[] = [];
  const retired: string[] = [];
  const adapter: DraftIssuanceAdapter = {
    async readCurrent(selector) {
      reads += 1;
      const at = f.options().trustedNow();
      const context = {
        ...f.current(at),
        workloadExpiresAt: selector.workloadExpiresAt,
      };
      return {
        context: rewrite?.(context) ?? context,
        ...(previewAccess === undefined ? {} : { previewAccess }),
        scopeDigest: "a".repeat(64),
        deadline: selector.responseExpiresAt,
        active: active
          ? { draftVersion: active.draftVersion, token: active.token }
          : null,
        transition: active
          ? {
              companyId: selector.companyId,
              flowId: selector.flowId,
              sessionId: selector.sessionId,
              operationId: active.operationId,
              requestId:
                active.operationId === crossedOperation
                  ? randomUUID()
                  : active.requestId,
              consentReceiptId: context.consent.receiptId,
              predecessorOperationId: active.predecessorOperationId,
              servicePrincipalId: selector.servicePrincipalId,
              executionRole,
              transaction: active.transaction,
              recordedAt: active.verifiedAt,
              deadline: activeDeadline,
              workloadExpiresAt:
                fault === "crossed-workload" && active.action === "submit-draft"
                  ? active.workloadExpiresAt + 1
                  : active.workloadExpiresAt,
              responseExpiresAt: active.responseExpiresAt,
            }
          : null,
      };
    },
    async runIssuance(selector, use, guard) {
      const connection = { ...physical, xid: String(++seq) };
      let tentative: DraftIssuanceVerdict | undefined;
      await use(connection, async (verdict, beforeSubmit) => {
        beforeSubmit();
        if (fault === "interrupt") f.signal.abort();
        writes.push(verdict.action);
        expect(verdict.predecessorOperationId).toBe(
          active?.operationId ?? null,
        );
        expect(verdict.executionRole).toBe(executionRole);
        expect(verdict.workloadExpiresAt).toBe(selector.workloadExpiresAt);
        expect(verdict.scopeDigest).toBe("a".repeat(64));
        tentative = verdict;
        return {
          operationId: verdict.operationId,
          active: { draftVersion: verdict.draftVersion, token: verdict.token },
        };
      });
      if (fault === "rollback") return { commandTag: "ROLLBACK" };
      guard.beforeCommit();
      if (fault !== "stale-projection") {
        active = requireResult(tentative);
        if (fault === "crossed-projection")
          crossedOperation = active.operationId;
        activeDeadline = Math.min(
          transitionDeadline,
          active.responseExpiresAt,
          active.token.expiresAt,
        );
      }
      if (fault === "missing-commit") throw new Error("Synthetic reply lost.");
      if (fault === "late-commit") f.setClock(selector.responseExpiresAt);
      return {
        ...committed,
        selector:
          fault === "crossed-request"
            ? { ...selector, requestId: randomUUID() }
            : selector,
        transaction:
          fault === "crossed-transaction"
            ? { ...connection, xid: "999" }
            : connection,
      };
    },
    async retire(_selector, request) {
      const checkedAt = databaseClock ?? f.options().trustedNow();
      const deadline = checkedAt + request.windowMs;
      if (!(checkedAt < deadline && deadline <= checkedAt + custodyWindow)) {
        throw new Error("Synthetic T255 retirement deadline rejected.");
      }
      if (active?.operationId === request.predecessorOperationId) {
        retired.push(request.reason);
        active = undefined;
      }
    },
  };
  function worker() {
    return loadGuestFieldPlanWorker(
      { ...configuration, workloadExpiresAt },
      executionRole,
      consentAdapter,
      adapter,
    );
  }

  async function receive(
    handle: (write: FieldPlanWriter) => Promise<Response | undefined>,
  ) {
    let received: Response | undefined;
    const plain = await handle(async (response, guard) => {
      guard.requireLive();
      const body = await response.text();
      guard.requireLive();
      received = new Response(body, response);
    });
    return requireResult(plain ?? received);
  }

  async function consent(input = f.consentHandoff()) {
    return receive((write) =>
      worker().acceptConsent(input, f.options(), write),
    );
  }

  function writePlan(plan: unknown, write: FieldPlanWriter) {
    return worker().fieldPlan(plan, f.options(), write);
  }

  const broker = {
    fieldPlan(input: unknown, options: ReturnType<typeof f.options>) {
      return receive((write) => worker().fieldPlan(input, options, write));
    },
  };

  async function bootstrap() {
    const response = await consent();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { fieldPlanProof: string };
    expect(body.fieldPlanProof?.startsWith("gc1.")).toBe(true);
    return body.fieldPlanProof;
  }

  return {
    f,
    broker,
    consent,
    bootstrap,
    writePlan,
    adapter,
    executionRole,
    writes,
    retired,
    get active() {
      return active;
    },
    consume(operationId: string) {
      expect(active?.operationId).toBe(operationId);
      active = undefined;
    },
    get reads() {
      return reads;
    },
    fault(value: RotationFault) {
      fault = value;
    },
    change(transform: typeof rewrite) {
      rewrite = transform;
    },
    setPreviewAccess(evidence: unknown) {
      previewAccess = evidence;
    },
    renew(deadline: number) {
      workloadExpiresAt = deadline;
    },
    capTransition(deadline: number) {
      transitionDeadline = deadline;
    },
    setDatabaseClock(at: number) {
      databaseClock = at;
    },
  };
}

describe("private consent and assigned field-plan broker", () => {
  it("rotates a genuine command and returns the ordered plan", async () => {
    const fixture = fieldPlanFixture();
    const { f, broker } = fixture;
    const planProof = await fixture.bootstrap();
    const plan = f.admit("field-plan", planProof);
    const response = await broker.fieldPlan(plan, f.options());
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.has("Set-Cookie")).toBe(false);
    const body = (await response.json()) as { submitDraftProof: string };
    expect(body).toEqual({
      fields: requireResult(readDraftContext(f.current(), now)).fieldPlan,
      submitDraftProof: expect.stringMatching(/^gc1\./),
    });
    expect(body.submitDraftProof === planProof).toBe(false);
    expect(
      f.browser.worker.draft.authorize(
        f.admit("submit-draft", body.submitDraftProof),
        f.current(),
        fixture.active?.token,
        now,
        f.requestFrame(),
      )?.command,
    ).toBe("submit-draft");
    expect((await broker.fieldPlan(plan, f.options())).status).toBe(400);
    expect(
      (await broker.fieldPlan(f.admit("field-plan", planProof), f.options()))
        .status,
    ).toBe(400);
    expect(fixture.writes).toEqual(["field-plan", "submit-draft"]);
  });

  it("accepts renewed workload leases at both issuance steps", async () => {
    const fixture = fieldPlanFixture();
    const { f, broker } = fixture;
    const original = f.configuration.workloadExpiresAt;
    fixture.renew(original + 1_000);
    const proof = await fixture.bootstrap();
    expect(fixture.active?.workloadExpiresAt).toBe(original + 1_000);

    fixture.renew(original + 2_000);
    const response = await broker.fieldPlan(
      f.admit("field-plan", proof),
      f.options(),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      fields: requireResult(readDraftContext(f.current(), now)).fieldPlan,
      submitDraftProof: expect.stringMatching(/^gc1\./),
    });
    expect(fixture.active?.workloadExpiresAt).toBe(original + 2_000);
    expect(fixture.retired).toEqual([]);
  });

  it("denies viewers and acknowledges sealed consent", async () => {
    for (const [f, status] of [
      [setup("parallel", "standard", "view"), 400],
      [setup("parallel", "sealed"), 200],
    ] as const) {
      const fixture = fieldPlanFixture(f);
      const response = await fixture.consent();
      expect(response.status).toBe(status);
      expect(await response.text()).toBe(
        status === 200
          ? '{"status":"recorded"}'
          : '{"error":"Unable to continue."}',
      );
      expect(fixture.reads).toBe(0);
      expect(fixture.writes).toEqual([]);
    }
  });

  it("acknowledges consent after failed issuance", async () => {
    const fixture = fieldPlanFixture();
    const original = requireResult(fixture.f.consentHandoff());
    expect((await fixture.consent({ ...original })).status).toBe(400);
    fixture.fault("missing-commit");
    const response = await fixture.consent(original);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"status":"recorded"}');
    expect((await fixture.consent(original)).status).toBe(400);
    expect(fixture.writes).toEqual(["field-plan"]);
    expect(fixture.retired).toEqual([]);
  });

  it("acknowledges consent when proof preparation expires", async () => {
    const fixture = fieldPlanFixture();
    const deadline = now + 1_000;
    fixture.capTransition(deadline);
    const encode = TextEncoder.prototype.encode;
    const spy = vi
      .spyOn(TextEncoder.prototype, "encode")
      .mockImplementation(function (this: TextEncoder, input?: string) {
        if (input?.startsWith('{"status":"recorded","fieldPlanProof":')) {
          fixture.f.setClock(deadline);
        }
        return encode.call(this, input);
      });

    try {
      const response = await fixture.consent();
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('{"status":"recorded"}');
      expect(fixture.retired).toEqual(["cancel"]);
      expect(fixture.active).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });

  it("denies crossed tabs and changed authority", async () => {
    const fixture = fieldPlanFixture();
    const { f, broker } = fixture;
    const proof = await fixture.bootstrap();
    const plan = requireResult(f.admit("field-plan", proof));
    expect((await broker.fieldPlan({ ...plan }, f.options())).status).toBe(400);
    const observation = f.observation(
      "field-plan",
      proof,
      JSON.stringify({ flowId: f.browser.flowId }),
    );
    observation.headers["x-opencharter-guest-tab"] = [
      "gt1." + Buffer.alloc(32, 4).toString("base64url"),
    ];
    const wrongTab = f.browser.broker.readGuestCommand(observation, now);
    expect((await broker.fieldPlan(wrongTab, f.options())).status).toBe(400);

    for (const change of [
      (context: ReturnType<typeof f.current>) => ({
        ...context,
        consent: { ...context.consent, assignmentId: randomUUID() },
      }),
      (context: ReturnType<typeof f.current>) => ({
        ...context,
        consent: { ...context.consent, receiptId: randomUUID() },
      }),
      (context: ReturnType<typeof f.current>) => ({
        ...context,
        inputs: {
          ...context.inputs,
          history: { journalCount: 1, signatures: [] },
        },
      }),
      (context: ReturnType<typeof f.current>) => ({
        ...context,
        locked: {
          ...context.locked,
          state: {
            ...context.locked.state,
            session: { ...context.locked.state.session, id: randomUUID() },
          },
        },
      }),
    ]) {
      fixture.change(change);
      const diverted = f.admit("field-plan", proof);
      expect((await broker.fieldPlan(diverted, f.options())).status).toBe(400);
      fixture.change(undefined);
      expect((await broker.fieldPlan(diverted, f.options())).status).toBe(400);
    }
    expect(fixture.writes).toEqual(["field-plan"]);
  });

  it.each([
    "rollback",
    "missing-commit",
    "crossed-request",
    "crossed-transaction",
    "crossed-projection",
    "crossed-workload",
    "stale-projection",
    "late-commit",
    "interrupt",
  ] as const)("suppresses and retires local custody on %s", async (fault) => {
    const fixture = fieldPlanFixture();
    const { f, broker } = fixture;
    const plan = f.admit("field-plan", await fixture.bootstrap());
    fixture.fault(fault);
    const response = await broker.fieldPlan(plan, f.options());
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('{"error":"Unable to continue."}');
    expect((await broker.fieldPlan(plan, f.options())).status).toBe(400);
    if (
      fault === "crossed-projection" ||
      fault === "crossed-workload" ||
      fault === "late-commit"
    ) {
      expect(fixture.retired).toEqual(["cancel"]);
    } else {
      expect(fixture.retired).toEqual([]);
    }
  });

  it("retires the proof on body cancellation before pulling it", async () => {
    const fixture = fieldPlanFixture();
    const plan = fixture.f.admit("field-plan", await fixture.bootstrap());
    const fallback = await fixture.writePlan(plan, async (response) => {
      expect(response.status).toBe(200);
      await requireResult(response.body ?? undefined).cancel();
    });
    expect(fallback).toBeUndefined();
    expect(fixture.retired).toEqual(["cancel"]);
  });

  it.each(["disconnect", "deadline", "failure", "finish"] as const)(
    "keeps custody after the body pull through transport %s",
    async (event) => {
      const fixture = fieldPlanFixture();
      const { f } = fixture;
      const plan = f.admit("field-plan", await fixture.bootstrap());
      const deadline = now + 1_000;
      fixture.capTransition(deadline);
      let resume!: () => void;
      const blocked = new Promise<void>((resolve) => {
        resume = resolve;
      });
      type Pulled = {
        bytes: Uint8Array;
        guard: Parameters<FieldPlanWriter>[1];
      };
      let markPulled!: (value: Pulled) => void;
      const pulled = new Promise<Pulled>((resolve) => {
        markPulled = resolve;
      });
      if (event === "deadline") {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      }
      const sending = fixture.writePlan(plan, async (response, guard) => {
        guard.requireLive();
        const reader = requireResult(response.body ?? undefined).getReader();
        try {
          const chunk = await reader.read();
          markPulled({ bytes: requireResult(chunk.value), guard });
          await blocked;
          if (event === "failure") throw new Error("Synthetic write failure.");
        } finally {
          reader.releaseLock();
        }
      });
      try {
        const { bytes, guard } = await Promise.race([
          pulled,
          sending.then(() => {
            throw new Error("Expected transport to pull the proof body.");
          }),
        ]);
        expect(fixture.active?.action).toBe("submit-draft");
        expect(fixture.retired).toEqual([]);
        expect(bytes.some((byte) => byte !== 0)).toBe(true);
        if (event === "disconnect") {
          f.signal.abort();
        } else if (event === "deadline") {
          f.setClock(deadline);
          await vi.advanceTimersByTimeAsync(1_000);
        } else {
          resume();
        }

        expect(await sending).toBeUndefined();
        expect(bytes.every((byte) => byte === 0)).toBe(true);
        expect(guard.signal.aborted).toBe(true);
        if (event === "finish") {
          f.signal.abort();
          expect(fixture.retired).toEqual([]);
        } else {
          expect(fixture.retired).toEqual(["cancel"]);
          expect(fixture.active).toBeUndefined();
        }
      } finally {
        resume();
        if (event === "deadline") vi.useRealTimers();
      }
    },
  );
});

type DraftBroker = ReturnType<typeof loadGuestDraftWorker>;
type SubmitWriter = Parameters<DraftBroker["submitDraft"]>[3];
type DisplayHandoff = Parameters<SubmitWriter>[2];

type SignatureFault =
  | "rollback"
  | "commit-lost"
  | "wrong-transaction"
  | "crossed-readback"
  | "changed-contact"
  | "observation-rollback"
  | "cancel"
  | "after-handoff-view"
  | "before-submit-tightening"
  | "before-commit-tightening"
  | "before-commit-expiry"
  | "release-expiry";

function signatureFixture(
  f: ReturnType<typeof setup>,
  fixture: ReturnType<typeof fieldPlanFixture>,
  fault?: SignatureFault,
) {
  type Captured = NonNullable<ReturnType<SignatureAdapter["takePresentation"]>>;
  const dispatched = new Map<unknown, Captured>();
  const lifetime = new AbortController();
  const finished: string[] = [];
  const effects: string[] = [];
  let readback: ((at: number) => unknown) | undefined;
  let presentationDeadline = Infinity;

  function tightenPresentation(bound: number) {
    presentationDeadline = bound - 1;
    expect(presentationDeadline).toBeGreaterThan(f.options().trustedNow());
  }

  const adapter: SignatureAdapter = {
    takePresentation(ingress) {
      const result = dispatched.get(ingress);
      dispatched.delete(ingress);
      return result;
    },
    async runSignature(selector, use, guard) {
      const at = f.options().trustedNow();
      const original = requireResult(readDraftContext(f.current(at), at));
      const { consent } = original;
      const connection = { ...physical, xid: "999", backendPid: 989 };
      const executionRole = fixture.executionRole;
      let apply: (() => void) | undefined;
      let reply: object | undefined;
      let statementDeadline: number | undefined;
      const consentEvent = original.events[consent.eventSequence - 1];
      const receiptId = randomUUID();

      await use(
        { transaction: connection, executionRole },
        {
          readLocked: () => fixture.adapter.readCurrent(selector, guard),
          protect: (protect) => {
            const envelopeKey = new Uint8Array(32).fill(9);
            const companyKey = new Uint8Array(32).fill(10);
            try {
              protect({
                envelopeKey,
                companyKey,
                address: { transport: "direct", value: undefined },
              });
            } finally {
              envelopeKey.fill(0);
              companyKey.fill(0);
            }
          },
          async finish(consume, display, prepared, verdict, beforeSubmit) {
            if (fault === "cancel") lifetime.abort();
            if (fault === "before-submit-tightening")
              tightenPresentation(display.expiresAt);
            beforeSubmit();
            statementDeadline = display.expiresAt;
            expect(consume).toMatchObject({
              action: "consume",
              command: "confirm-draft",
              operationId: selector.operationId,
              requestId: selector.requestId,
              transaction: connection,
              executionRole,
              token: null,
            });
            expect(display.slots.map(({ pageCount }) => pageCount)).toEqual([
              2, 1,
            ]);
            expect(
              display.slots.every(
                ({ accessReleaseId, releaseIds }) =>
                  !releaseIds.includes(accessReleaseId),
              ),
            ).toBe(true);
            expect(verdict.display).toEqual(display);
            expect(verdict.consume).toEqual(consume);
            expect(prepared.consentReceiptId).toBe(consent.receiptId);
            expect(consume.predecessorOperationId).toBe(
              fixture.active?.operationId,
            );
            expect(prepared.enteredFields.ciphertext.length).toBeGreaterThan(0);
            expect(prepared.addressEvidence.ciphertext.length).toBeGreaterThan(
              0,
            );
            finished.push(selector.operationId);

            const at = guard.requireLive();
            const event: SigningEvent = {
              ...consentEvent.event,
              type: "signed",
              evidenceId: prepared.evidenceId,
              occurredAt: utc(at),
              sequence: display.journal.count + 1,
              previousDigest: display.journal.head,
            };
            const digest = requireResult(digestSigningEvent(event));
            const result = {
              status: "signed",
              operationId: selector.operationId,
              receiptId,
              evidenceId: prepared.evidenceId,
              journal: {
                companyId: consent.companyId,
                envelopeId: consent.envelopeId,
                count: event.sequence,
                head: digest,
              },
            };
            reply = result;

            apply = () => {
              const row = f.append(
                "signed",
                consent.assignmentId,
                at,
                prepared.evidenceId,
              );
              expect(row).toEqual({ event, digest });
              effects.push(selector.operationId);
              fixture.consume(consume.predecessorOperationId);
              const binding = {
                companyId: consent.companyId,
                envelopeId: consent.envelopeId,
                reviewRevisionId: consent.reviewRevisionId,
                reviewRevisionNumber: consent.reviewRevisionNumber,
                reviewCommitment: consent.reviewCommitment,
                mode: consent.mode,
                purpose: consent.purpose,
                assignmentId: consent.assignmentId,
                signerPrincipalId: consent.signerPrincipalId,
                contactVersionId: consent.contactVersionId,
              };
              readback = (checkedAt) => {
                const { inputs, locked } = f.current(checkedAt);
                return {
                  reader: { ...connection, backendPid: 990, xid: "1000" },
                  checkedAt,
                  locked,
                  inputs: {
                    ...inputs,
                    history: {
                      journalCount: event.sequence,
                      signatures: [
                        {
                          consent: {
                            ...binding,
                            type: "consented",
                            receiptId: consent.receiptId,
                            evidenceId: consent.evidenceId,
                            sequence: consent.eventSequence,
                            consentVersion: 1,
                          },
                          signature: {
                            ...binding,
                            type: "signed",
                            receiptId,
                            evidenceId: prepared.evidenceId,
                            sequence: event.sequence,
                            consentReceiptId: consent.receiptId,
                            consentEvidenceId: consent.evidenceId,
                          },
                        },
                      ],
                    },
                  },
                  receipt: {
                    selector,
                    transaction: connection,
                    executionRole,
                    confirmationOperationId: consume.predecessorOperationId,
                    draftVersion: display.draftVersion,
                    displayReference: display.reference,
                    consentReceiptId: consent.receiptId,
                    signerPrincipalId: consent.signerPrincipalId,
                    contactVersionId: consent.contactVersionId,
                    deadline: display.expiresAt,
                    result,
                  },
                  consumption: {
                    selector,
                    transaction: connection,
                    executionRole,
                    action: "consume",
                    predecessorOperationId:
                      fault === "crossed-readback"
                        ? randomUUID()
                        : consume.predecessorOperationId,
                    draftVersion: display.draftVersion,
                    draftExpiresAt: consume.draftExpiresAt,
                    consentReceiptId: consent.receiptId,
                  },
                  active: null,
                };
              };
            };
            return result;
          },
        },
      );

      if (fault === "rollback") return { commandTag: "ROLLBACK" };
      if (fault === "before-commit-expiry")
        f.setClock(selector.responseExpiresAt);
      if (fault === "before-commit-tightening")
        tightenPresentation(requireResult(statementDeadline));
      guard.beforeCommit();
      requireResult(apply)();
      if (fault === "commit-lost")
        throw new Error("Synthetic commit response lost.");
      return {
        ...committed,
        selector,
        executionRole,
        transaction:
          fault === "wrong-transaction"
            ? { ...connection, xid: "1001" }
            : connection,
        result: requireResult(reply),
      };
    },
    async readCommitted(_selector, guard) {
      return requireResult(readback)(guard.requireLive());
    },
  };

  return {
    adapter,
    dispatched,
    lifetime,
    finished,
    effects,
    get presentationDeadline() {
      return presentationDeadline;
    },
    get recoverable() {
      return readback !== undefined;
    },
  };
}

async function draftWorkerFixture(
  clearanceExpiresAt?: number,
  signing?: { fault?: SignatureFault },
) {
  const drawing = await standardDrawingFixture({
    expiresAt: "2099-01-01T00:00:00.000000Z",
  });
  const f = setup("parallel", "standard", "sign", drawing);
  const fixture = fieldPlanFixture(f);
  const proof = await fixture.bootstrap();
  const plan = await fixture.broker.fieldPlan(
    f.admit("field-plan", proof),
    f.options(),
  );
  const { submitDraftProof } = (await plan.json()) as {
    submitDraftProof: string;
  };
  const originalDraft = drawing.input.submissions[0].draft;
  const draftValues = originalDraft.entries.map(({ value }) => value);
  const tab = new AbortController();
  const draftContext = requireResult(readDraftContext(f.current(), now));
  const { consent, documents } = draftContext;
  const {
    loginRole,
    origin,
    credentialKeyVersion,
    proofKeyGeneration,
    workloadExpiresAt,
  } = f.configuration;
  const access = documents.map((document, index) => {
    const { slot } = drawing.loadPreviewSlot(document.documentSlot);
    const { documentId, documentVersionId, access } =
      consent.assignedDocuments[index];
    const operationId = randomUUID();
    const preparationId = randomUUID();
    const releaseId = randomUUID();
    const selection = {
      command: "preview",
      ordinal: index + 1,
    };
    const before = f.current().inputs.checkpoint;
    const acceptedAt = now + 1;
    const { event, digest } = f.append(
      "viewed",
      consent.assignmentId,
      acceptedAt,
      releaseId,
    );
    return {
      preparation: {
        selector: {
          companyId: consent.companyId,
          servicePrincipalId: consent.servicePrincipalId,
          origin,
          credentialKeyVersion,
          proofKeyGeneration,
          workloadExpiresAt,
          flowId: consent.flowId,
          sessionId: consent.sessionId,
          purpose: "sign",
          operationId,
          requestExpiresAt: consentDeadline,
          selection,
        },
        transaction: { ...physical, loginRole, xid: String(100 + 2 * index) },
        recipient: {
          assignmentId: consent.assignmentId,
          principalId: consent.signerPrincipalId,
          contactVersionId: consent.contactVersionId,
          role: "signer",
          verificationOperationId: consent.verificationOperationId,
        },
        stageResult: "individual-signing",
        commitment: consent.reviewCommitment,
        reviewRevisionId: consent.reviewRevisionId,
        reviewRevisionNumber: consent.reviewRevisionNumber,
        envelopeId: consent.envelopeId,
        mode: "standard",
        disclosureOperationId: consent.disclosureOperationId,
        reviewExpiresAt: consent.reviewExpiresAt,
        preparedAt: utc(now),
        result: {
          status: "prepared",
          operationId,
          preparationId,
          selection: {
            ...selection,
            document: {
              documentId,
              documentVersionId,
              slot: slot.documentSlot,
              access,
            },
            rendition: {
              artifactPurpose: "normalized-pdf",
              resourceId: slot.resourceId,
              ciphertextVersionId: slot.ciphertextVersionId,
              frameSha256: slot.frameSha256,
              keyVersion: slot.keyVersion,
            },
          },
          journal: before,
          deadline: consentDeadline,
        },
      },
      release: {
        companyId: consent.companyId,
        envelopeId: consent.envelopeId,
        transactionId: String(101 + 2 * index),
        preparationId,
        operationId,
        releaseId,
        output: { kind: "rendered-preview", sha256: "d".repeat(64), bytes: 1 },
        journal: { ...before, count: event.sequence, head: digest },
        acceptedAt: utc(acceptedAt),
      },
    };
  });
  f.setClock(now + 1);
  fixture.setPreviewAccess(access);
  let rendered = 0;
  let current = true;
  let authorizationFault: "crossed" | "duplicate" | undefined;
  let renderFault: "field" | "page" | "scope" | undefined;
  const releases: string[] = [];

  const renderer: DraftPreviewRenderer = {
    writer,
    isCurrent: () => current,
    async authorizeRelease(job, request) {
      expect(request.runtime).toBe(job);
      expect(request.authority).toBe(job.authority);
      expect(request.draftVersion).toBe(job.draftVersion);
      expect(fixture.active?.action).toBe("submit-draft");
      const { slot } = drawing.loadPreviewSlot(request.expected.documentSlot);
      const id =
        authorizationFault === "duplicate"
          ? (releases[0] ?? randomUUID())
          : randomUUID();
      releases.push(id);
      return {
        id,
        request: authorizationFault === "crossed" ? { ...request } : request,
        slot,
        sessionId: job.authority.sessionId,
        assignmentId: job.authority.assignmentId,
        reviewCommitment: job.authority.reviewCommitment,
        journalHead: job.authority.journalHead,
        phase: request.phase,
        scope: request.scope,
        targetDocumentSlot: request.target.documentSlot,
        expiresAt:
          request.scope === "clearance" && clearanceExpiresAt !== undefined
            ? clearanceExpiresAt
            : request.deadline - 50,
      };
    },
    async loadRelease({ slot }) {
      const { frame, key } = drawing.loadPreviewSlot(slot.documentSlot);
      return { frame, key };
    },
    clearance: drawing.clearance.render,
    async render(request) {
      rendered++;
      if (renderFault === "scope") {
        fixture.change((context) => ({
          ...context,
          consent: { ...context.consent, assignmentId: randomUUID() },
        }));
      }
      return observe(request, {
        omitSecondDirector: renderFault !== "field",
        emptyPage: renderFault === "page",
      }).observation;
    },
    shutdownResource: async () => undefined,
    budget,
    remainingClearanceBytes: 4 * pdfProcessingLimits.bytesPerSet,
    remainingRenderPages: 18,
    remainingPixels: 14 * wholeSetPixels,
    reservedProcessBytes: 128 * 1024 * 1024,
  };

  const signature = signatureFixture(f, fixture, signing?.fault);
  const worker = loadGuestDraftWorker(
    { ...f.configuration, executionRole: fixture.executionRole },
    fixture.adapter,
    renderer,
    signing && signature.adapter,
  );
  function admit() {
    return f.admit("submit-draft", submitDraftProof, draftValues);
  }

  async function submit(input = admit(), write?: SubmitWriter) {
    const responseDeadline = now + 15_000;
    let handoff: DisplayHandoff | undefined;
    let received: Response | undefined;
    const fallback = await worker.submitDraft(
      input,
      f.options(responseDeadline),
      tab.signal,
      async (response, guard, delivered) => {
        handoff = delivered;
        if (write) return write(response, guard, delivered);
        guard.requireLive();
        const body = await response.text();
        guard.requireLive();
        received = new Response(body, response);
      },
    );
    return { response: fallback ?? received, handoff, responseDeadline };
  }

  function present(handoff: DisplayHandoff) {
    type Visible = ReturnType<Parameters<typeof createDraftDisplay>[0]>;
    let view: Visible;
    const display = createDraftDisplay(() => view);
    const checked = requireResult(handoff.takeDisplay(display));
    expect(handoff.takeDisplay(display)).toBeUndefined();
    const slots = requireResult(checked.display.scope());
    const { authority, draftVersion } = checked;
    const job = Object.freeze({
      operation: "preview-fields" as const,
      jobId: "1".repeat(32),
      challenge: "2".repeat(64),
      bindingDigest: "3".repeat(64),
      binding: Object.freeze({
        sessionId: authority.sessionId,
        assignmentId: authority.assignmentId,
        reviewRevisionId: authority.reviewRevisionId,
        reviewCommitment: authority.reviewCommitment,
        draftVersion,
      }),
      resultSetDigest: "4".repeat(64),
      slots,
      nextSendSeq: 1,
      nextReceiveSeq: 1,
      generation: Object.freeze({}),
      port: Object.freeze({}),
      pane: Object.freeze({}),
      signal: checked.signal,
      deadline: authority.deadline,
    });
    view = {
      job,
      authority,
      draftVersion,
      releaseIds: slots.map(({ releaseIds }) => releaseIds),
      pane: job.pane,
      visible: true,
      slot: 0,
      page: 0,
      values: [],
    };
    expect(display.accept(checked.display, job)).toBe(true);
    expect(display.isReady()).toBe(false);

    function showPages() {
      const fields = drawing.input.reviewInput.assignment.review.plan.fields;
      let seq = 1;
      for (const [slot, { documentId, pageDigests }] of slots.entries()) {
        for (const [page, pixelDigest] of pageDigests.entries()) {
          const fieldIds = new Set(
            fields
              .filter(
                (field) =>
                  field.documentId === documentId && field.page === page + 1,
              )
              .map(({ id }) => id),
          );
          view = {
            ...requireResult(view),
            slot,
            page,
            values: originalDraft.entries.filter(({ fieldId }) =>
              fieldIds.has(fieldId),
            ),
          };
          const request = requireResult(display.request(slot, page));
          expect(
            display.receive(
              job.generation,
              job.port,
              { ...request, type: "presented", seq: seq++, pixelDigest },
              0,
            ),
          ).toBe(true);
        }
      }
      expect(display.isReady()).toBe(true);
    }

    return { checked, display, showPages };
  }

  return {
    f,
    fixture,
    worker,
    tab,
    admit,
    submit,
    present,
    access,
    signature,
    invalidateScope() {
      current = false;
    },
    releaseFault(fault: typeof authorizationFault) {
      authorizationFault = fault;
    },
    renderFault(fault: typeof renderFault) {
      renderFault = fault;
    },
    get rendered() {
      return rendered;
    },
  };
}

describe("private checked signing draft broker", () => {
  it("projects only the live checked set inside the initiating broker write", async () => {
    const { fixture, submit, tab } = await draftWorkerFixture();
    try {
      let projection: ReturnType<typeof readDraftProjection>;
      const { handoff } = await submit(
        undefined,
        async (response, guard, delivery) => {
          guard.requireLive();
          const display = requireResult(delivery.takeDisplay({}));
          const scope = requireResult(display.display.scope());
          const wire = requireResult(await display.project());
          projection = requireResult(readDraftProjection(wire));
          expect(projection.slots.map(({ pages }) => pages.length)).toEqual([
            2, 1,
          ]);
          for (const [index, slot] of projection.slots.entries()) {
            expect(slot.releases.map(({ id }) => id)).toEqual(
              scope[index].releaseIds,
            );
            expect(slot.pages.map(({ pixelDigest }) => pixelDigest)).toEqual(
              scope[index].pageDigests,
            );
          }
          expect(wire).not.toContain("confirmDraftProof");
          expect(wire).not.toContain("journal");
          expect(await display.project()).toBeUndefined();
          await response.text();
          guard.requireLive();
        },
      );
      const active = requireResult(fixture.active);
      expect(projection?.requestId).toBe(active.requestId);
      expect(projection?.draftVersion).toBe(active.draftVersion);
      requireResult(handoff).retire("edit");
    } finally {
      tab.abort();
    }
  }, 20_000);

  it("binds confirmation to the exact checked preview", async () => {
    const { fixture, worker, f, admit, submit, present, tab } =
      await draftWorkerFixture();
    try {
      const original = requireResult(admit());
      const prior = requireResult(fixture.active);
      const { response, handoff, responseDeadline } = await submit(original);
      const reply = requireResult(response);
      const displayHandoff = requireResult(handoff);
      expect(reply.status).toBe(200);
      expect(reply.headers.get("Cache-Control")).toBe("private, no-store");
      const body = (await reply.json()) as { confirmDraftProof: string };
      expect(body).toEqual({
        pages: [2, 1],
        confirmDraftProof: expect.stringMatching(/^gc1\./),
      });
      expect((await submit(original)).response?.status).toBe(400);
      expect((await submit()).response?.status).toBe(400);
      const current = requireResult(fixture.active);
      expect(current.action).toBe("confirm-draft");
      expect(current.predecessorOperationId).toBe(prior.operationId);
      expect(current.requestId).not.toBe(prior.requestId);
      expect(current.draftExpiresAt).toBeLessThan(responseDeadline);
      expect(current.token.checkedDraft).toEqual({
        version: current.draftVersion,
        expiresAt: current.draftExpiresAt,
      });

      const { checked, display, showPages } = present(displayHandoff);
      const confirm = () =>
        worker.confirmDraft(
          f.admit("confirm-draft", body.confirmDraftProof),
          f.options(),
          displayHandoff,
        );
      expect(await confirm()).toBeUndefined();
      showPages();
      expect(await confirm()).toEqual({
        command: "confirm-draft",
        draftVersion: current.draftVersion,
        deadline: Math.min(
          consentDeadline,
          requireResult(current.draftExpiresAt ?? undefined),
        ),
        operationId: current.operationId,
      });
      expect(await confirm()).toBeUndefined();

      displayHandoff.retire("edit");
      expect(display.isReady()).toBe(false);
      expect(checked.signal.aborted).toBe(true);
      expect(fixture.retired).toEqual(["edit"]);
      expect(fixture.active).toBeUndefined();
    } finally {
      tab.abort();
    }
  }, 20_000);

  it.each(["missing", "session", "version"] as const)(
    "denies %s T241 preview evidence before rendering",
    async (fault) => {
      const integration = await draftWorkerFixture();
      const { fixture, access } = integration;
      if (fault === "missing") {
        fixture.setPreviewAccess(access.slice(1));
      } else {
        const { preparation } = access[0];
        if (fault === "session") {
          preparation.selector.sessionId = randomUUID();
        } else {
          const { document } = preparation.result.selection;
          document.documentVersionId = randomUUID();
        }
        fixture.setPreviewAccess(access);
      }
      try {
        const { response, handoff } = await integration.submit();
        expect(response?.status).toBe(400);
        expect(handoff).toBeUndefined();
        expect(integration.rendered).toBe(0);
        expect(fixture.writes).toEqual(["field-plan", "submit-draft"]);
      } finally {
        integration.tab.abort();
      }
    },
    20_000,
  );

  it.each(["duplicate", "crossed", "field", "page", "scope"] as const)(
    "denies a %s release, renderer observation or authority read",
    async (fault) => {
      const integration = await draftWorkerFixture();
      if (fault === "duplicate" || fault === "crossed") {
        integration.releaseFault(fault);
      } else {
        integration.renderFault(fault);
      }
      try {
        const { response, handoff } = await integration.submit();
        expect(handoff).toBeUndefined();
        expect(response?.status).toBe(400);
        expect(integration.fixture.writes).toEqual([
          "field-plan",
          "submit-draft",
        ]);
      } finally {
        integration.tab.abort();
      }
    },
    20_000,
  );

  it.each(["missing-commit", "crossed-projection", "late-commit"] as const)(
    "withholds the display and proof on %s",
    async (fault) => {
      const integration = await draftWorkerFixture();
      integration.fixture.fault(fault);
      try {
        const { response, handoff } = await integration.submit();
        expect(integration.rendered).toBeGreaterThan(0);
        expect(handoff).toBeUndefined();
        expect(response?.status).toBe(400);
        expect(integration.fixture.writes.at(-1)).toBe("confirm-draft");
        expect(integration.fixture.retired).toEqual(
          fault === "missing-commit" ? [] : ["cancel"],
        );
      } finally {
        integration.tab.abort();
      }
    },
    20_000,
  );

  it("withholds proof if scope is lost before the first pull", async () => {
    const { fixture, invalidateScope, submit, tab } =
      await draftWorkerFixture();
    let read: Promise<ReadableStreamReadResult<Uint8Array>> | undefined;
    try {
      const { response, handoff } = await submit(
        undefined,
        async (reply, guard) => {
          expect(fixture.active?.action).toBe("confirm-draft");
          guard.requireLive();
          const reader = requireResult(reply.body ?? undefined).getReader();
          try {
            invalidateScope();
            read = reader.read();
            await read;
          } finally {
            reader.releaseLock();
          }
        },
      );
      await expect(requireResult(read)).rejects.toThrow(
        "Guest draft unavailable.",
      );
      expect(response).toBeUndefined();
      expect(requireResult(handoff).takeDisplay({})).toBeUndefined();
      expect(fixture.retired).toEqual(["revoke"]);
      expect(fixture.active).toBeUndefined();
    } finally {
      tab.abort();
    }
  }, 20_000);

  it.each(["rejected read", "invalid scope", "crossed tab verifier"] as const)(
    "retires the presented preview after a confirmation read with %s",
    async (fault) => {
      const { fixture, worker, f, submit, present, tab } =
        await draftWorkerFixture();
      try {
        const { response, handoff } = await submit();
        const delivered = requireResult(handoff);
        const reply = requireResult(response);
        const { confirmDraftProof } = (await reply.json()) as {
          confirmDraftProof: string;
        };
        const { checked, display, showPages } = present(delivered);
        showPages();
        expect(fixture.active?.action).toBe("confirm-draft");
        const readsBefore = fixture.reads;
        fixture.change((context) => {
          if (fault === "rejected read") {
            throw new Error("Synthetic authority revocation.");
          }
          if (fault === "crossed tab verifier") {
            const { locked } = context;
            return {
              ...context,
              locked: {
                ...locked,
                durable: {
                  ...locked.durable,
                  tabVerifier: locked.durable.logout,
                },
              },
            };
          }
          return {
            ...context,
            consent: { ...context.consent, assignmentId: randomUUID() },
          };
        });

        expect(
          await worker.confirmDraft(
            f.admit("confirm-draft", confirmDraftProof),
            f.options(),
            delivered,
          ),
        ).toBeUndefined();
        expect(fixture.reads).toBe(readsBefore + 1);
        expect(checked.signal.aborted).toBe(true);
        expect(display.isReady()).toBe(false);
        expect(fixture.retired).toEqual(["revoke"]);
        expect(fixture.active).toBeUndefined();
      } finally {
        tab.abort();
      }
    },
    20_000,
  );

  it("retires a committed preview when both clocks roll back", async () => {
    const { f, fixture, submit, present, tab } = await draftWorkerFixture();
    try {
      const { response, handoff } = await submit();
      expect(response?.status).toBe(200);
      const delivered = requireResult(handoff);
      const { checked, display, showPages } = present(delivered);
      showPages();
      const active = requireResult(fixture.active);
      expect(active.action).toBe("confirm-draft");

      const databaseNow = now - 2 * custodyWindow;
      f.setClock(now - custodyWindow);
      fixture.setDatabaseClock(databaseNow);
      expect(databaseNow + custodyWindow).toBeLessThan(active.token.issuedAt);
      expect(checked.signal.aborted).toBe(false);

      delivered.retire("edit");

      expect(checked.signal.aborted).toBe(true);
      expect(display.isReady()).toBe(false);
      expect(fixture.retired).toEqual(["edit"]);
      expect(fixture.active).toBeUndefined();
    } finally {
      tab.abort();
    }
  }, 20_000);

  it("retires a display when a clearance-only release expires", async () => {
    let tick = performance.now();
    const clock = vi.spyOn(performance, "now").mockImplementation(() => tick);
    let tab: AbortController | undefined;
    try {
      const clearanceExpiresAt = tick + 2_000;
      const integration = await draftWorkerFixture(clearanceExpiresAt);
      const { f, fixture, submit, present } = integration;
      tab = integration.tab;
      const { response, handoff } = await submit();
      expect(response?.status).toBe(200);
      expect(fixture.active?.action).toBe("confirm-draft");
      const { checked, display, showPages } = present(requireResult(handoff));
      showPages();

      // Keep the timer pending while the monotonic release deadline passes.
      f.setClock(now);
      tick = clearanceExpiresAt;
      expect(checked.signal.aborted).toBe(false);
      expect(display.isReady()).toBe(false);
      expect(checked.signal.aborted).toBe(true);
      expect(fixture.retired).toEqual(["revoke"]);
      expect(fixture.active).toBeUndefined();
    } finally {
      tab?.abort();
      clock.mockRestore();
    }
  }, 20_000);

  it("retires the preview when the original write is interrupted", async () => {
    const { f, fixture, submit, tab } = await draftWorkerFixture();
    try {
      const { response, handoff } = await submit(
        undefined,
        async (reply, guard) => {
          const reader = requireResult(reply.body ?? undefined).getReader();
          try {
            const chunk = await reader.read();
            expect(chunk.done).toBe(false);
            expect(fixture.active?.action).toBe("confirm-draft");
            f.signal.abort();
            expect(guard.signal.aborted).toBe(true);
          } finally {
            reader.releaseLock();
          }
        },
      );
      expect(response).toBeUndefined();
      expect(requireResult(handoff).takeDisplay({})).toBeUndefined();
      expect(fixture.retired).toEqual(["cancel"]);
      expect(fixture.active).toBeUndefined();
    } finally {
      tab.abort();
    }
  }, 20_000);
});

async function openConfirmation(fault?: SignatureFault) {
  const broker = await draftWorkerFixture(undefined, { fault });
  const { worker, submit, f, signature, fixture } = broker;
  let body: { confirmDraftProof: string } | undefined;
  let projection: ReturnType<typeof readDraftProjection>;
  const { handoff } = await submit(
    undefined,
    async (response, guard, display) => {
      // The synthetic transport receives JSON, with no shared browser objects.
      const checked = requireResult(display.takeDisplay({}));
      projection = readDraftProjection(await checked.project());
      guard.requireLive();
      body = (await response.json()) as { confirmDraftProof: string };
    },
  );
  const retained = requireResult(handoff);
  const draft = requireResult(projection);
  const proof = requireResult(body).confirmDraftProof;
  const admit = () => requireResult(f.admit("confirm-draft", proof));
  const outcomes: unknown[] = [];
  let writes = 0;
  const expiresAt = f.options().trustedNow() + 3_000;
  const job = {
    jobId: "1".repeat(32),
    challenge: "2".repeat(64),
    bindingDigest: "3".repeat(64),
    resultSetDigest: "4".repeat(64),
  };
  let viewId = 0;
  const pages = draft.slots.flatMap(({ pages }, slot) =>
    pages.map(({ pixelDigest }, page) => ({
      slot,
      page,
      viewId: ++viewId,
      pixelDigest,
    })),
  );
  let liveViewId = viewId;

  function dispatch(ingress: unknown, change: Record<string, unknown> = {}) {
    let reads = 0;
    signature.dispatched.set(ingress, {
      evidence: structuredClone({
        ...job,
        flowId: draft.flowId,
        requestId: randomUUID(),
        submitRequestId: draft.requestId,
        draftVersion: draft.draftVersion,
        valuesDigest: draft.valuesDigest,
        expiresAt,
        pages: pages.map((page, index) =>
          index === pages.length - 1 ? { ...page, viewId: liveViewId } : page,
        ),
        ...change,
      }),
      signal: signature.lifetime.signal,
      readCurrent() {
        if (fault === "observation-rollback") f.setClock(now);
        if (fault === "after-handoff-view" && ++reads === 2) liveViewId++;
        return {
          jobId: job.jobId,
          bindingDigest: job.bindingDigest,
          resultSetDigest: job.resultSetDigest,
          viewId: liveViewId,
          expiresAt: Math.min(expiresAt, signature.presentationDeadline),
        };
      },
      async write(response, guard) {
        writes++;
        expect(response.headers.get("cache-control")).toBe("private, no-store");
        if (fault === "release-expiry") f.setClock(expiresAt);
        guard.requireLive();
        const body: unknown = await response.json();
        guard.requireLive();
        outcomes.push(body);
      },
    });
  }

  async function confirm(ingress: unknown) {
    const reply = await worker.confirmSignature(ingress, f.options(), retained);
    return reply?.status;
  }

  if (fault === "changed-contact") {
    fixture.change((context) => ({
      ...context,
      consent: { ...context.consent, contactVersionId: randomUUID() },
    }));
  }
  return {
    ...broker,
    admit,
    dispatch,
    confirm,
    outcomes,
    get writes() {
      return writes;
    },
    changeView() {
      liveViewId++;
    },
  };
}

describe("private standard signature confirmation", () => {
  it("spends only a separate live affirmative command and acknowledges one committed signature", async () => {
    const flow = await openConfirmation();
    const wall = vi
      .spyOn(Date, "now")
      .mockImplementation(flow.f.options().trustedNow);
    try {
      const early = flow.admit();
      expect(await flow.confirm(early)).toBe(400);
      flow.dispatch(early);
      expect(await flow.confirm(early)).toBe(400);
      const action = flow.admit();
      flow.dispatch(action);
      expect(await flow.confirm(action)).toBeUndefined();
      expect(flow.outcomes).toEqual([{ signed: true }]);
      expect(await flow.confirm(action)).toBe(400);
      expect(await flow.confirm(flow.admit())).toBe(400);
      expect(flow.signature.effects).toEqual(flow.signature.finished);
      expect(flow.signature.effects).toHaveLength(1);
      expect(flow.fixture.writes).toEqual([
        "field-plan",
        "submit-draft",
        "confirm-draft",
      ]);
      expect(flow.fixture.retired).toEqual([]);
      expect(flow.fixture.active).toBeUndefined();
    } finally {
      wall.mockRestore();
      flow.tab.abort();
    }
  });

  it("allows a fresh confirmation after a stale-view denial", async () => {
    const flow = await openConfirmation();
    const wall = vi
      .spyOn(Date, "now")
      .mockImplementation(flow.f.options().trustedNow);
    try {
      const replacedDraft = flow.admit();
      flow.dispatch(replacedDraft, { draftVersion: randomUUID() });
      expect(await flow.confirm(replacedDraft)).toBe(400);
      const changedView = flow.admit();
      flow.dispatch(changedView);
      flow.changeView();
      expect(await flow.confirm(changedView)).toBe(400);
      flow.dispatch(replacedDraft);
      expect(await flow.confirm(replacedDraft)).toBe(400);
      expect(flow.signature.finished).toEqual([]);
      expect(flow.signature.effects).toEqual([]);
      expect(flow.outcomes).toEqual([]);
      expect(flow.fixture.retired).toEqual([]);
      expect(flow.fixture.active?.action).toBe("confirm-draft");

      flow.dispatch(changedView);
      expect(await flow.confirm(changedView)).toBe(400);
      const fresh = flow.admit();
      flow.dispatch(fresh);
      expect(await flow.confirm(fresh)).toBeUndefined();
      expect(flow.outcomes).toEqual([{ signed: true }]);
      expect(flow.signature.effects).toEqual(flow.signature.finished);
      expect(flow.signature.effects).toHaveLength(1);
      expect(flow.fixture.active).toBeUndefined();
    } finally {
      wall.mockRestore();
      flow.tab.abort();
    }
  });

  it.each([
    ["changed-contact", false],
    ["observation-rollback", false],
    ["rollback", false],
    ["cancel", false],
    ["after-handoff-view", false],
    ["before-submit-tightening", false],
    ["before-commit-tightening", false],
    ["before-commit-expiry", false],
    ["commit-lost", true],
    ["wrong-transaction", true],
    ["crossed-readback", true],
    ["release-expiry", true],
  ] as const)("withholds acknowledgement for %s", async (fault, committed) => {
    const flow = await openConfirmation(fault);
    const wall = vi
      .spyOn(Date, "now")
      .mockImplementation(flow.f.options().trustedNow);
    try {
      const action = flow.admit();
      flow.dispatch(action);
      await flow.confirm(action);
      expect(flow.outcomes).toEqual([]);
      expect(flow.signature.effects).toHaveLength(committed ? 1 : 0);
      expect(flow.signature.recoverable).toBe(committed);
      expect(flow.writes).toBe(fault === "release-expiry" ? 1 : 0);
      if (
        fault === "changed-contact" ||
        fault === "observation-rollback" ||
        fault === "cancel" ||
        fault === "after-handoff-view" ||
        fault === "before-submit-tightening"
      ) {
        expect(flow.signature.finished).toEqual([]);
      } else {
        expect(flow.signature.finished).toHaveLength(1);
      }
      if (
        fault === "after-handoff-view" ||
        fault === "before-submit-tightening" ||
        fault === "before-commit-tightening"
      ) {
        expect(flow.fixture.retired).toEqual(["cancel"]);
        expect(flow.fixture.active).toBeUndefined();
      }
      flow.dispatch(action);
      expect(await flow.confirm(action)).toBe(400);
      expect(await flow.confirm(flow.admit())).toBe(400);
      expect(flow.signature.effects).toHaveLength(committed ? 1 : 0);
    } finally {
      wall.mockRestore();
      flow.tab.abort();
    }
  });
});
