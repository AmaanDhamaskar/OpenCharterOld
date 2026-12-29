// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGuestBrowserBoundary } from "../guest-browser/request-admission.ts";
import { loadGuestCredentials } from "../guest-credentials.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  verificationResultDigest,
  type VerificationResult,
  type VerifyWorker,
} from "./contracts.ts";
import { respondToGuestVerification } from "./response.ts";

const authority = "guest.example.test:8443";
const origin = "https://" + authority;
const startAt = 1_000_000;
const verifiedAt = startAt + 1_100;
const replyAt = verifiedAt + 500;
const deadline = replyAt + 2_000;
const expiresAt = verifiedAt + 900_000;

function fixture() {
  const scope = {
    companyId: randomUUID(),
    envelopeId: randomUUID(),
    reviewRevisionId: randomUUID(),
    assignmentId: randomUUID(),
    purpose: "sign" as const,
    attemptId: null,
  };
  const proofs = loadGuestProofs({
    companyId: scope.companyId,
    origin,
    keyGeneration: 1,
  });
  const browser = loadGuestBrowserBoundary({ origin, keyVersion: 1 });
  const credentials = loadGuestCredentials(1);
  const verified = proofs.verifiedFlow(1);
  const start = proofs.issueStart("signer", startAt);
  const unrelated = proofs.issueStart("viewer", startAt);
  const { binding, current } = start.durable;
  const { cookieVerifier, tabVerifier, ...anchor } = binding;
  const { flowId } = anchor;
  const invitationExpiresAt = startAt + 90_000;
  const invitation = credentials.issueInvitation(
    scope,
    invitationExpiresAt,
    startAt,
  );
  const challengeId = randomUUID();
  const challenge = {
    scope,
    invitationId: randomUUID(),
    invitationExpiresAt,
    invitationVerifier: invitation.verifier,
    challengeId,
    issuedAt: startAt + 1_000,
    expiresAt: startAt + 60_000,
  };
  const authorityExpiresAt = expiresAt + 1_000;
  const codeEntry = proofs.issueCodeEntry(
    { ...anchor, cookieVerifier, tabVerifier },
    current,
    challenge,
    authorityExpiresAt,
    challenge.issuedAt,
  );
  const body = Buffer.from(
    JSON.stringify({ flowId, challengeId, code: "00123456" }),
  );
  const handoff = browser.readGuestCommand(
    {
      method: "POST",
      authority,
      path: "/signing/guest/verify",
      redirected: false,
      headers: {
        host: [authority],
        origin: [origin],
        "content-type": ["application/json"],
        "content-length": [String(body.length)],
        "x-opencharter-csrf": [codeEntry.tab.commands.verify],
        "x-opencharter-guest-tab": [start.tab.proof],
        cookie: [
          `__Secure-oc-guest-pre-${unrelated.tab.flowId}=${unrelated.cookie}`,
          `__Secure-oc-guest-pre-${flowId}=${start.cookie}`,
        ],
      },
      body,
    },
    verifiedAt,
  );
  if (handoff?.command !== "verify") {
    throw new Error("Synthetic verification admission failed.");
  }

  const source = codeEntry.durable.current.context;
  const operationId = randomUUID();
  const target = {
    ...scope,
    command: "verify_code",
    operationId,
    challengeId,
    loginRole: "signing_guest",
  };

  const transaction = {
    backendPid: 1234,
    xid: "4294967312",
    loginRole: target.loginRole,
  };

  function success(
    request: Parameters<VerifyWorker>[0],
    sessionExpiresAt = expiresAt,
  ) {
    const { credential, sessionId, verifier } = credentials.issueSession(
      { scope, challengeId, expiresAt: sessionExpiresAt },
      verifiedAt,
    );
    const slot = {
      anchor,
      source,
      command: "verify",
      operationId,
      credentialKeyVersion: 1,
    };
    const session = {
      id: sessionId,
      keyVersion: 1,
      expiresAt: sessionExpiresAt,
      verifier,
    };
    const prepared = verified.prepare(
      {
        binding,
        current: codeEntry.durable.current,
        request: request.request,
        locked: {
          slot,
          authorityExpiresAt,
          flowState: "code",
          invitationState: "redeemed",
          challengeState: "pending",
        },
        session,
      },
      credential,
      verifiedAt,
    );
    if (!prepared) throw new Error("Synthetic session preparation failed.");

    const committedSession = { ...session };
    const tab = prepared.takeTransient(
      { ...prepared.durable },
      {
        slot,
        session: committedSession,
        authorityExpiresAt,
        generation: source.generation + 1,
        verifiedAt,
        issuedAt: verifiedAt + 1,
        flowState: "verified",
        invitationState: "redeemed",
        challengeState: "consumed",
        sessionState: "active",
      },
      replyAt,
    );
    if (
      !tab ||
      !credentials.verifySession(
        credential,
        { scope, challengeId, expiresAt: committedSession.expiresAt },
        committedSession.verifier,
        replyAt,
      )
    ) {
      throw new Error("Synthetic committed projection failed.");
    }
    return {
      ...correlate(request),
      result: {
        outcome: "session_created" as const,
        expiresAt: committedSession.expiresAt,
        sessionId: committedSession.id,
        cookie: credential,
        tab,
      },
    };
  }

  function correlate({ requestId }: Parameters<VerifyWorker>[0]) {
    return { requestId, origin, flowId };
  }

  function pin(request: Parameters<VerifyWorker>[0], expiresAt = deadline) {
    return { ...correlate(request), target, transaction, expiresAt };
  }

  function confirmation(
    reply: ReturnType<typeof correlate> & { result: VerificationResult },
  ) {
    const { result, ...correlation } = reply;
    return {
      ...correlation,
      source: "original",
      commandTag: "COMMIT",
      readyStatus: "I",
      target,
      transaction,
      outcome: result.outcome,
      resultDigest: verificationResultDigest(result),
    };
  }

  const controller = new AbortController();
  let now = replyAt;
  const options = {
    trustedNow: () => now,
    requestExpiresAt: replyAt + 10_000,
    signal: controller.signal,
  };

  return {
    start,
    proofs,
    challenge,
    codeEntry,
    handoff,
    flowId,
    authorityExpiresAt,
    options,
    controller,
    pin,
    success,
    correlate,
    confirmation,
    setNow(value: number) {
      now = value;
    },
  };
}

function expectPrivacy(response: Response) {
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(response.headers.get("Content-Type")).toBe(
    "application/json; charset=utf-8",
  );
}

async function expectUnavailable(response: Response) {
  expectPrivacy(response);
  expect(response.status).toBe(400);
  expect(response.headers.getSetCookie().length).toBe(0);
  expect((await response.text()) === '{"error":"Unable to continue."}').toBe(
    true,
  );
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

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("guest verification reply", () => {
  it("sets the exact cookies and returns T189 proofs", async () => {
    const f = fixture();
    let expected: ReturnType<typeof f.success> | undefined;
    let workerSignal: AbortSignal | undefined;
    const response = await respondToGuestVerification(
      f.handoff,
      f.options,
      async (request, exchange) => {
        workerSignal = exchange.signal;
        expect(request.code === f.handoff.code).toBe(true);
        expect(request.request.cookie === f.start.cookie).toBe(true);
        exchange.pin(f.pin(request));
        expected = f.success(request);
        exchange.confirm(f.confirmation(expected));
        return expected;
      },
    );
    if (!expected) throw new Error("Synthetic worker did not run.");

    expectPrivacy(response);
    expect(response.status).toBe(200);
    const { result } = expected;
    const attributes =
      "Secure; HttpOnly; SameSite=Strict; Path=/signing/guest/";
    const cookies = response.headers.getSetCookie();
    expect(cookies.length).toBe(2);
    expect(
      cookies[0] ===
        `__Secure-oc-guest-session-${f.flowId}=${result.cookie}; ${attributes}; Max-Age=899`,
    ).toBe(true);
    expect(
      cookies[1] ===
        `__Secure-oc-guest-pre-${f.flowId}=; ${attributes}; Max-Age=0`,
    ).toBe(true);
    const body = await response.text();
    expect(body === JSON.stringify(result.tab)).toBe(true);
    expect(body.includes(result.cookie)).toBe(false);
    const confirmation = f.confirmation(expected);
    expect(body.includes(confirmation.target.operationId)).toBe(false);
    expect(body.includes(confirmation.transaction.xid)).toBe(false);
    expect(body.includes(confirmation.resultDigest)).toBe(false);
    expect(workerSignal?.aborted).toBe(true);
  });

  it("rotates T176 proofs for the same challenge", async () => {
    const f = fixture();
    const rotated = f.proofs.issueCodeEntry(
      f.start.durable.binding,
      f.codeEntry.durable.current,
      f.challenge,
      f.authorityExpiresAt,
      verifiedAt,
    );
    const response = await respondToGuestVerification(
      f.handoff,
      f.options,
      async (request, exchange) => {
        exchange.pin(f.pin(request));
        const reply = {
          ...f.correlate(request),
          result: {
            outcome: "metered_denial" as const,
            eligible: true as const,
            codeEntry: { tab: rotated.tab, expiresAt: deadline },
          },
        };
        exchange.confirm(f.confirmation(reply));
        return reply;
      },
    );
    expectPrivacy(response);
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie().length).toBe(0);
    expect((await response.text()) === JSON.stringify(rotated.tab)).toBe(true);
    expect(
      rotated.tab.commands.verify === f.codeEntry.tab.commands.verify,
    ).toBe(false);
  });

  it.each([
    "wrong request",
    "wrong origin",
    "wrong flow",
    "wrong operation",
    "wrong challenge",
    "crossed login",
    "crossed backend",
    "crossed transaction",
    "crossed session",
    "paired session swap",
    "changed session expiry",
    "historical",
    "lost readiness",
    "rollback",
    "conflicting outcome",
    "duplicate reply",
    "duplicate pin",
    "duplicate confirmation",
    "extra private field",
    "no pin",
    "no confirmation",
    "subsecond cookie",
    "late reply",
    "backward clock",
    "canceled after commit",
  ])("uses the same unavailable response for %s", async (fault) => {
    const f = fixture();
    const response = await respondToGuestVerification(
      f.handoff,
      f.options,
      async (request, exchange) => {
        const pin = f.pin(request);
        if (fault !== "no pin") exchange.pin(pin);
        if (fault === "duplicate pin") exchange.pin(pin);
        const reply = f.success(
          request,
          fault === "subsecond cookie" ? replyAt + 999 : expiresAt,
        );
        const confirmation = f.confirmation(reply);

        switch (fault) {
          case "wrong operation":
            exchange.confirm({
              ...confirmation,
              target: { ...pin.target, operationId: randomUUID() },
            });
            return reply;
          case "wrong challenge":
            exchange.confirm({
              ...confirmation,
              target: { ...pin.target, challengeId: randomUUID() },
            });
            return reply;
          case "crossed login":
            exchange.confirm({
              ...confirmation,
              target: { ...pin.target, loginRole: "other_guest" },
            });
            return reply;
          case "crossed backend":
            exchange.confirm({
              ...confirmation,
              transaction: {
                ...confirmation.transaction,
                backendPid: confirmation.transaction.backendPid + 1,
              },
            });
            return reply;
          case "crossed transaction":
            exchange.confirm({
              ...confirmation,
              transaction: { ...confirmation.transaction, xid: "4294967313" },
            });
            return reply;
          case "historical":
            exchange.confirm({ ...confirmation, source: "recovery" });
            return reply;
          case "lost readiness":
            exchange.confirm({ ...confirmation, readyStatus: null });
            return reply;
          case "rollback":
            exchange.confirm({ ...confirmation, commandTag: "ROLLBACK" });
            return reply;
          case "conflicting outcome":
            exchange.confirm({ ...confirmation, outcome: "metered_denial" });
            return reply;
          case "no confirmation":
            return reply;
        }

        exchange.confirm(confirmation);
        switch (fault) {
          case "wrong request":
            return { ...reply, requestId: randomUUID() };
          case "wrong origin":
            return { ...reply, origin: "https://other.example.test" };
          case "wrong flow":
            return { ...reply, flowId: randomUUID() };
          case "crossed session":
            return {
              ...reply,
              result: { ...reply.result, sessionId: randomUUID() },
            };
          case "paired session swap": {
            const { cookie, sessionId } = f.success(request).result;
            return { ...reply, result: { ...reply.result, cookie, sessionId } };
          }
          case "changed session expiry":
            return {
              ...reply,
              result: { ...reply.result, expiresAt: expiresAt - 1_000 },
            };
          case "duplicate confirmation":
            exchange.confirm(confirmation);
            break;
          case "duplicate reply":
            return [reply, reply];
          case "extra private field":
            return {
              ...reply,
              result: { ...reply.result, diagnostic: "synthetic" },
            };
          case "late reply":
            f.setNow(deadline);
            break;
          case "backward clock":
            f.setNow(replyAt - 1);
            break;
          case "canceled after commit":
            f.controller.abort();
            break;
        }
        return reply;
      },
    );
    await expectUnavailable(response);
  });

  it.each([
    "exhausted",
    "other challenge",
    "stale proofs",
    "mixed generation",
    "expired bundle",
  ])("does not release a denial bundle for %s", async (fault) => {
    const f = fixture();
    const rotated = f.proofs.issueCodeEntry(
      f.start.durable.binding,
      f.codeEntry.durable.current,
      f.challenge,
      f.authorityExpiresAt,
      verifiedAt,
    );
    const response = await respondToGuestVerification(
      f.handoff,
      f.options,
      async (request, exchange) => {
        exchange.pin(f.pin(request));
        const reply = {
          ...f.correlate(request),
          result: {
            outcome: "metered_denial" as const,
            eligible: true as const,
            codeEntry: {
              tab: rotated.tab,
              expiresAt: fault === "expired bundle" ? replyAt : deadline,
            },
          },
        };
        exchange.confirm(f.confirmation(reply));
        const tab = {
          ...rotated.tab,
          challengeId:
            fault === "other challenge"
              ? randomUUID()
              : f.challenge.challengeId,
          commands:
            fault === "mixed generation"
              ? {
                  ...rotated.tab.commands,
                  logout: f.codeEntry.tab.commands.logout,
                }
              : fault === "stale proofs"
                ? f.codeEntry.tab.commands
                : rotated.tab.commands,
        };
        return {
          ...reply,
          result: {
            ...reply.result,
            eligible: fault !== "exhausted",
            codeEntry: { ...reply.result.codeEntry, tab },
          },
        };
      },
    );
    await expectUnavailable(response);
  });

  it("skips dispatch after cancellation or expiry", async () => {
    const f = fixture();
    const worker = vi.fn(async () => undefined);
    await expectUnavailable(
      await respondToGuestVerification(
        f.handoff,
        { ...f.options, requestExpiresAt: replyAt },
        worker,
      ),
    );
    const canceled = fixture();
    canceled.controller.abort();
    await expectUnavailable(
      await respondToGuestVerification(
        canceled.handoff,
        canceled.options,
        worker,
      ),
    );
    expect(worker.mock.calls.length).toBe(0);
  });

  it("aborts at the pinned deadline and dispatches once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const f = fixture();
    let signal: AbortSignal | undefined;
    const worker = vi.fn<VerifyWorker>(async (request, exchange) => {
      signal = exchange.signal;
      exchange.pin(f.pin(request, replyAt + 50));
      return new Promise(() => {});
    });
    const first = respondToGuestVerification(f.handoff, f.options, worker);
    await expectUnavailable(
      await respondToGuestVerification(f.handoff, f.options, worker),
    );
    await vi.advanceTimersByTimeAsync(60);
    await expectUnavailable(await first);
    await expectUnavailable(
      await respondToGuestVerification(f.handoff, f.options, worker),
    );
    expect(signal?.aborted).toBe(true);
    expect(worker.mock.calls.length).toBe(1);
  });
});
