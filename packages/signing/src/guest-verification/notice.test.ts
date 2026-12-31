// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  origin,
  sessionCommandFixture,
} from "../guest-browser/session-command.fixture.ts";
import { buildGuestNotice } from "../guest-notice.ts";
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
import type { NoticeAdapter, NoticeConfiguration } from "./notice-contracts.ts";
import { loadGuestNoticeWorker } from "./notice-worker.ts";

const faults = [
  "wrong proof",
  "wrong tab",
  "wrong session",
  "wrong review",
  "wrong assignment",
  "altered journal",
  "crossed prepare",
  "rollback",
  "lost commit",
  "crossed commit",
  "wrong commit tag",
  "non-idle readiness",
  "recovery reply",
  "duplicate finish",
  "duplicate commit",
  "expiry before commit",
  "missing audit",
  "crossed audit",
  "altered audit",
  "stale authority",
  "lost response",
  "late abort",
] as const;
type Fault = (typeof faults)[number];
type Receipt = { operationId: string; verifiers: unknown };

function utc(now: number) {
  return new Date(now).toISOString().replace("Z", "456Z");
}

function setup(
  mode: "standard" | "sealed" = "standard",
  purpose: "sign" | "view" = "sign",
  fault?: Fault,
) {
  const review = fixture(mode, purpose === "sign" ? "signing" : "secure-send");
  if (mode === "standard") {
    review.assignment.grants[0].access = "preview-only";
    review.assignment.review.grants[0].access = "preview-only";
  }
  const { companyId, envelopeId, reviewRevisionId, reviewRevisionNumber } =
    review.review;
  const { assignmentId } = review.assignment.assignments[0];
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
  const stored = storedReview(review);
  const commitment = Buffer.from(stored.reviewCommitment).toString("hex");
  const event: SigningEvent = {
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
  const head = digestSigningEvent(event);
  if (!head) throw new Error("Invalid synthetic journal fixture.");
  const journal = { count: 1, head };
  const history = { journalCount: 1, signatures: [] };
  const reviewInputs = {
    review,
    storedReview: stored,
    history,
    checkpoint: { companyId, envelopeId, ...journal },
    events: [{ event, digest: head }],
  };
  const { expiresAt } = review.terms;
  const reviewScope = {
    ...scope,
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
    documents: review.assignment.grants
      .filter((grant) => grant.assignmentId === assignmentId)
      .map(({ documentId, documentVersionId, access }) => ({
        documentId,
        documentVersionId,
        access,
      })),
  };

  const { authorityExpiresAt, session } = browser.live;
  const config: NoticeConfiguration = {
    companyId,
    origin,
    purpose,
    servicePrincipalId: id(1000),
    workloadExpiresAt: authorityExpiresAt + 500,
    credentialKeyVersion: 1,
    proofKeyGeneration: 1,
    loginRole: "guest_fixture",
    executionRole: "guest_notice_fixture",
  };
  const physical = { loginRole: config.loginRole, backendPid: 217, xid: "42" };
  let now = verifiedAt + 1000;
  const requestExpiresAt = now + 5000;
  const controller = new AbortController();
  const options = {
    trustedNow: () => now,
    requestExpiresAt,
    signal: controller.signal,
  };
  const locked = () => ({
    checkedAt: now,
    state: structuredClone(browser.live),
    durable: browser.stored,
  });
  const observation = browser.request("open-notice");
  if (fault === "wrong proof") {
    observation.headers["x-opencharter-csrf"] = [browser.tab.commands.logout];
  }
  if (fault === "wrong tab") {
    observation.headers["x-opencharter-guest-tab"] = [browser.pending.tab];
  }
  if (fault === "wrong session") {
    const other = sessionCommandFixture(purpose, { ...scope, verifiedAt });
    observation.headers.cookie = [
      browser.cookie.replace(browser.credential, other.credential),
    ];
  }
  const admit = () => browser.broker.readGuestCommand(observation, now);
  const phases: string[] = [];
  let privateInputsOnly = true;
  let audit: Receipt | undefined;
  const adapter: NoticeAdapter = {
    async runLocked(selector, use, guard) {
      phases.push("lookup");
      if (audit) return undefined;

      privateInputsOnly &&= same(selector, {
        companyId,
        origin,
        purpose,
        servicePrincipalId: config.servicePrincipalId,
        workloadExpiresAt: config.workloadExpiresAt,
        credentialKeyVersion: 1,
        proofKeyGeneration: 1,
        flowId: browser.flowId,
        sessionId: browser.live.session.id,
        operationId: selector.operationId,
        responseExpiresAt: requestExpiresAt,
      });
      const proofCheck = {
        ...physical,
        stage: "verified",
        command: "open-notice",
        operationId:
          fault === "crossed prepare" ? randomUUID() : selector.operationId,
        companyId,
        flowId: browser.flowId,
        sessionId: selector.sessionId,
        executionRole: config.executionRole,
        principal: config.servicePrincipalId,
        checkedAt: utc(now),
        workloadExpiresAt: config.workloadExpiresAt,
        responseExpiresAt: requestExpiresAt,
        projection: "a".repeat(64),
      };
      let tentative: Receipt | undefined;
      await use(physical, {
        async prepare() {
          phases.push("prepare");
          return {
            ...locked(),
            proofCheck,
            noticeScope: {
              ...reviewScope,
              assignmentId:
                fault === "wrong assignment" ? id(1010) : assignmentId,
              journal,
            },
          };
        },
        async readReview(target) {
          phases.push("review");
          privateInputsOnly &&= same(target, {
            companyId,
            envelopeId,
            reviewRevisionId,
          });
          return {
            ...reviewInputs,
            storedReview:
              fault === "wrong review"
                ? { ...stored, reviewCommitment: Buffer.alloc(32) }
                : stored,
            events:
              fault === "altered journal"
                ? [{ event: { ...event, evidenceId: id(1012) }, digest: head }]
                : reviewInputs.events,
          };
        },
        async finish(verdict, beforeSubmit) {
          beforeSubmit();
          if (fault === "duplicate finish") beforeSubmit();
          phases.push("finish");
          privateInputsOnly &&= same(verdict, {
            ...proofCheck,
            verified: true,
            review: reviewScope,
            progress: {
              scope: reviewScope,
              journal,
              stage: purpose === "sign" ? "individual-signing" : "viewer-only",
              eligible: true,
            },
            verifiers: verdict.verifiers,
          });
          privateInputsOnly &&= verdict.verifiers.documents.every(
            ({ preview, download }) =>
              preview.length === 43 &&
              (download === null || download.length === 43),
          );
          tentative = {
            operationId: selector.operationId,
            verifiers: verdict.verifiers,
          };
          return { status: "recorded" };
        },
      });

      if (fault === "rollback") return undefined;
      if (fault === "expiry before commit") now = requestExpiresAt;
      guard.beforeCommit();
      if (fault === "duplicate commit") guard.beforeCommit();
      audit = tentative;
      phases.push("commit");
      if (fault === "lost commit") return undefined;
      return {
        selector: {
          ...selector,
          operationId:
            fault === "crossed commit" ? randomUUID() : selector.operationId,
        },
        transaction: physical,
        source: fault === "recovery reply" ? "recovery" : "original",
        commandTag: fault === "wrong commit tag" ? "ROLLBACK" : "COMMIT",
        readyStatus: fault === "non-idle readiness" ? "T" : "I",
      };
    },
    async readCommitted(selector, connection, guard) {
      guard.requireLive();
      phases.push("read committed");
      const checkedAt = utc(now);
      now += 1;
      if (fault === "missing audit" || !audit) return undefined;
      if (fault === "lost response") throw new Error(browser.credential);
      if (fault === "late abort") controller.abort();
      const live = locked();
      if (fault === "stale authority") live.state.authorityExpiresAt -= 1;
      const { attemptId, documents, ...auditScope } = reviewScope;
      privateInputsOnly &&=
        attemptId === null &&
        documents.length === 2 &&
        same(connection, physical);
      return {
        audit: {
          ...auditScope,
          ...audit,
          operationId:
            fault === "crossed audit" ? randomUUID() : audit.operationId,
          flowId: selector.flowId,
          sessionId: selector.sessionId,
          servicePrincipalId: selector.servicePrincipalId,
          transaction: connection,
          executionRole: config.executionRole,
          journal:
            fault === "altered audit"
              ? { ...journal, head: "e".repeat(64) }
              : journal,
          workloadExpiresAt: config.workloadExpiresAt,
          authorityExpiresAt,
          sessionExpiresAt: session.expiresAt,
          responseExpiresAt: requestExpiresAt,
          checkedAt,
          recordedAt: checkedAt,
        },
        locked: live,
        checkedAt: utc(now),
        review: reviewInputs,
      };
    },
  };

  const respond = loadGuestNoticeWorker(config, adapter);
  return {
    admit,
    respond: (handoff = admit()) => respond(handoff, options),
    browser,
    phases,
    inspectAdapter: () => privateInputsOnly,
    expected: () =>
      buildGuestNotice(review, stored, history, {
        scope,
        expiresAt,
        checkedAt: utc(now),
      }),
    verify(proof: string, target: unknown) {
      return browser.worker.notice.verify(
        audit,
        {
          locked: locked(),
          review,
          storedReview: stored,
          history,
          access: { scope, expiresAt, checkedAt: utc(now) },
        },
        {
          origin,
          flowId: browser.flowId,
          cookie: browser.credential,
          tab: browser.tab.proof,
          proof,
        },
        target,
        now,
        controller.signal,
      );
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

function privateHeaders(response: Response) {
  expect(
    same(Object.fromEntries(response.headers), {
      "cache-control": "private, no-store",
      "content-security-policy":
        "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
      "content-type": "application/json; charset=utf-8",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    }),
  ).toBe(true);
}

async function fixedFailure(response: Response) {
  expect(response.status).toBe(400);
  privateHeaders(response);
  expect((await response.text()) === '{"error":"Unable to continue."}').toBe(
    true,
  );
}

describe("original committed guest notice", () => {
  it.each([
    ["standard", "sign"],
    ["sealed", "sign"],
    ["standard", "view"],
  ] as const)("releases the exact %s %s response", async (mode, purpose) => {
    const worker = setup(mode, purpose);
    const handoff = worker.admit();
    const response = await worker.respond(handoff);
    expect(response.status).toBe(200);
    privateHeaders(response);
    expect(worker.phases).toEqual([
      "lookup",
      "prepare",
      "review",
      "finish",
      "commit",
      "read committed",
    ]);
    expect(worker.inspectAdapter()).toBe(true);

    const body = await response.text();
    const { browser } = worker;
    expect(
      [
        browser.credential,
        browser.tab.proof,
        ...Object.values(browser.tab.commands),
      ].every((secret) => !body.includes(secret)),
    ).toBe(true);
    const payload: {
      notice: unknown;
      proofs: {
        documents: { preview: string; download: string | null }[];
        consent: string | null;
      };
    } = JSON.parse(body);
    const expected = worker.expected();
    expect(expected.success && same(payload.notice, expected.notice)).toBe(
      true,
    );
    expect(Object.keys(payload)).toEqual(["notice", "proofs"]);
    expect(Object.keys(payload.proofs)).toEqual(["documents", "consent"]);
    const [first, second] = payload.proofs.documents;
    expect(payload.proofs.documents.length).toBe(2);
    expect(Object.keys(first)).toEqual(["preview", "download"]);
    expect(Object.keys(second)).toEqual(["preview", "download"]);
    expect(
      mode === "sealed"
        ? first.download !== null &&
            worker.verify(first.download, { command: "download", ordinal: 1 })
        : first.download === null,
    ).toBe(true);
    expect(
      worker.verify(first.preview, { command: "preview", ordinal: 1 }) &&
        worker.verify(second.preview, { command: "preview", ordinal: 2 }) &&
        second.download !== null &&
        worker.verify(second.download, { command: "download", ordinal: 2 }) &&
        !worker.verify(first.preview, { command: "download", ordinal: 1 }),
    ).toBe(true);
    expect(
      purpose === "sign"
        ? payload.proofs.consent !== null &&
            worker.verify(payload.proofs.consent, { command: "consent" })
        : payload.proofs.consent === null,
    ).toBe(true);
    await fixedFailure(await worker.respond(handoff));
    await fixedFailure(await worker.respond());
  });

  it.each(faults)("fails closed for %s", async (fault) => {
    const worker = setup("standard", "sign", fault);
    const handoff = worker.admit();
    await fixedFailure(await worker.respond(handoff));
    const phases = worker.phases.length;
    await fixedFailure(await worker.respond(handoff));
    expect(worker.phases.length).toBe(phases);
    if (fault === "lost commit") {
      expect(worker.phases.includes("read committed")).toBe(false);
    }
  });

  it("requires the admitted handoff and consumes it during a race", async () => {
    const worker = setup();
    const handoff = worker.admit();
    if (!handoff) throw new Error("Synthetic notice admission failed.");
    await fixedFailure(await worker.respond({ ...handoff }));
    const first = worker.respond(handoff);
    await fixedFailure(await worker.respond(handoff));
    expect((await first).status).toBe(200);
    expect(worker.phases.filter((phase) => phase === "lookup").length).toBe(1);
  });
});
