// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGuestBrowserBoundary } from "../guest-browser/request-admission.ts";
import { loadGuestCredentials } from "../guest-credentials.ts";
import {
  fixture,
  id,
  instant,
  storedReview,
} from "../review-commitment.fixture.ts";
import { loadGuestProofs } from "./worker.ts";

const origin = "https://signing.example.test";
const verifiedAt = Date.parse(instant);
const sessionExpiresAt = verifiedAt + 900_000;
const authorityExpiresAt = sessionExpiresAt + 20_000;
const checkedAt = verifiedAt + 1_000;
const responseExpiresAt = checkedAt + 20_000;
const history = { journalCount: 0, signatures: [] };

function checkedText(now: number) {
  return new Date(now).toISOString().replace("Z", "456Z");
}

function requireResult<T>(value: T | undefined): T {
  if (!value) throw new Error("Expected a synthetic result.");
  return value;
}

type Purpose = "sign" | "view" | "final-confirmation";

function setup(review = fixture(), assignment = 0, selected?: Purpose) {
  const signing = review.envelope.purpose === "signing";
  const purpose = selected ?? (signing ? "sign" : "view");
  const { companyId, envelopeId, reviewRevisionId } = review.review;
  const scope = {
    companyId,
    envelopeId,
    reviewRevisionId,
    assignmentId: review.assignment.assignments[assignment].assignmentId,
    ...(purpose === "final-confirmation"
      ? { purpose, attemptId: randomUUID() }
      : { purpose, attemptId: null }),
  };
  const worker = loadGuestProofs({ companyId, origin, keyGeneration: 1 });
  const proofs = worker.verifiedFlow(1);
  const credentials = loadGuestCredentials(1);
  const { cookie, tab, durable } = worker.issueStart(
    purpose === "view" ? "viewer" : "signer",
    verifiedAt - 2_000,
  );
  const { binding, current } = durable;
  const { cookieVerifier, tabVerifier, ...anchor } = binding;
  const { flowId } = anchor;
  const challenge = {
    scope,
    invitationId: id(200),
    invitationVerifier: Buffer.alloc(32, 4).toString("base64url"),
    invitationExpiresAt: verifiedAt + 30_000,
    challengeId: id(201),
    issuedAt: verifiedAt - 1_000,
    expiresAt: verifiedAt + 60_000,
  };
  const entry = worker.issueCodeEntry(
    { ...anchor, cookieVerifier, tabVerifier },
    current,
    challenge,
    authorityExpiresAt,
    challenge.issuedAt,
  );
  const issued = credentials.issueSession(
    { scope, challengeId: challenge.challengeId, expiresAt: sessionExpiresAt },
    verifiedAt,
  );
  const session = {
    id: issued.sessionId,
    keyVersion: 1,
    expiresAt: sessionExpiresAt,
    verifier: issued.verifier,
  };
  const source = entry.durable.current.context;
  const slot = {
    anchor,
    source,
    command: "verify" as const,
    operationId: randomUUID(),
    credentialKeyVersion: 1,
  };
  const candidate = requireResult(
    proofs.prepare(
      {
        binding,
        current: entry.durable.current,
        request: {
          origin,
          flowId,
          challengeId: challenge.challengeId,
          cookie,
          tab: tab.proof,
          proof: entry.tab.commands.verify,
        },
        locked: {
          slot,
          authorityExpiresAt,
          flowState: "code",
          invitationState: "redeemed",
          challengeState: "pending",
        },
        session,
      },
      issued.credential,
      verifiedAt,
    ),
  );
  const state = {
    slot,
    session,
    authorityExpiresAt,
    verifiedAt,
    issuedAt: verifiedAt + 1,
    generation: source.generation + 1,
    flowState: "verified",
    invitationState: "redeemed",
    challengeState: "consumed",
    sessionState: "active",
  };
  const verifiedTab = requireResult(
    candidate.takeTransient(
      structuredClone(candidate.durable),
      state,
      state.issuedAt,
    ),
  );

  const body = Buffer.from(JSON.stringify({ flowId }));
  const authority = new URL(origin).host;
  const broker = loadGuestBrowserBoundary({ origin, keyVersion: 1 });
  const sessionCookie =
    "__Secure-oc-guest-session-" + flowId + "=" + issued.credential;
  const handoff = broker.readGuestCommand(
    {
      method: "POST",
      authority,
      path: "/signing/guest/open-notice",
      redirected: false,
      headers: {
        host: [authority],
        origin: [origin],
        "content-type": ["application/json"],
        "content-length": [String(body.length)],
        "sec-fetch-site": ["same-origin"],
        "sec-fetch-mode": ["cors"],
        "sec-fetch-dest": ["empty"],
        "x-opencharter-csrf": [verifiedTab.commands["open-notice"]],
        "x-opencharter-guest-tab": [verifiedTab.proof],
        cookie: [sessionCookie],
      },
      body,
    },
    checkedAt,
  );
  if (handoff?.command !== "open-notice") {
    throw new Error("Expected a synthetic notice request.");
  }

  const { request } = handoff;
  function fresh(now = checkedAt) {
    return {
      locked: { checkedAt: now, state, durable: candidate.durable },
      review,
      storedReview: storedReview(review),
      history,
      access: {
        scope: { ...scope },
        expiresAt: review.terms.expiresAt,
        checkedAt: checkedText(now),
      },
    };
  }

  function prepare(
    operationId = randomUUID(),
    signal = new AbortController().signal,
    current = fresh(),
  ) {
    const held = requireResult(
      proofs.notice.prepare(
        request,
        current,
        operationId,
        checkedAt,
        responseExpiresAt,
        signal,
      ),
    );
    return {
      held,
      receipt: structuredClone({ operationId, verifiers: held.verifiers }),
    };
  }

  function open() {
    const { held, receipt } = prepare();
    const result = requireResult(
      held.takeTransient(receipt, fresh(), checkedAt),
    );
    return { ...result, receipt };
  }

  return {
    proofs,
    verifiedTab,
    fresh,
    open,
    request,
    prepare,
    verify(
      receipt: unknown,
      target: unknown,
      proof: string | null,
      current = fresh(),
      now = checkedAt,
      signal = new AbortController().signal,
    ) {
      return proofs.notice.verify(
        receipt,
        current,
        { ...request, proof },
        target,
        now,
        signal,
      );
    },
  };
}

function overlapping() {
  const review = fixture("standard", "secure-send", 3);
  const { assignments, documents } = review.assignment;
  const access = [
    ["preview-only", null, "preview-and-download"],
    [null, "preview-and-download", "preview-only"],
  ];
  review.assignment.grants = review.assignment.grants.flatMap((grant) => {
    const assignment = assignments.findIndex(
      (row) => row.assignmentId === grant.assignmentId,
    );
    const document = documents.findIndex(
      (row) => row.documentId === grant.documentId,
    );
    const permission = access[assignment][document];
    return permission === null ? [] : [{ ...grant, access: permission }];
  });
  review.assignment.review.grants = review.assignment.grants.map((grant) => ({
    recipientId: grant.assignmentId,
    documentId: grant.documentId,
    documentVersionId: grant.documentVersionId,
    access: grant.access,
  }));
  documents.reverse();
  return review;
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

const preview = (ordinal: number) => ({ command: "preview", ordinal });
const download = (ordinal: number) => ({ command: "download", ordinal });
const consent = { command: "consent" };

describe("verified notice command proofs", () => {
  it.each(["standard", "sealed"] as const)(
    "issues independent scoped commands for %s signing",
    (mode) => {
      const f = setup(fixture(mode));
      const { notice, proofs, receipt } = f.open();
      expect(notice.purpose).toBe("signing");
      expect(notice.mode).toBe(mode);
      expect(proofs.documents).toHaveLength(2);

      const secrets = [
        ...proofs.documents.flatMap((row) => [row.preview, row.download]),
        proofs.consent,
        f.request.proof,
        f.verifiedTab.commands.logout,
      ];
      expect(new Set(secrets).size).toBe(7);
      const audit = JSON.stringify(receipt.verifiers);
      const response = JSON.stringify({ notice, proofs });
      const { locked, access } = f.fresh();
      const privateValues = [
        receipt.operationId,
        locked.state.session.id,
        f.request.flowId,
        f.request.cookie,
        f.request.tab,
        access.scope.assignmentId,
        access.scope.reviewRevisionId,
        access.scope.envelopeId,
      ];
      expect(privateValues.every((value) => !response.includes(value))).toBe(
        true,
      );
      expect(
        secrets.every((value) => value !== null && !audit.includes(value)),
      ).toBe(true);

      for (const [index, pair] of proofs.documents.entries()) {
        const ordinal = index + 1;
        expect(f.verify(receipt, preview(ordinal), pair.preview)).toBe(true);
        expect(f.verify(receipt, download(ordinal), pair.download)).toBe(true);
        expect(f.verify(receipt, download(ordinal), pair.preview)).toBe(false);
        expect(f.verify(receipt, preview(2 - index), pair.preview)).toBe(false);
      }
      const consentProof = proofs.consent;
      expect(f.verify(receipt, consent, consentProof)).toBe(true);
      expect(f.verify(receipt, { command: "signature" }, consentProof)).toBe(
        false,
      );
      expect(f.verify(receipt, { ...consent, ordinal: 1 }, consentProof)).toBe(
        false,
      );
      expect(f.verify(receipt, consent, f.request.proof)).toBe(false);
      expect(
        f.proofs.verify(
          locked.durable,
          locked.state,
          { ...f.request, proof: f.verifiedTab.commands.logout },
          "logout",
          checkedAt,
        ),
      ).toBe(true);
    },
  );

  it("uses local ordinals and enforces viewer grants", () => {
    const review = overlapping();
    const a = setup(review);
    const b = setup(review, 1);
    const first = a.open();
    const second = b.open();
    expect(first.notice.documents.map(({ access }) => access)).toEqual([
      "preview-only",
      "preview-and-download",
    ]);
    expect(second.notice.documents.map(({ access }) => access)).toEqual([
      "preview-and-download",
      "preview-only",
    ]);
    const firstProofs = first.proofs.documents[1];
    const secondProofs = second.proofs.documents[0];
    expect(first.proofs.consent === null).toBe(true);
    expect(second.proofs.consent === null).toBe(true);
    expect(first.proofs.documents[0].download === null).toBe(true);
    expect(second.proofs.documents[1].download === null).toBe(true);
    expect(a.verify(first.receipt, preview(2), firstProofs.preview)).toBe(true);
    expect(b.verify(second.receipt, download(1), secondProofs.download)).toBe(
      true,
    );
    expect(a.verify(first.receipt, download(1), firstProofs.download)).toBe(
      false,
    );
    expect(a.verify(first.receipt, preview(3), firstProofs.preview)).toBe(
      false,
    );
    expect(a.verify(first.receipt, consent, firstProofs.preview)).toBe(false);
    expect(b.verify(second.receipt, preview(2), firstProofs.preview)).toBe(
      false,
    );
  });

  it("rejects crossed sessions, notices, credentials and proof keys", () => {
    const f = setup();
    const other = setup();
    const first = f.open();
    const second = f.open();
    const { receipt } = first;
    const proof = first.proofs.documents[0].preview;
    const current = f.fresh();
    const signal = new AbortController().signal;
    expect(f.verify(second.receipt, preview(1), proof)).toBe(false);
    expect(other.verify(receipt, preview(1), proof)).toBe(false);

    for (const substitution of [
      { tab: other.request.tab },
      { cookie: other.request.cookie },
      { flowId: other.request.flowId },
      { origin: "https://elsewhere.example.test" },
      { proof: f.verifiedTab.commands.logout },
    ]) {
      const request = { ...f.request, proof, ...substitution };
      expect(
        f.proofs.notice.verify(
          receipt,
          current,
          request,
          preview(1),
          checkedAt,
          signal,
        ),
      ).toBe(false);
    }

    vi.stubEnv(
      "APP_SIGNING_GUEST_PROOF_KEY",
      Buffer.alloc(32, 5).toString("base64"),
    );
    const { companyId } = current.access.scope;
    const rotated = loadGuestProofs({
      companyId,
      origin,
      keyGeneration: 1,
    }).verifiedFlow(1);
    expect(
      rotated.notice.verify(
        receipt,
        current,
        { ...f.request, proof },
        preview(1),
        checkedAt,
        signal,
      ),
    ).toBe(false);
  });

  it("rejects changed review, scope and live authority", () => {
    const f = setup();
    const { proofs, receipt } = f.open();
    const proof = proofs.documents[0].preview;
    const current = f.fresh();
    const { access, locked } = current;
    const { state } = locked;
    const altered = fixture();
    const policy = requireResult(altered.retentionPolicy ?? undefined);
    altered.retentionPolicy = { ...policy, retentionDays: 31 };
    expect(
      f.verify(receipt, preview(1), proof, {
        ...current,
        review: altered,
        storedReview: storedReview(altered),
      }),
    ).toBe(false);
    expect(
      f.verify(receipt, preview(1), proof, {
        ...current,
        access: {
          ...access,
          scope: { ...access.scope, purpose: "view", attemptId: null },
        },
      }),
    ).toBe(false);

    for (const change of [
      { authorityExpiresAt: authorityExpiresAt - 1 },
      { authorityExpiresAt: authorityExpiresAt + 1 },
      { sessionState: "revoked" },
      { session: { ...state.session, keyVersion: 2 } },
      { issuedAt: state.issuedAt + 1 },
    ]) {
      expect(
        f.verify(receipt, preview(1), proof, {
          ...current,
          locked: { ...locked, state: { ...state, ...change } },
        }),
      ).toBe(false);
    }
  });

  it("consumes every handoff and masks failures", () => {
    const f = setup();
    const controller = new AbortController();
    const aborted = f.prepare(randomUUID(), controller.signal);
    controller.abort();
    const discarded = f.prepare();
    discarded.held.discard();
    const crossed = f.prepare();
    const malformed = f.prepare();
    const late = f.prepare();
    const get = vi.fn(() => malformed.receipt.verifiers);
    const bad = Object.defineProperty({ ...malformed.receipt }, "verifiers", {
      get,
    });
    const current = f.fresh();
    for (const [attempt, receipt, now] of [
      [aborted, aborted.receipt, checkedAt],
      [discarded, discarded.receipt, checkedAt],
      [crossed, f.prepare().receipt, checkedAt],
      [malformed, bad, checkedAt],
      [late, late.receipt, responseExpiresAt],
    ] as const) {
      expect(attempt.held.takeTransient(receipt, current, now)).toBeUndefined();
      expect(
        attempt.held.takeTransient(attempt.receipt, current, checkedAt),
      ).toBeUndefined();
    }
    expect(get).not.toHaveBeenCalled();

    const { held, receipt } = f.prepare();
    const result = requireResult(
      held.takeTransient(receipt, current, checkedAt),
    );
    expect(held.takeTransient(receipt, current, checkedAt)).toBeUndefined();
    expect(Object.keys(held)).toEqual([
      "verifiers",
      "takeTransient",
      "discard",
    ]);
    expect(Object.keys(result)).toEqual(["notice", "proofs"]);
    for (const value of [result, result.proofs, held, held.verifiers]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
    for (const value of [result.proofs, held.verifiers]) {
      expect(Object.isFrozen(value.documents)).toBe(true);
      expect(value.documents.every(Object.isFrozen)).toBe(true);
    }

    const proof = result.proofs.documents[0].preview;
    current.storedReview.reviewCommitment.fill(0);
    current.access.scope.assignmentId = id(400);
    expect(result.notice.documents).toHaveLength(2);
    expect(f.verify(receipt, preview(1), proof, current)).toBe(false);
    const { documents } = receipt.verifiers;
    const altered = {
      ...receipt,
      verifiers: { ...receipt.verifiers, documents: [...documents].reverse() },
    };
    expect(f.verify(altered, preview(1), proof)).toBe(false);
    expect(
      f.verify(
        receipt,
        preview(1),
        proof,
        f.fresh(),
        checkedAt,
        controller.signal,
      ),
    ).toBe(false);
    for (const now of [sessionExpiresAt - 1, sessionExpiresAt]) {
      expect(f.verify(receipt, preview(1), proof, f.fresh(now), now)).toBe(
        now < sessionExpiresAt,
      );
    }
  });

  it("prepares only for the exact live initial open-notice request", () => {
    const f = setup();
    const current = f.fresh();
    const signal = new AbortController().signal;
    const operation = randomUUID();
    const invalidRequest = {
      ...f.request,
      proof: f.verifiedTab.commands.logout,
    };
    const stale = {
      ...current,
      access: { ...current.access, checkedAt: checkedText(checkedAt - 1) },
    };
    const future = {
      ...current,
      access: { ...current.access, checkedAt: checkedText(checkedAt + 1) },
    };
    const confirm = setup(fixture(), 0, "final-confirmation");
    const verification = current.locked.state.slot.operationId;
    for (const [session, request, state, op, deadline] of [
      [f, invalidRequest, current, operation, responseExpiresAt],
      [f, f.request, current, verification, responseExpiresAt],
      [f, f.request, current, operation, checkedAt],
      [f, f.request, stale, operation, responseExpiresAt],
      [f, f.request, future, operation, responseExpiresAt],
      [confirm, confirm.request, confirm.fresh(), operation, responseExpiresAt],
    ] as const) {
      expect(
        session.proofs.notice.prepare(
          request,
          state,
          op,
          checkedAt,
          deadline,
          signal,
        ),
      ).toBeUndefined();
    }

    const earlierLock = {
      ...current,
      locked: { ...current.locked, checkedAt: checkedAt - 1 },
    };
    const { held, receipt } = f.prepare(operation, signal, earlierLock);
    expect(held.takeTransient(receipt, current, checkedAt) !== undefined).toBe(
      true,
    );
  });
});
