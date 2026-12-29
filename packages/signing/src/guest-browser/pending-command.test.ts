// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGuestCredentials } from "../guest-credentials.ts";
import type { Challenge, Retained } from "../guest-proofs/contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { loadGuestBrowserBoundary } from "./request-admission.ts";

const authority = "guest.example.test:8443";
const origin = "https://" + authority;
const companyId = randomUUID();
const now = Date.UTC(2026, 11, 28, 12);
const liveUntil = now + 800_000;
const secret = Buffer.alloc(32, 29).toString("base64url");

function pendingCookie(flow: { tab: { flowId: string }; cookie: string }) {
  return `__Secure-oc-guest-pre-${flow.tab.flowId}=${flow.cookie}`;
}

function sessionCookie(flowId: string) {
  return `__Secure-oc-guest-session-${flowId}=gs1.${randomUUID()}.${secret}`;
}

function observation(
  command: string,
  value: object | string,
  csrf: string,
  tab?: string,
  cookie?: string[],
) {
  const body = Buffer.from(
    typeof value === "string" ? value : JSON.stringify(value),
  );
  return {
    method: "POST",
    authority,
    path: "/signing/guest/" + command,
    redirected: false,
    headers: {
      host: [authority],
      origin: [origin],
      "sec-fetch-site": ["same-origin"],
      "sec-fetch-mode": ["cors"],
      "sec-fetch-dest": ["empty"],
      "content-type": ["application/json"],
      "content-length": [String(body.length)],
      "x-opencharter-csrf": [csrf],
      ...(tab === undefined ? {} : { "x-opencharter-guest-tab": [tab] }),
      ...(cookie === undefined ? {} : { cookie }),
    },
    body,
  };
}

function fixture() {
  const broker = loadGuestBrowserBoundary({ origin, keyVersion: 1 });
  const worker = loadGuestProofs({ origin, companyId, keyGeneration: 1 });
  const start = worker.issueStart("signer", now);
  const other = worker.issueStart("viewer", now);
  const { binding, current } = start.durable;
  const { flowId } = binding;
  const scope = {
    companyId,
    envelopeId: randomUUID(),
    reviewRevisionId: randomUUID(),
    assignmentId: randomUUID(),
    purpose: "final-confirmation" as const,
    attemptId: randomUUID(),
  };
  const invitationExpiresAt = now + 60_000;
  const invitation = loadGuestCredentials().issueInvitation(
    scope,
    invitationExpiresAt,
    now,
  );
  const challenge: Challenge = {
    scope,
    invitationId: randomUUID(),
    invitationVerifier: invitation.verifier,
    invitationExpiresAt,
    challengeId: randomUUID(),
    issuedAt: now + 1_000,
    expiresAt: now + 601_000,
  };
  const code = worker.issueCodeEntry(
    binding,
    current,
    challenge,
    liveUntil,
    challenge.issuedAt,
  );
  const cookies = [`theme=dark; ${pendingCookie(other)}`, pendingCookie(start)];
  function request(command: string, body: object | string, csrf: string) {
    return observation(command, body, csrf, start.tab.proof, cookies);
  }
  function verifyRequest() {
    return request(
      "verify",
      { flowId, challengeId: challenge.challengeId, code: "00123456" },
      code.tab.commands.verify,
    );
  }
  return {
    broker,
    worker,
    start,
    other,
    binding,
    current,
    flowId,
    invitation,
    challenge,
    code,
    request,
    verifyRequest,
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

describe("complete guest browser commands", () => {
  it.each(["signer", "viewer"])(
    "admits a bounded %s start with no cookies in the handoff",
    (family) => {
      const { broker, other } = fixture();
      const expiresAt = now + 60_000;
      const proof = broker.issueLandingProof({ family, now, expiresAt });
      const canonical = JSON.stringify({ family });
      const body = canonical.padStart(64, " ");
      const input = observation("start", body, proof, undefined, [
        sessionCookie(other.tab.flowId),
        pendingCookie(other),
      ]);

      const handoff = broker.readGuestCommand(input, now);
      expect(
        handoff?.command === "start" &&
          handoff.origin === origin &&
          handoff.family === family &&
          Object.keys(handoff).length === 3,
      ).toBe(true);
      const atExpiry = broker.readGuestCommand(input, expiresAt);
      expect(atExpiry === undefined).toBe(true);
      const oversized = observation("start", " " + body, proof);
      expect(broker.readGuestCommand(oversized, now) === undefined).toBe(true);
      expect(
        broker.readGuestCommand(
          observation("start", body, proof, "gt1." + secret),
          now,
        ) === undefined,
      ).toBe(true);
      const crossed = { family: family === "signer" ? "viewer" : "signer" };
      expect(
        broker.readGuestCommand(observation("start", crossed, proof), now) ===
          undefined,
      ).toBe(true);
    },
  );

  it("hands each ordinary command and proof tuple to T155", () => {
    const {
      broker,
      worker,
      start,
      binding,
      current,
      flowId,
      invitation,
      challenge,
      code,
      request,
    } = fixture();
    const { challengeId, issuedAt } = challenge;
    const initial = { expiresAt: binding.expiresAt, challenge: null };
    const active = {
      expiresAt: liveUntil,
      challenge: { id: challengeId, state: "pending" as const },
    };

    const calls = [
      {
        command: "redeem",
        body: { flowId, invitation: invitation.credential },
        selector: null,
        stored: current,
        live: initial,
        proof: start.tab.commands.redeem,
      },
      {
        command: "logout",
        body: { flowId, challengeId: null },
        selector: null,
        stored: current,
        live: initial,
        proof: start.tab.commands.logout,
      },
      {
        command: "verify",
        body: { flowId, challengeId, code: "00123456" },
        selector: challengeId,
        stored: code.durable.current,
        live: active,
        proof: code.tab.commands.verify,
      },
      {
        command: "resend",
        body: { flowId, challengeId },
        selector: challengeId,
        stored: code.durable.current,
        live: active,
        proof: code.tab.commands.resend,
      },
      {
        command: "logout",
        body: { flowId, challengeId },
        selector: challengeId,
        stored: code.durable.current,
        live: active,
        proof: code.tab.commands.logout,
      },
    ] as const;
    for (const call of calls) {
      const input = request(call.command, call.body, call.proof);
      const handoff = broker.readGuestCommand(input, issuedAt);
      if (
        !handoff ||
        handoff.command === "start" ||
        handoff.command === "continue"
      ) {
        throw new Error("Missing ordinary command");
      }
      expect(handoff.command).toBe(call.command);
      expect(handoff.request.challengeId).toBe(call.selector);
      expect(handoff.request.cookie === start.cookie).toBe(true);
      expect(handoff.request.tab === start.tab.proof).toBe(true);
      expect(handoff.request.proof === call.proof).toBe(true);
      if (handoff.command === "redeem") {
        expect(handoff.invitation === invitation.credential).toBe(true);
      }
      if (handoff.command === "verify") {
        expect(handoff.code === "00123456").toBe(true);
      }
      expect(
        worker.verifyCurrent(
          binding,
          call.stored,
          handoff.request,
          handoff.command,
          call.live,
          issuedAt,
        ),
      ).toBe(true);
    }
  });

  it("passes the original selector for both continuation sources", () => {
    const {
      broker,
      worker,
      start,
      binding,
      current,
      flowId,
      challenge,
      code,
      request,
    } = fixture();
    const first = code.durable.current;
    const next = {
      ...challenge,
      challengeId: randomUUID(),
      issuedAt: challenge.issuedAt + 1_000,
      expiresAt: challenge.expiresAt + 1_000,
    };
    const second = worker.issueCodeEntry(
      binding,
      first,
      next,
      liveUntil,
      next.issuedAt,
    ).durable.current;

    for (const [source, result, proof, sourceChallengeId] of [
      [current, first, start.tab.commands.continue, null],
      [first, second, code.tab.commands.continue, challenge.challengeId],
    ] as const) {
      const pinned: Retained = {
        source: source.context,
        verifier: source.continue,
        resultInvitationId: result.context.challenge.invitationId,
        resultChallengeId: result.context.challenge.challengeId,
        firstResultGeneration: result.context.generation,
        expiresAt: challenge.invitationExpiresAt,
      };
      const clock = result.context.issuedAt;
      const live = {
        expiresAt: liveUntil,
        challenge: { id: pinned.resultChallengeId, state: "pending" as const },
      };
      for (const selector of [sourceChallengeId, pinned.resultChallengeId]) {
        const input = request(
          "continue",
          { flowId, sourceChallengeId: selector, sequence: 0xffff_ffff },
          proof,
        );
        const handoff = broker.readGuestCommand(input, clock);
        if (handoff?.command !== "continue") {
          throw new Error("Missing continuation");
        }
        expect(handoff.sequence).toBe(0xffff_ffff);
        expect(handoff.request.challengeId).toBe(selector);
        expect(
          worker.verifyRetainedContinue(
            binding,
            pinned,
            result,
            handoff.request,
            live,
            clock,
          ),
        ).toBe(selector === sourceChallengeId);
      }
    }
  });

  it("snapshots the exact request and excludes unrelated cookies", () => {
    const { broker, start, code, challenge, verifyRequest } = fixture();
    const input = verifyRequest();
    const padded = Buffer.concat([
      Buffer.from("prefix"),
      input.body,
      Buffer.from("suffix"),
    ]);
    input.body = padded.subarray(6, -6);
    const handoff = broker.readGuestCommand(input, now);
    if (handoff?.command !== "verify") throw new Error("Missing verification");

    input.body.fill(0);
    input.headers.cookie?.fill("theme=light");
    input.headers["x-opencharter-csrf"][0] = code.tab.commands.resend;
    input.headers.origin[0] = "https://invalid.example.test";
    input.path = "/signing/guest/resend";

    expect(Object.isFrozen(handoff)).toBe(true);
    expect(Object.isFrozen(handoff.request)).toBe(true);
    expect(handoff.command).toBe("verify");
    expect(handoff.code === "00123456").toBe(true);
    expect(handoff.request.origin).toBe(origin);
    expect(handoff.request.flowId).toBe(start.tab.flowId);
    expect(handoff.request.challengeId).toBe(challenge.challengeId);
    expect(handoff.request.cookie === start.cookie).toBe(true);
    expect(handoff.request.tab === start.tab.proof).toBe(true);
    expect(handoff.request.proof === code.tab.commands.verify).toBe(true);
  });

  it("leaves crossed proofs and stages for T155 to deny", () => {
    const { broker, worker, start, other, binding, flowId, code, challenge } =
      fixture();
    const { challengeId, issuedAt } = challenge;
    const state = code.durable.current;
    const live = {
      expiresAt: liveUntil,
      challenge: { id: challengeId, state: "pending" as const },
    };
    for (const [proof, tab, selector, accepted] of [
      [code.tab.commands.logout, start.tab.proof, challengeId, true],
      [code.tab.commands.logout, other.tab.proof, challengeId, false],
      [code.tab.commands.resend, start.tab.proof, challengeId, false],
      [start.tab.commands.logout, start.tab.proof, null, false],
      [code.tab.commands.logout, start.tab.proof, null, false],
    ] as const) {
      const input = observation(
        "logout",
        { flowId, challengeId: selector },
        proof,
        tab,
        [pendingCookie(other) + "; " + pendingCookie(start)],
      );
      const handoff = broker.readGuestCommand(input, issuedAt);
      if (handoff?.command !== "logout") throw new Error("Missing logout");
      expect(handoff.request.cookie === start.cookie).toBe(true);
      expect(handoff.request.tab === tab).toBe(true);
      expect(
        worker.verifyCurrent(
          binding,
          state,
          handoff.request,
          handoff.command,
          live,
          issuedAt,
        ),
      ).toBe(accepted);
    }
  });

  it("rejects noncanonical and unexpected body fields", () => {
    const { broker, flowId, code, challenge, request, invitation } = fixture();
    const { challengeId } = challenge;
    const verify = JSON.stringify({ flowId, challengeId, code: "00123456" });
    for (const invalid of [
      verify.replace('"flowId"', '"flow\\u0049d"'),
      verify.replace('"code"', '"Code"'),
      verify.replace('"code":', '"code":"00123456","code":'),
      verify.replace('"code":', '"__proto__":null,"code":'),
      verify.replace('"00123456"', '"0012345\\u0036"'),
      verify.replace('"00123456"', "12345678"),
      verify.replace("00123456", "123456789"),
      verify.replace("00123456", "1234567x"),
      verify.replace(flowId, "A" + flowId.slice(1)),
      verify.replace(challengeId, "invalid"),
      verify + "\n",
      " " + verify,
      "\ufeff" + verify,
      JSON.stringify({ challengeId, flowId, code: "00123456" }),
      JSON.stringify({ flowId, challengeId }),
      JSON.stringify({ flowId, challengeId, code: "00123456", companyId }),
      JSON.stringify({
        flowId,
        challengeId,
        code: "00123456",
        mailbox: "synthetic",
      }),
      JSON.stringify({
        flowId,
        challengeId,
        code: "00123456",
        operationId: randomUUID(),
      }),
      JSON.stringify({
        flowId,
        challengeId,
        code: "00123456",
        purpose: "sign",
      }),
      JSON.stringify({ flowId, challengeId, code: "00123456", authority }),
    ]) {
      expect(
        broker.readGuestCommand(
          request("verify", invalid, code.tab.commands.verify),
          now,
        ) === undefined,
      ).toBe(true);
    }

    for (const [command, body] of [
      ["redeem", { flowId }],
      [
        "redeem",
        { flowId, invitation: invitation.credential.slice(0, -1) + "_" },
      ],
      ["redeem", { flowId, invitation: invitation.credential, challengeId }],
      ["resend", { flowId, challengeId: null }],
      ["logout", { flowId }],
      ["continue", { flowId, challengeId, sequence: 1 }],
      ["continue", { flowId, sourceChallengeId: null }],
      ["continue", { flowId, sourceChallengeId: null, sequence: 0 }],
      [
        "continue",
        { flowId, sourceChallengeId: null, sequence: 0x1_0000_0000 },
      ],
      ["continue", { flowId, sourceChallengeId: null, sequence: 1.5 }],
      ["continue", { flowId, sourceChallengeId: null, sequence: "1" }],
      [
        "continue",
        `{"flowId":"${flowId}","sourceChallengeId":null,"sequence":1e0}`,
      ],
    ] as const) {
      expect(
        broker.readGuestCommand(
          request(command, body, code.tab.commands.verify),
          now,
        ) === undefined,
      ).toBe(true);
    }
  });

  it("selects one cookie from a bounded multi-tab jar", () => {
    const { broker, start, other, worker, verifyRequest } = fixture();
    const input = verifyRequest();
    const own = pendingCookie(start);
    const separate = pendingCookie(other);
    const ownSession = sessionCookie(start.tab.flowId);
    const separateSession = sessionCookie(other.tab.flowId);
    const session = sessionCookie(worker.issueStart("viewer", now).tab.flowId);
    function withCookies(cookie: string[]) {
      return { ...input, headers: { ...input.headers, cookie } };
    }

    function selectsOwnCookie(cookie: string[]) {
      const handoff = broker.readGuestCommand(withCookies(cookie), now);
      return (
        handoff?.command === "verify" && handoff.request.cookie === start.cookie
      );
    }

    const mixed = [
      separate,
      `theme="dark"; ${separateSession}; ${session}; ${own}`,
    ];
    expect(selectsOwnCookie(mixed)).toBe(true);
    const padding = "x=".padEnd(8192 - separate.length - own.length, "x");
    expect(selectsOwnCookie([separate, padding, own])).toBe(true);
    const others = Array.from({ length: 15 }, () => {
      const flow = worker.issueStart("viewer", now);
      return `${pendingCookie(flow)}; ${sessionCookie(flow.tab.flowId)}`;
    }).join("; ");
    expect(selectsOwnCookie([own, others])).toBe(true);

    for (const fields of [
      [own, others, separate],
      [],
      [separate],
      [session],
      [ownSession],
      [`${own}; ${own}`],
      [own, own],
      [separate, own, separate],
      [own, session, session],
      [own, ownSession],
      [own.replace(start.cookie, other.cookie)],
      [own.replace("=gb1.", "=gs1.")],
      [own.replace("=gb1.", '="gb1.') + '"'],
      [own.slice(0, -1) + "_"],
      [own.replace("__Secure", "__secure")],
      [own.replace(start.tab.flowId, "A" + start.tab.flowId.slice(1))],
      [own.replace("-pre-", "-unknown-")],
      [own, separate, separateSession.slice(0, -1) + "_"],
      [`${own}, ${separate}`],
      [own + "\r\n"],
      [own, "x=" + "x".repeat(8192 - 1 - own.length)],
      [own, ...Array.from({ length: 8 }, (_, index) => `x${index}=ok`)],
    ]) {
      expect(
        broker.readGuestCommand(withCookies(fields), now) === undefined,
      ).toBe(true);
    }
  });

  it("checks route, media, framing and byte limits", () => {
    const { broker, verifyRequest } = fixture();
    const input = verifyRequest();
    const { headers, body } = input;
    const { "content-length": length, ...noLength } = headers;
    const { "content-type": media, ...noMedia } = noLength;
    function withHeaders(overrides: Record<string, string[]>) {
      return { ...input, headers: { ...headers, ...overrides } };
    }
    expect(
      broker.readGuestCommand({ ...input, headers: noLength }, now)?.command,
    ).toBe("verify");

    for (const candidate of [
      { ...input, path: "/signing/guest/resend" },
      { ...input, path: "/signing/guest/%76erify" },
      { ...input, path: "/signing/guest/verify?again" },
      { ...input, redirected: true },
      withHeaders({ origin: ["https://other.example.test"] }),
      { ...input, headers: { ...noMedia, "content-length": length } },
      withHeaders({ "content-type": [...media, ...media] }),
      withHeaders({ "content-type": ["application/json; charset=utf-8"] }),
      withHeaders({ "content-encoding": ["gzip"] }),
      withHeaders({ "content-length": [...length, ...length] }),
      withHeaders({ "content-length": ["0" + length[0]] }),
      withHeaders({ "content-length": [String(body.length + 1)] }),
      withHeaders({ "content-length": [String(body.length - 1)] }),
      { ...input, headers: noLength, body: Buffer.alloc(65_537) },
      { ...input, body: new Uint8Array(body.length).fill(0xff) },
      { ...input, body: new Uint8Array(new SharedArrayBuffer(body.length)) },
      { ...input, body: body.toString("utf8") },
      { ...input, body: body.buffer },
      { ...input, body: new Proxy(body, {}) },
      withHeaders({ "x-opencharter-guest-tab": ["gc1." + secret] }),
      withHeaders({ "x-opencharter-csrf": ["gt1." + secret] }),
    ]) {
      expect(broker.readGuestCommand(candidate, now) === undefined).toBe(true);
    }
    const detached = Uint8Array.from(body);
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    const detachedInput = { ...input, body: detached };
    const admitted = broker.readGuestCommand(detachedInput, now);
    expect(admitted === undefined).toBe(true);
  });
});
