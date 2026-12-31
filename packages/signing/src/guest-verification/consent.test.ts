// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { isDeepStrictEqual as same } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  origin,
  sessionCommandFixture,
} from "../guest-browser/session-command.fixture.ts";
import { readGuestNotice } from "../guest-notice.ts";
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
import type {
  ConsentAdapter,
  ConsentConfiguration,
} from "./consent-contracts.ts";
import { loadGuestConsentWorker } from "./consent-worker.ts";

const faults = [
  "wrong proof",
  "wrong tab",
  "wrong session",
  "missing disclosure",
  "stale disclosure",
  "crossed disclosure",
  "crossed prepared receipt",
  "crossed signer",
  "crossed session",
  "crossed prepare",
  "wrong review",
  "altered journal",
  "reordered documents",
  "wrong version",
  "missing acceptance",
  "wrong finish digest",
  "wrong finish count",
  "crossed finish operation",
  "missing finish guard",
  "duplicate finish guard",
  "missing commit guard",
  "duplicate commit guard",
  "expiry before commit",
  "clock rollback",
  "rollback",
  "lost commit",
  "crossed commit",
  "crossed result",
  "wrong commit tag",
  "non-idle readiness",
  "recovery reply",
  "late abort",
] as const;
type Fault = (typeof faults)[number];

function utc(now: number) {
  return new Date(now).toISOString().replace("Z", "456Z");
}

function setup({
  mode = "standard",
  purpose = "sign",
  routing = "parallel",
  recipient = 0,
  pending,
  fault,
  pause,
}: {
  mode?: "standard" | "sealed";
  purpose?: "sign" | "view";
  routing?: "parallel" | "serial";
  recipient?: number;
  pending?: number;
  fault?: Fault;
  pause?: Promise<void>;
} = {}) {
  const review = fixture(mode, purpose === "sign" ? "signing" : "secure-send");
  const { assignments, grants, review: plan } = review.assignment;
  if (routing === "serial") {
    assignments.forEach((row, index) => {
      row.routing = routing;
      row.serialSlot = index + 1;
    });
    plan.plan = {
      ...plan.plan,
      routing: {
        kind: routing,
        recipientIds: assignments.map(({ assignmentId }) => assignmentId),
      },
    };
  }
  grants.reverse();
  const { companyId, envelopeId, reviewRevisionId, reviewRevisionNumber } =
    review.review;
  const { assignmentId, principalId, contactVersionId } =
    assignments[recipient];
  const scope = {
    companyId,
    envelopeId,
    reviewRevisionId,
    assignmentId,
    purpose,
    attemptId: null,
  };
  const verifiedAt = Date.parse(instant);
  const browser = sessionCommandFixture(purpose, { ...scope, verifiedAt });
  const { authorityExpiresAt, session, slot } = browser.live;
  const stored = storedReview(review);
  const commitment = Buffer.from(stored.reviewCommitment).toString("hex");
  const firstEvent: SigningEvent = {
    version: 1,
    companyId,
    envelopeId,
    reviewRevisionId,
    sequence: 1,
    occurredAt: new Date(verifiedAt).toISOString(),
    type: "verified",
    principalKind: "recipient",
    principalId: assignmentId,
    sourceCommitment: commitment,
    evidenceId: id(800),
    previousDigest: SIGNING_EVENT_GENESIS,
  };
  const head = digestSigningEvent(firstEvent);
  if (!head) throw new Error("Invalid synthetic journal.");
  const initialJournal = { count: 1, head };
  const events = [{ event: firstEvent, digest: head }];
  if (pending !== undefined) {
    const event: SigningEvent = {
      ...firstEvent,
      sequence: 2,
      occurredAt: new Date(verifiedAt + 300).toISOString(),
      type: "consented",
      principalId: assignments[pending].assignmentId,
      evidenceId: id(801),
      previousDigest: head,
    };
    const digest = digestSigningEvent(event);
    if (!digest) throw new Error("Invalid synthetic consent history.");
    events.push({ event, digest });
  }
  const journal = {
    companyId,
    envelopeId,
    count: events.length,
    head: events[events.length - 1].digest,
  };
  const { expiresAt } = review.terms;
  const disclosureAt = verifiedAt + 100;
  const originalCurrent = {
    locked: {
      checkedAt: disclosureAt,
      state: browser.live,
      durable: browser.stored,
    },
    review,
    storedReview: stored,
    history: { journalCount: 1, signatures: [] },
    access: { scope, expiresAt, checkedAt: utc(disclosureAt) },
  };
  const disclosureOperationId = id(1001);
  const disclosureExpiry = verifiedAt + 500;
  const controller = new AbortController();
  const notice = browser.worker.notice.prepare(
    {
      origin,
      flowId: browser.flowId,
      cookie: browser.credential,
      tab: browser.tab.proof,
      proof: browser.tab.commands["open-notice"],
    },
    originalCurrent,
    disclosureOperationId,
    disclosureAt,
    disclosureExpiry,
    controller.signal,
  );
  const issued = notice?.takeTransient(
    { operationId: disclosureOperationId, verifiers: notice.verifiers },
    originalCurrent,
    disclosureAt + 1,
  );
  notice?.discard();
  const stageBlocked = routing === "serial" && recipient > 0;
  if (!stageBlocked && (!issued || !notice)) {
    throw new Error("Invalid synthetic disclosed notice.");
  }
  const disclosedScope = {
    companyId,
    envelopeId,
    reviewRevisionId,
    assignmentId,
    purpose,
    reviewRevisionNumber,
    commitment,
    mode,
    expiresAt,
    policies: {
      disclosure: review.terms.disclosureVersion,
      accessLogging: review.terms.accessLoggingVersion,
      consent: review.terms.electronicConsentVersion,
      retention: review.terms.privateEvidenceRetentionVersion,
      retentionDays: review.retentionPolicy?.retentionDays ?? null,
    },
  };
  const reviewScope = {
    ...disclosedScope,
    attemptId: null,
    documents: review.assignment.documents.map(
      ({ documentId, documentVersionId }) => ({
        documentId,
        documentVersionId,
        access: "preview-and-download",
      }),
    ),
  };
  const checkedNotice = readGuestNotice(
    review,
    stored,
    originalCurrent.history,
    originalCurrent.access,
  );
  if (
    !stageBlocked &&
    !same(checkedNotice?.assignedDocuments, reviewScope.documents)
  ) {
    throw new Error("Invalid synthetic reviewed documents.");
  }
  const selection = { command: "consent", version: 1, accepted: true } as const;
  const verifiers = notice?.verifiers ?? {
    binding: session.verifier,
    documents: reviewScope.documents.map(() => ({
      preview: session.verifier,
      download: session.verifier,
    })),
    consent: session.verifier,
  };
  const config: ConsentConfiguration = {
    companyId,
    origin,
    servicePrincipalId: id(1000),
    workloadExpiresAt: authorityExpiresAt + 500,
    credentialKeyVersion: 1,
    proofKeyGeneration: 1,
    loginRole: "guest_fixture",
    executionRole: "guest_consent_fixture",
  };
  const physical = { loginRole: config.loginRole, backendPid: 217, xid: "42" };
  const disclosure = {
    ...disclosedScope,
    operationId: disclosureOperationId,
    flowId: browser.flowId,
    sessionId: session.id,
    servicePrincipalId: config.servicePrincipalId,
    transaction: { ...physical, xid: "41" },
    executionRole: "guest_notice_fixture",
    workloadExpiresAt: config.workloadExpiresAt,
    authorityExpiresAt,
    sessionExpiresAt: session.expiresAt,
    responseExpiresAt: disclosureExpiry,
    checkedAt: utc(disclosureAt),
    recordedAt: utc(disclosureAt + 1),
    journal: initialJournal,
    verifiers,
  };

  let now = verifiedAt + 1_000;
  const requestExpiresAt = now + 5_000;
  const options = {
    trustedNow: () => now,
    requestExpiresAt,
    signal: controller.signal,
  };
  function admit(version = 1, accepted = true) {
    const observation = browser.request(
      "open-notice",
      JSON.stringify({ flowId: browser.flowId, version, accepted }),
    );
    observation.path = "/signing/guest/consent";
    const consentProof =
      issued?.proofs.consent ?? browser.tab.commands["open-notice"];
    const wrongProof =
      issued?.proofs.documents[0].preview ?? browser.tab.commands.logout;
    observation.headers["x-opencharter-csrf"] = [
      fault === "wrong proof" ? wrongProof : consentProof,
    ];
    if (fault === "wrong tab") {
      observation.headers["x-opencharter-guest-tab"] = [browser.pending.tab];
    }
    if (fault === "wrong session") {
      const crossed = sessionCommandFixture(purpose, { ...scope, verifiedAt });
      observation.headers.cookie = [
        browser.cookie.replace(browser.credential, crossed.credential),
      ];
    }
    return browser.broker.readGuestCommand(observation, now);
  }

  const phases: string[] = [];
  let privateInputsOnly = true;
  const adapter: ConsentAdapter = {
    async runLocked(selector, use, guard) {
      phases.push("open");
      privateInputsOnly &&= same(selector, {
        companyId,
        origin,
        servicePrincipalId: config.servicePrincipalId,
        workloadExpiresAt: config.workloadExpiresAt,
        credentialKeyVersion: config.credentialKeyVersion,
        proofKeyGeneration: config.proofKeyGeneration,
        flowId: browser.flowId,
        sessionId: session.id,
        operationId: selector.operationId,
        requestExpiresAt,
        selection,
      });
      const proofCheck = {
        ...physical,
        stage: "verified",
        command: "consent",
        operationId:
          fault === "crossed prepare" ? id(1010) : selector.operationId,
        companyId,
        flowId: browser.flowId,
        sessionId: session.id,
        executionRole: config.executionRole,
        principal: config.servicePrincipalId,
        checkedAt: utc(now),
        workloadExpiresAt: config.workloadExpiresAt,
        requestExpiresAt,
        projection: "a".repeat(64),
      };
      const signer = {
        assignmentId,
        signerPrincipalId: principalId,
        contactVersionId,
        verificationOperationId: slot.operationId,
      };
      const event: SigningEvent = {
        ...firstEvent,
        sequence: journal.count + 1,
        occurredAt: new Date(now).toISOString(),
        type: "consented",
        evidenceId: id(1011),
        previousDigest: journal.head,
      };
      const result = {
        status: "recorded",
        operationId:
          fault === "crossed finish operation"
            ? id(1012)
            : selector.operationId,
        occurredAt: event.occurredAt,
        receiptId: id(1013),
        evidenceId: event.evidenceId,
        journal: {
          ...journal,
          count:
            fault === "wrong finish count"
              ? event.sequence + 1
              : event.sequence,
          head: digestSigningEvent(
            fault === "wrong finish digest"
              ? { ...event, type: "signed" }
              : event,
          ),
        },
      };
      try {
        await use(physical, {
          async prepare() {
            phases.push("prepare");
            return {
              locked: {
                checkedAt: now,
                state:
                  fault === "crossed session"
                    ? { ...browser.live, session: { ...session, id: id(1014) } }
                    : browser.live,
                durable: browser.stored,
              },
              access: { scope, expiresAt, checkedAt: utc(now) },
              review: reviewScope,
              receipt: {
                operationId:
                  fault === "crossed prepared receipt"
                    ? id(1015)
                    : disclosureOperationId,
                verifiers,
              },
              journal,
              selection: {
                ...selection,
                version: fault === "wrong version" ? 2 : selection.version,
                accepted:
                  fault === "missing acceptance"
                    ? undefined
                    : selection.accepted,
                documents:
                  fault === "reordered documents"
                    ? [...reviewScope.documents].reverse()
                    : reviewScope.documents,
              },
              signer:
                fault === "crossed signer"
                  ? { ...signer, contactVersionId: id(1016) }
                  : signer,
              proofCheck,
            };
          },
          async readAuthorization(target) {
            phases.push("authorize");
            privateInputsOnly &&= same(target, {
              companyId,
              envelopeId,
              reviewRevisionId,
            });
            if (pause) await pause;
            const audit = { ...disclosure };
            if (fault === "crossed disclosure") audit.assignmentId = id(1017);
            if (fault === "stale disclosure") {
              audit.journal = { ...initialJournal, head: "0".repeat(64) };
            }
            return {
              disclosure: fault === "missing disclosure" ? undefined : audit,
              review: {
                review,
                storedReview:
                  fault === "wrong review"
                    ? { ...stored, reviewCommitment: Buffer.alloc(32) }
                    : stored,
                history: { journalCount: journal.count, signatures: [] },
                checkpoint: journal,
                events:
                  fault === "altered journal"
                    ? [
                        {
                          ...events[0],
                          event: { ...firstEvent, evidenceId: id(1018) },
                        },
                      ]
                    : events,
              },
            };
          },
          async finish(verdict, beforeSubmit) {
            if (fault !== "missing finish guard") beforeSubmit();
            if (fault === "duplicate finish guard") beforeSubmit();
            phases.push("finish");
            privateInputsOnly &&= same(verdict, {
              ...proofCheck,
              verified: true,
              review: reviewScope,
              journal,
              signer,
              disclosureOperationId,
              stageResult: "individual-signing",
              eligible: true,
              selection: { ...selection, documents: reviewScope.documents },
            });
            return result;
          },
        });
        if (fault === "rollback") {
          phases.push("rollback");
          return undefined;
        }
        if (fault === "expiry before commit") now = requestExpiresAt;
        if (fault === "clock rollback") now -= 1;
        if (fault !== "missing commit guard") guard.beforeCommit();
        if (fault === "duplicate commit guard") guard.beforeCommit();
        phases.push("commit");
        if (fault === "late abort") controller.abort();
        if (fault === "lost commit") {
          throw new Error("Synthetic connection loss.");
        }
        return {
          selector,
          transaction:
            fault === "crossed commit" ? { ...physical, xid: "43" } : physical,
          result:
            fault === "crossed result"
              ? { ...result, receiptId: id(1019) }
              : result,
          source: fault === "recovery reply" ? "recovery" : "original",
          commandTag: fault === "wrong commit tag" ? "ROLLBACK" : "COMMIT",
          readyStatus: fault === "non-idle readiness" ? "T" : "I",
        };
      } finally {
        phases.push("close");
      }
    },
  };
  const respond = loadGuestConsentWorker(config, adapter);
  return {
    phases,
    admit,
    controller,
    privateInputsOnly: () => privateInputsOnly,
    respond: (
      input?: unknown,
      continuation?: Parameters<typeof respond>[2],
    ) => respond(input, options, continuation),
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

function privateHeaders(response: Response) {
  expect(Object.fromEntries(response.headers)).toEqual({
    "cache-control": "private, no-store",
    "content-security-policy":
      "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
    "content-type": "application/json; charset=utf-8",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
}

async function fixedFailure(response: Response) {
  expect(response.status).toBe(400);
  privateHeaders(response);
  expect(await response.text()).toBe('{"error":"Unable to continue."}');
}

describe("original electronic consent exchange", () => {
  it.each([
    { mode: "standard", routing: "parallel", recipient: 0 },
    { mode: "standard", routing: "parallel", recipient: 1, pending: 0 },
    { mode: "standard", routing: "serial", recipient: 0 },
    { mode: "sealed", routing: "parallel", recipient: 0 },
  ] as const)("acknowledges committed consent for %o", async (scenario) => {
    const worker = setup(scenario);
    const request = worker.admit();
    const continuation = vi.fn();
    const response = await worker.respond(request, continuation);
    expect(continuation).toHaveBeenCalledTimes(
      scenario.mode === "standard" ? 1 : 0,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"status":"recorded"}');
    privateHeaders(response);
    expect(worker.privateInputsOnly()).toBe(true);
    expect(worker.phases).toEqual([
      "open",
      "prepare",
      "authorize",
      "finish",
      "commit",
      "close",
    ]);
    await fixedFailure(await worker.respond(request));
  });

  it.each([
    { purpose: "view" },
    { routing: "serial", recipient: 1 },
    { pending: 0 },
  ] as const)("denies ineligible consent for %o", async (scenario) => {
    const worker = setup(scenario);
    await fixedFailure(await worker.respond(worker.admit()));
    expect(worker.phases).not.toContain("finish");
    expect(worker.phases.at(-1)).toBe("close");
  });

  it.each(faults)("fails privately for %s without replay", async (fault) => {
    const worker = setup({ fault });
    const request = worker.admit();
    const continuation = vi.fn();
    await fixedFailure(await worker.respond(request, continuation));
    await fixedFailure(await worker.respond(request, continuation));
    expect(continuation).not.toHaveBeenCalled();
    expect(worker.phases.filter((phase) => phase === "open")).toHaveLength(1);
    expect(worker.phases.at(-1)).toBe("close");
  });

  it("acknowledges consent when the continuation fails", async () => {
    const worker = setup();
    let connectionClosed = false;
    const response = await worker.respond(worker.admit(), async () => {
      connectionClosed = worker.phases.at(-1) === "close";
      throw new Error("Synthetic continuation failure.");
    });
    expect(connectionClosed).toBe(true);
    expect(response.status).toBe(200);
    privateHeaders(response);
    expect(await response.text()).toBe('{"status":"recorded"}');
  });

  it("consumes only the original affirmative handoff", async () => {
    const worker = setup();
    const request = worker.admit();
    expect(request?.command).toBe("consent");
    await fixedFailure(await worker.respond({ ...request }));
    await fixedFailure(await worker.respond(worker.admit(2)));
    expect(worker.admit(1, false)).toBeUndefined();
    expect(worker.phases).toEqual([]);
    const first = worker.respond(request);
    await fixedFailure(await worker.respond(request));
    expect((await first).status).toBe(200);
  });

  it("retires custody during a canceled authorization read", async () => {
    let release!: () => void;
    const pause = new Promise<void>((resolve) => {
      release = resolve;
    });
    const worker = setup({ pause });
    const request = worker.admit();
    const waiting = worker.respond(request);
    await vi.waitFor(() => expect(worker.phases).toContain("authorize"));
    worker.controller.abort();
    await fixedFailure(await waiting);
    release();
    await vi.waitFor(() => expect(worker.phases.at(-1)).toBe("close"));
    await fixedFailure(await worker.respond(request));
    expect(worker.phases).not.toContain("finish");
  });
});
