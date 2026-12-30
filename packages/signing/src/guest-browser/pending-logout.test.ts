// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGuestCredentials } from "../guest-credentials.ts";
import type { Challenge } from "../guest-proofs/contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  pendingLogoutReply,
  type PendingLogoutAdapter,
} from "./pending-logout-contracts.ts";
import { respondToPendingGuestLogout } from "./pending-logout-response.ts";
import { loadPendingGuestLogoutWorker } from "./pending-logout-worker.ts";
import { loadGuestBrowserBoundary } from "./request-admission.ts";
import { authority, origin, sessionCookie } from "./session-command.fixture.ts";

const startedAt = 1_000_000;
const challengeAt = startedAt + 1_000;
const challengeExpiresAt = challengeAt + 600_000;
const stages = ["redeem", "code"] as const;
const purposes = ["sign", "view"] as const;
type Stage = (typeof stages)[number];

const faults = [
  "retired challenge",
  "incorrect challenge",
  "changed projection",
  "stale clock",
  "wrong login",
  "wrong role",
  "crossed proof check",
  "crossed commit",
  "wrong commit tag",
  "non-idle commit",
  "recovered commit",
  "rollback",
  "lost commit",
  "repeated finish",
  "repeated commit",
  "deadline during prepare",
  "deadline before finish",
  "deadline before commit",
  "cancellation during lookup",
  "cancellation after commit",
] as const;
type Fault = (typeof faults)[number];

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

function fixture(
  stage: Stage,
  purpose: (typeof purposes)[number] = "sign",
  fault?: Fault,
) {
  const config = {
    companyId: randomUUID(),
    origin,
    purpose,
    servicePrincipalId: randomUUID(),
    authorityExpiresAt: startedAt + 880_000,
    credentialKeyVersion: 1,
    proofKeyGeneration: 1,
    loginRole: "guest_fixture",
    executionRole: "guest_logout_fixture",
  };
  const family = purpose === "sign" ? "signer" : "viewer";
  const broker = loadGuestBrowserBoundary({ origin, keyVersion: 1 });
  const proofs = loadGuestProofs({
    companyId: config.companyId,
    origin,
    keyGeneration: config.proofKeyGeneration,
  });
  const start = proofs.issueStart(family, startedAt);
  const other = proofs.issueStart(family, startedAt);
  const { binding, current } = start.durable;
  const { flowId } = binding;
  const scope = {
    companyId: config.companyId,
    envelopeId: randomUUID(),
    reviewRevisionId: randomUUID(),
    assignmentId: randomUUID(),
    purpose,
    attemptId: null,
  };
  const invitationExpiresAt = startedAt + 60_000;
  const invitation = loadGuestCredentials().issueInvitation(
    scope,
    invitationExpiresAt,
    startedAt,
  );
  const challenge: Challenge = {
    scope,
    invitationId: randomUUID(),
    invitationVerifier: invitation.verifier,
    invitationExpiresAt,
    challengeId: randomUUID(),
    issuedAt: challengeAt,
    expiresAt: challengeExpiresAt,
  };
  const code = proofs.issueCodeEntry(
    binding,
    current,
    challenge,
    binding.expiresAt,
    challengeAt,
  );
  const rotated = proofs.issueCodeEntry(
    binding,
    code.durable.current,
    challenge,
    binding.expiresAt,
    challengeAt + 1_000,
  );
  const codeHint = {
    binding,
    current: rotated.durable.current,
    retained: null,
    correlation: {
      operationId: randomUUID(),
      issuanceCommandId: randomUUID(),
      credentialKeyVersion: config.credentialKeyVersion,
    },
  };
  const originalHint = stage === "redeem" ? start.durable : codeHint;
  const physical = {
    backendPid: 123,
    xid: "4294967312",
    loginRole: config.loginRole,
  };
  const controller = new AbortController();
  let now = challengeExpiresAt + 1;
  const requestExpiresAt = now + 10_000;
  const options = {
    trustedNow: () => now,
    requestExpiresAt,
    signal: controller.signal,
  };
  const phases: string[] = [];
  let active = true;
  let redacted = true;

  function admit({
    target = stage,
    proof = target === "redeem"
      ? start.tab.commands.logout
      : rotated.tab.commands.logout,
    tab = start.tab.proof,
    bindingCookie = start.cookie,
    path = "logout",
    allowedOrigin = origin,
  }: {
    target?: Stage;
    proof?: string;
    tab?: string;
    bindingCookie?: string;
    path?: string;
    allowedOrigin?: string;
  } = {}) {
    const challengeId = target === "redeem" ? null : challenge.challengeId;
    const body = Buffer.from(JSON.stringify({ flowId, challengeId }));
    return broker.readGuestCommand(
      {
        method: "POST",
        authority,
        path: "/signing/guest/" + path,
        redirected: false,
        headers: {
          host: [authority],
          origin: [allowedOrigin],
          "content-type": ["application/json"],
          "content-length": [String(body.length)],
          "sec-fetch-site": ["same-origin"],
          "sec-fetch-mode": ["cors"],
          "sec-fetch-dest": ["empty"],
          "x-opencharter-csrf": [proof],
          "x-opencharter-guest-tab": [tab],
          cookie: [
            "theme=dark; __Secure-oc-guest-pre-" +
              other.tab.flowId +
              "=" +
              other.cookie,
            "__Secure-oc-guest-pre-" + flowId + "=" + bindingCookie,
            sessionCookie(
              other.tab.flowId,
              "gs1." +
                randomUUID() +
                "." +
                Buffer.alloc(32).toString("base64url"),
            ),
          ],
        },
        body,
      },
      now,
    );
  }

  const adapter: PendingLogoutAdapter = {
    async readStart(selector, signal) {
      phases.push("read start");
      if (fault === "cancellation during lookup") {
        controller.abort();
        return new Promise<never>(() => {});
      }
      if (
        active &&
        stage === "redeem" &&
        !signal.aborted &&
        selector.flowId === flowId
      ) {
        return start.durable;
      }
    },
    async readCode(selector, signal) {
      phases.push("read code");
      if (
        active &&
        stage === "code" &&
        !signal.aborted &&
        selector.flowId === flowId
      ) {
        return codeHint;
      }
    },
    async runLocked(selector, use, guard) {
      const checkedAt = fault === "stale clock" ? now - 1 : now;
      const eligibleUntil =
        selector.stage === "redeem"
          ? config.authorityExpiresAt
          : config.authorityExpiresAt - 1_000;
      const live = {
        expiresAt: eligibleUntil,
        challenge: {
          id:
            fault === "incorrect challenge"
              ? randomUUID()
              : challenge.challengeId,
          state: fault === "retired challenge" ? "retired" : "exhausted",
        },
      };
      const proofCheck = {
        command: "logout",
        operationId:
          fault === "crossed proof check" ? randomUUID() : selector.operationId,
        sourceOrChallengeId: selector.challengeId,
        transactionId: physical.xid,
        backend: physical.backendPid,
        login: physical.loginRole,
        role: fault === "wrong role" ? "wrong_role" : config.executionRole,
        checkedAt,
        eligibleUntil,
        ...(selector.stage === "redeem"
          ? { stage: "redeem", projection: "a".repeat(64) }
          : {
              sequence: null,
              companyId: config.companyId,
              origin,
              flowId,
              purpose,
              proofKeyGeneration: config.proofKeyGeneration,
              credentialKeyVersion: config.credentialKeyVersion,
              servicePrincipalId: config.servicePrincipalId,
              authorityExpiresAt: config.authorityExpiresAt,
              generation: codeHint.current.context.generation,
              live,
              correlation: codeHint.correlation,
            }),
      };
      let finished = false;
      try {
        await use(
          fault === "wrong login"
            ? { ...physical, loginRole: "other" }
            : physical,
          {
            async prepare(hint) {
              phases.push("prepare");
              redacted &&= same(hint, originalHint);
              const entry = structuredClone(originalHint);
              if (fault === "changed projection") {
                entry.binding.cookieVerifier =
                  other.durable.binding.cookieVerifier;
              }
              if (fault === "deadline during prepare") now = requestExpiresAt;
              return {
                checkedAt,
                eligibleUntil,
                entry,
                proofCheck,
                ...(selector.stage === "code" ? { live } : {}),
              };
            },
            async finish(verdict, beforeSubmit) {
              if (fault === "deadline before finish") now = requestExpiresAt;
              beforeSubmit();
              if (fault === "repeated finish") beforeSubmit();
              redacted &&= same(verdict, { ...proofCheck, verified: true });
              phases.push("finish");
              finished = true;
              return { status: "revoked" };
            },
          },
        );
        if (fault === "rollback") return undefined;
        if (fault === "deadline before commit") now = requestExpiresAt;
        guard.beforeCommit();
        if (fault === "repeated commit") guard.beforeCommit();
        if (!finished) throw new Error("Synthetic finish required.");
        phases.push("commit");
        active = false;
        if (fault === "cancellation after commit") controller.abort();
        if (fault === "lost commit") return undefined;
        return {
          selector:
            fault === "crossed commit"
              ? { ...selector, flowId: other.tab.flowId }
              : selector,
          transaction: physical,
          source: fault === "recovered commit" ? "recovered" : "original",
          commandTag: fault === "wrong commit tag" ? "ROLLBACK" : "COMMIT",
          readyStatus: fault === "non-idle commit" ? "T" : "I",
        };
      } finally {
        phases.push("closed");
      }
    },
  };
  const worker = loadPendingGuestLogoutWorker(config, adapter);
  return {
    admit,
    flowId,
    respond: (handoff = admit(), dispatch = worker) =>
      respondToPendingGuestLogout(handoff, options, dispatch),
    worker,
    phases,
    redacted: () => redacted,
    wrongTab: other.tab.proof,
    crossedCookie: "gb1." + flowId + "." + other.cookie.split(".")[2],
    staleLogout: code.tab.commands.logout,
    verifyProof: rotated.tab.commands.verify,
    startProof: start.tab.commands.logout,
  };
}

function expectPrivate(response: Response) {
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("content-security-policy")).toBe(
    "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
  );
}

async function expectUnavailable(response: Response) {
  expect(response.status).toBe(400);
  expect(response.headers.getSetCookie()).toEqual([]);
  expect(await response.text()).toBe('{"error":"Unable to continue."}');
  expectPrivate(response);
}

describe.each(stages)("pending %s logout", (stage) => {
  it.each(purposes)("expires only the confirmed %s flow", async (purpose) => {
    const f = fixture(stage, purpose);
    const handoff = f.admit();
    expect(handoff?.command).toBe("logout");
    const response = await f.respond(handoff);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expectPrivate(response);
    const suffix =
      "=; Secure; HttpOnly; SameSite=Strict; Path=/signing/guest/; Max-Age=0";
    expect(response.headers.getSetCookie()).toEqual([
      "__Secure-oc-guest-session-" + f.flowId + suffix,
      "__Secure-oc-guest-pre-" + f.flowId + suffix,
    ]);
    const read = stage === "redeem" ? "read start" : "read code";
    expect(f.phases).toEqual([read, "prepare", "finish", "commit", "closed"]);
    expect(f.redacted()).toBe(true);
    await expectUnavailable(await f.respond(handoff));
    expect(f.phases).toHaveLength(5);
    await expectUnavailable(await f.respond());
    expect(f.phases.slice(5)).toEqual([read]);
  });

  it("rejects a crossed stage without trying the current stage", async () => {
    const f = fixture(stage);
    const target = stage === "redeem" ? "code" : "redeem";
    await expectUnavailable(await f.respond(f.admit({ target })));
    const read = target === "redeem" ? "read start" : "read code";
    expect(f.phases).toEqual([read]);
  });
});

it("rejects crossed or stale proofs and other commands", async () => {
  const f = fixture("code");
  for (const patch of [
    { tab: f.wrongTab },
    { bindingCookie: f.crossedCookie },
    { proof: f.staleLogout },
    { proof: f.verifyProof },
    { proof: f.startProof },
  ]) {
    const handoff = f.admit(patch);
    expect(handoff?.command).toBe("logout");
    await expectUnavailable(await f.respond(handoff));
  }
  expect(f.phases).toEqual(Array(5).fill("read code"));
});

it("dispatches only a T166 logout admission", async () => {
  const f = fixture("code");
  const denied = f.admit({ allowedOrigin: "https://other.example.test" });
  expect(denied === undefined).toBe(true);
  const wrong = f.admit({ path: "open-notice" });
  expect(wrong === undefined).toBe(true);
  let dispatches = 0;
  await expectUnavailable(
    await respondToPendingGuestLogout(
      denied,
      {
        trustedNow: () => startedAt,
        requestExpiresAt: startedAt + 1_000,
        signal: new AbortController().signal,
      },
      async () => {
        dispatches++;
        return undefined;
      },
    ),
  );
  expect(dispatches).toBe(0);
  expect(f.phases).toEqual([]);
});

it("rejects a revoked reply without confirmation", async () => {
  const f = fixture("redeem");
  const suppressConfirmation = vi.fn();
  let reply: unknown;
  const response = await f.respond(f.admit(), async (dispatch, exchange) => {
    reply = await f.worker(dispatch, {
      ...exchange,
      confirm: suppressConfirmation,
    });
    return reply;
  });
  expect(suppressConfirmation).toHaveBeenCalledTimes(1);
  expect(pendingLogoutReply.safeParse(reply).success).toBe(true);
  await expectUnavailable(response);
});

it("rejects confirmation from a different logout exchange", async () => {
  const first = fixture("code");
  let firstReply: unknown;
  const confirmed = await first.respond(
    first.admit(),
    async (dispatch, exchange) => {
      firstReply = await first.worker(dispatch, exchange);
      return firstReply;
    },
  );
  expect(confirmed.status).toBe(204);
  expect(pendingLogoutReply.safeParse(firstReply).success).toBe(true);

  const second = fixture("code");
  let secondReply: unknown;
  const response = await second.respond(
    second.admit(),
    async (dispatch, exchange) => {
      secondReply = await second.worker(dispatch, exchange);
      return firstReply;
    },
  );
  expect(pendingLogoutReply.safeParse(secondReply).success).toBe(true);
  await expectUnavailable(response);
});

it.each(faults)("withholds cookie expiry on %s", async (fault) => {
  const stage =
    fault === "cancellation during lookup" || fault === "changed projection"
      ? "redeem"
      : "code";
  const f = fixture(stage, "view", fault);
  await expectUnavailable(await f.respond());
  expect(f.redacted()).toBe(true);
  if (fault === "lost commit") {
    expect(f.phases).toEqual([
      "read code",
      "prepare",
      "finish",
      "commit",
      "closed",
    ]);
    await expectUnavailable(await f.respond());
    expect(f.phases.slice(5)).toEqual(["read code"]);
  }
  if (fault === "rollback") {
    expect(f.phases).toEqual(["read code", "prepare", "finish", "closed"]);
  }
});
