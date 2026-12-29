// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { selectPendingCookie } from "../guest-browser/pending-cookie.ts";
import { loadGuestBrowserBoundary } from "../guest-browser/request-admission.ts";
import type { Challenge, Family } from "../guest-proofs/contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { respondToGuestStart } from "./response.ts";
import { loadGuestStartWorker } from "./worker.ts";

const authority = "guest.example.test:8443";
const origin = "https://" + authority;
const settings = { companyId: randomUUID(), origin, keyGeneration: 2 };
const now = Date.UTC(2026, 11, 28, 12);
const expiresAt = now + 900_000;
const admission = { command: "start", family: "signer", origin };
const dispatchInput = { ...admission, operationId: randomUUID() };

type Create = Parameters<typeof loadGuestStartWorker>[2];
type Creation = Parameters<Create>[0];
type Tab = ReturnType<ReturnType<typeof loadGuestProofs>["issueStart"]>["tab"];

function committed(input: Creation) {
  return {
    operationId: input.operationId,
    flowId: input.flowId,
    creation: "create_signing_guest_start",
    outcome: "committed",
  };
}

function admitted(family: Family) {
  const boundary = loadGuestBrowserBoundary({ origin, keyVersion: 1 });
  const proof = boundary.issueLandingProof({
    family,
    expiresAt: now + 60_000,
    now,
  });
  return boundary.readGuestCommand(
    {
      method: "POST",
      authority,
      path: "/signing/guest/start",
      redirected: false,
      headers: {
        origin: [origin],
        "content-type": ["application/json"],
        "x-opencharter-csrf": [proof],
      },
      body: new TextEncoder().encode(JSON.stringify({ family })),
    },
    now,
  );
}

function deferredCommit() {
  let finish!: (result: unknown) => void;
  const pending = new Promise<unknown>((resolve) => {
    finish = resolve;
  });
  const create = vi.fn<Create>(() => pending);
  return { create, finish };
}

// Keep private values out of assertion diagnostics, including on regressions.
function expectMatch(actual: unknown, expected: unknown) {
  expect(isDeepStrictEqual(actual, expected)).toBe(true);
}

function readTab(body: string): Tab {
  try {
    return JSON.parse(body);
  } catch {
    throw new Error("Invalid start response body");
  }
}

function headersArePrivate(response: Response) {
  expectMatch(response.headers.get("cache-control"), "private, no-store");
  expectMatch(response.headers.get("referrer-policy"), "no-referrer");
  expectMatch(
    response.headers.get("content-security-policy"),
    "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
  );
  expectMatch(response.headers.get("x-content-type-options"), "nosniff");
  expectMatch(
    response.headers.get("content-type"),
    "application/json; charset=utf-8",
  );
  expect(response.headers.has("location")).toBe(false);
}

async function expectUnavailable(response: Response) {
  headersArePrivate(response);
  expect(response.status).toBe(400);
  expect(response.headers.getSetCookie().length).toBe(0);
  expect((await response.text()) === '{"error":"Unable to continue."}').toBe(
    true,
  );
}

beforeEach(() => {
  const proofKey = randomBytes(32).toString("base64");
  const landingKey = randomBytes(32).toString("base64");
  vi.stubEnv("APP_SIGNING_GUEST_PROOF_KEY", proofKey);
  vi.stubEnv("APP_SIGNING_GUEST_LANDING_KEY", landingKey);
});
afterEach(() => vi.unstubAllEnvs());

describe("committed guest start response", () => {
  it.each(["signer", "viewer"] as const)(
    "projects exactly one committed %s binding to T120 and T155",
    async (family) => {
      const create = vi.fn<Create>(async (input) => committed(input));
      const begin = loadGuestStartWorker(settings, () => now, create);
      const dispatch = vi.fn(async (input: unknown) => {
        return begin(input)?.complete();
      });
      const response = await respondToGuestStart(
        admitted(family),
        () => now + 1_001,
        dispatch,
      );
      expect(dispatch.mock.calls.length).toBe(1);
      expect(create.mock.calls.length).toBe(1);
      headersArePrivate(response);
      expect(response.status).toBe(200);
      const body = await response.text();
      const tab = readTab(body);
      expectMatch(Object.keys(tab), ["flowId", "proof", "commands"]);
      expectMatch(Object.keys(tab.commands), ["redeem", "continue", "logout"]);

      const [setCookie] = response.headers.getSetCookie();
      expect(response.headers.getSetCookie().length).toBe(1);
      const [pair, ...attributes] = setCookie.split("; ");
      expect(
        pair.startsWith("__Secure-oc-guest-pre-" + tab.flowId + "=gb1."),
      ).toBe(true);
      expectMatch(attributes, [
        "Secure",
        "HttpOnly",
        "SameSite=Strict",
        "Path=/signing/guest/",
        "Max-Age=898",
      ]);
      const cookie = selectPendingCookie([pair], tab.flowId)?.cookie;
      expect(cookie !== undefined).toBe(true);

      const [stored] = create.mock.calls[0];
      const { operationId, durable, ...coordinates } = stored;
      const { binding, current } = durable;
      expectMatch(Object.keys(durable), ["binding", "current"]);
      expectMatch(coordinates, { ...settings, family, flowId: tab.flowId });
      const { cookieVerifier, tabVerifier, ...bindingFacts } = binding;
      expectMatch(bindingFacts, {
        ...coordinates,
        bindingGeneration: 1,
        startedAt: now,
        expiresAt,
      });
      expectMatch(current.context, {
        stage: "redeem",
        generation: 1,
        flowId: tab.flowId,
        issuedAt: now,
        expiresAt,
      });
      expectMatch(Object.keys(current), [
        "context",
        "redeem",
        "continue",
        "logout",
      ]);
      expect(Object.isFrozen(current.context)).toBe(true);
      const verifiers = [
        cookieVerifier,
        tabVerifier,
        current.redeem,
        current.continue,
        current.logout,
      ];
      expect(new Set(verifiers).size).toBe(5);
      const privateValues = [
        ...verifiers,
        operationId,
        settings.companyId,
        origin,
      ];
      for (const value of privateValues) {
        expect((body + setCookie).includes(value)).toBe(false);
      }
      const proofRequest = {
        origin,
        flowId: tab.flowId,
        challengeId: null,
        cookie,
        tab: tab.proof,
      };
      const verifier = loadGuestProofs(settings);
      for (const command of ["redeem", "logout"] as const) {
        expect(
          verifier.verifyCurrent(
            binding,
            current,
            { ...proofRequest, proof: tab.commands[command] },
            command,
            { expiresAt, challenge: null },
            now,
          ),
        ).toBe(true);
      }
      const challenge: Challenge = {
        scope: {
          companyId: settings.companyId,
          envelopeId: randomUUID(),
          reviewRevisionId: randomUUID(),
          assignmentId: randomUUID(),
          purpose: family === "signer" ? "sign" : "view",
          attemptId: null,
        },
        invitationId: randomUUID(),
        invitationVerifier: randomBytes(32).toString("base64url"),
        invitationExpiresAt: now + 30_000,
        challengeId: randomUUID(),
        issuedAt: now + 1,
        expiresAt: now + 60_000,
      };
      const next = verifier.issueCodeEntry(
        binding,
        current,
        challenge,
        expiresAt,
        now + 1,
      );
      expect(
        verifier.verifyRetainedContinue(
          binding,
          {
            source: current.context,
            verifier: current.continue,
            resultInvitationId: challenge.invitationId,
            resultChallengeId: challenge.challengeId,
            firstResultGeneration: 2,
            expiresAt: challenge.invitationExpiresAt,
          },
          next.durable.current,
          { ...proofRequest, proof: tab.commands.continue },
          {
            expiresAt,
            challenge: { id: challenge.challengeId, state: "pending" },
          },
          now + 1,
        ),
      ).toBe(true);
      const storedJson = JSON.stringify(stored);
      const rawValues = [cookie!, tab.proof, ...Object.values(tab.commands)];
      for (const value of rawValues) {
        expect(storedJson.includes(value.split(".").at(-1)!)).toBe(false);
      }
    },
  );

  it("waits for commit and completes once", async () => {
    const { create, finish } = deferredCommit();
    const clock = vi.fn(() => now);
    const start = loadGuestStartWorker(settings, clock, create)(dispatchInput)!;
    const released = vi.fn();
    const first = start.complete().then(released);
    expect(released.mock.calls.length).toBe(0);
    expect(clock.mock.calls.length).toBe(1);
    expect((await start.complete()) === undefined).toBe(true);

    finish(committed(create.mock.calls[0][0]));
    await first;
    expect(released.mock.calls.length).toBe(1);
    expect(released.mock.calls[0][0] !== undefined).toBe(true);
    expect(clock.mock.calls.length).toBe(2);
    expect(create.mock.calls.length).toBe(1);
    expect((await start.complete()) === undefined).toBe(true);
  });

  it("denies crossed operation and flow confirmations", async () => {
    const { create, finish } = deferredCommit();
    const begin = loadGuestStartWorker(settings, () => now, create);
    const first = begin(dispatchInput)!.complete();
    const secondInput = { ...dispatchInput, operationId: randomUUID() };
    const second = begin(secondInput)!.complete();
    const [[left], [right]] = create.mock.calls;
    finish(committed(right));
    expect((await first) === undefined).toBe(true);
    expect((await second) !== undefined).toBe(true);

    const wrongFlow: Create = async (input) => ({
      ...committed(input),
      flowId: left.flowId,
    });
    const beginCrossed = loadGuestStartWorker(settings, () => now, wrongFlow);
    const crossed = beginCrossed(dispatchInput)!;
    expect((await crossed.complete()) === undefined).toBe(true);
  });

  it("discards aborted starts before and during transaction work", async () => {
    const { create, finish } = deferredCommit();
    const begin = loadGuestStartWorker(settings, () => now, create);
    const before = begin(dispatchInput)!;
    before.abort();
    expect((await before.complete()) === undefined).toBe(true);
    expect(create.mock.calls.length).toBe(0);

    const during = begin(dispatchInput)!;
    const pending = during.complete();
    const [[input, signal]] = create.mock.calls;
    const cancelled = vi.fn();
    signal.addEventListener("abort", cancelled);
    during.abort();
    during.abort();
    finish(committed(input));
    expect((await pending) === undefined).toBe(true);
    expect((await during.complete()) === undefined).toBe(true);
    expect(cancelled.mock.calls.length).toBe(1);
  });

  it("requires a closed commit and fresh release clock", async () => {
    for (const finish of [
      () => undefined,
      (input: Creation) => ({ ...committed(input), outcome: "rollback" }),
      (input: Creation) => ({ ...committed(input), outcome: "commit_unknown" }),
      (input: Creation) => ({ ...committed(input), operationId: randomUUID() }),
      (input: Creation) => ({ ...committed(input), creation: undefined }),
      (input: Creation) => ({ ...committed(input), diagnostic: "synthetic" }),
      () => {
        throw new Error("synthetic transport failure");
      },
    ]) {
      const rejected: Create = async (input) => finish(input);
      const begin = loadGuestStartWorker(settings, () => now, rejected);
      const operation = begin(dispatchInput)!;
      expect((await operation.complete()) === undefined).toBe(true);
      expect((await operation.complete()) === undefined).toBe(true);
    }

    const create: Create = async (input) => committed(input);
    for (const late of [expiresAt, expiresAt + 1, now - 1, NaN]) {
      const clock = vi.fn(() => late).mockReturnValueOnce(now);
      const begin = loadGuestStartWorker(settings, clock, create);
      const result = await begin(dispatchInput)?.complete();
      expect(result === undefined).toBe(true);
    }
    const begin = loadGuestStartWorker(settings, () => now, create);
    const denied = [
      { ...dispatchInput, origin: origin + "/" },
      { ...dispatchInput, origin: "https://alt.example.test" },
      { ...dispatchInput, companyId: settings.companyId },
      admission,
    ];
    for (const input of denied) {
      expect(begin(input) === undefined).toBe(true);
    }
  });

  it("returns one private failure for invalid worker replies", async () => {
    const { cookie, tab } = loadGuestProofs(settings).issueStart("signer", now);
    const other = loadGuestProofs(settings).issueStart("viewer", now);
    const result = { cookie, tab, expiresAt };
    const cases = [
      undefined,
      { ...result, operationId: randomUUID() },
      { ...result, cookie: other.cookie },
      { ...result, tab: { ...tab, proof: undefined } },
      { ...result, tab: { ...tab, challengeId: null } },
      {
        ...result,
        tab: { ...tab, commands: { ...tab.commands, redeem: tab.proof } },
      },
      {
        ...result,
        tab: {
          ...tab,
          commands: { ...tab.commands, logout: tab.commands.redeem },
        },
      },
      { ...result, cookie: cookie + "; Domain=example.test" },
      { ...result, expiresAt: expiresAt + 1 },
      { ...result, durable: other.durable },
    ];
    for (const value of cases) {
      const reply = async (request: { operationId: string }) =>
        value && { operationId: request.operationId, ...value };
      await expectUnavailable(
        await respondToGuestStart(admission, () => now, reply),
      );
    }
    for (const releaseAt of [expiresAt - 999, expiresAt, expiresAt + 1]) {
      const reply = async (request: { operationId: string }) => ({
        ...result,
        operationId: request.operationId,
      });
      await expectUnavailable(
        await respondToGuestStart(admission, () => releaseAt, reply),
      );
    }
    const reject = vi.fn(async () => {
      throw new Error("synthetic transport failure");
    });
    await expectUnavailable(
      await respondToGuestStart(admission, () => now, reject),
    );
    const badAdmission = { ...admission, family: undefined };
    await expectUnavailable(
      await respondToGuestStart(badAdmission, () => now, reject),
    );
    expect(reject.mock.calls.length).toBe(1);
  });
});
