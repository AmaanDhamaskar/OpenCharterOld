// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Challenge, Live, ProofRequest, Retained } from "./contracts.ts";
import { loadGuestProofs, readGuestFlowId } from "./worker.ts";

const comparisons = vi.hoisted(() => ({
  lengths: [] as Array<[number, number]>,
}));

vi.mock("node:crypto", async (importOriginal) => {
  const crypto = await importOriginal<typeof import("node:crypto")>();
  return {
    ...crypto,
    timingSafeEqual(left: Uint8Array, right: Uint8Array) {
      comparisons.lengths.push([left.byteLength, right.byteLength]);
      return crypto.timingSafeEqual(left, right);
    },
  };
});

const keySetting = "APP_SIGNING_GUEST_PROOF_KEY";
const origin = "https://signing.example.test:8443";
const companyId = randomUUID();
const now = Date.UTC(2026, 11, 28, 12);
const liveUntil = now + 800_000;
const settings = { companyId, origin, keyGeneration: 1 };

function fixture(family: "signer" | "viewer" = "signer") {
  const service = loadGuestProofs(settings);
  const start = service.issueStart(family, now);
  const { binding, current } = start.durable;
  const challenge: Challenge = {
    scope: {
      companyId,
      envelopeId: randomUUID(),
      reviewRevisionId: randomUUID(),
      assignmentId: randomUUID(),
      purpose: family === "signer" ? "final-confirmation" : "view",
      attemptId: family === "signer" ? randomUUID() : null,
    },
    invitationId: randomUUID(),
    invitationVerifier: randomBytes(32).toString("base64url"),
    invitationExpiresAt: now + 50_000,
    challengeId: randomUUID(),
    issuedAt: now + 1_000,
    expiresAt: now + 601_000,
  };
  const code = service.issueCodeEntry(
    binding,
    current,
    challenge,
    liveUntil,
    challenge.issuedAt,
  );
  const pending = {
    expiresAt: liveUntil,
    challenge: { id: challenge.challengeId, state: "pending" as const },
  };
  function request(
    proof: string,
    challengeId: string | null = null,
  ): ProofRequest {
    return {
      origin,
      flowId: binding.flowId,
      challengeId,
      cookie: start.cookie,
      tab: start.tab.proof,
      proof,
    };
  }
  return {
    service,
    start,
    binding,
    current,
    challenge,
    code,
    pending,
    request,
  };
}

beforeEach(() => {
  vi.stubEnv(keySetting, randomBytes(32).toString("base64"));
  comparisons.lengths.length = 0;
});

afterEach(() => vi.unstubAllEnvs());

describe("pending guest proofs", () => {
  it("separates canonical secrets from the worker projection", () => {
    const { start, code, challenge, binding, request, service, current } =
      fixture();
    const raw = [
      start.cookie,
      start.tab.proof,
      ...Object.values(start.tab.commands),
      ...Object.values(code.tab.commands),
    ];
    const secrets = raw.map((value) => value.split(".").at(-1)!);
    expect(new Set(secrets).size).toBe(raw.length);
    expect(readGuestFlowId(start.cookie)).toBe(binding.flowId);
    expect(start.cookie).toHaveLength(84);
    expect(start.tab.proof).toHaveLength(47);
    expect(Object.keys(code)).toEqual(["tab", "durable"]);
    expect(code.tab.challengeId).toBe(challenge.challengeId);
    const stored = JSON.stringify([start.durable, code.durable]);
    const tab = JSON.stringify([start.tab, code.tab]);
    for (const secret of secrets) expect(stored.includes(secret)).toBe(false);
    for (const privateValue of [
      binding.cookieVerifier,
      binding.tabVerifier,
      current.continue,
      challenge.invitationVerifier,
    ]) {
      expect(tab.includes(privateValue)).toBe(false);
    }
    expect(
      service.verifyCurrent(
        binding,
        current,
        request(start.tab.commands.redeem),
        "redeem",
        { expiresAt: binding.expiresAt, challenge: null },
        now,
      ),
    ).toBe(true);
    expect(comparisons.lengths).toEqual([
      [32, 32],
      [32, 32],
      [32, 32],
    ]);
  });

  it("rejects malformed, oversized and mixed values uniformly", () => {
    const { start, service, binding, current, request } = fixture();
    const other = fixture().start;
    const redeem = request(start.tab.commands.redeem);
    const valid = { expiresAt: binding.expiresAt, challenge: null };
    const alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const finalIndex = alphabet.indexOf(redeem.proof.at(-1)!);
    const alias = redeem.proof.slice(0, -1) + alphabet[finalIndex + 1];
    const hostile = vi.fn(() => {
      throw new Error("Synthetic accessor");
    });
    for (const bad of [
      null,
      { ...redeem, cookie: other.cookie },
      { ...redeem, tab: other.tab.proof },
      { ...redeem, tab: redeem.tab.toUpperCase() },
      { ...redeem, proof: alias },
      { ...redeem, proof: start.tab.commands.continue },
      { ...redeem, proof: start.tab.commands.logout },
      { ...redeem, proof: redeem.proof + "=" },
      { ...redeem, proof: "gc1." + "A".repeat(65_536) },
      { ...redeem, proof: redeem.proof.replace("gc1.", "gt1.") },
      { ...redeem, origin: origin + "/" },
      { ...redeem, origin: "https://alternate.example.test" },
      { ...redeem, flowId: redeem.flowId.toUpperCase() },
      { ...redeem, challengeId: randomUUID() },
      { ...redeem, unexpected: true },
      Object.defineProperty({ ...redeem }, "proof", { get: hostile }),
      new Proxy(redeem, { ownKeys: hostile }),
    ]) {
      expect(
        service.verifyCurrent(binding, current, bad, "redeem", valid, now),
      ).toBe(false);
    }
    expect(hostile).not.toHaveBeenCalled();
    expect(readGuestFlowId(start.cookie + ".extra")).toBeUndefined();
    expect(readGuestFlowId(start.cookie.replace("gb1", "gs1"))).toBeUndefined();
    const uppercase = start.cookie.replace(
      binding.flowId,
      binding.flowId.toUpperCase(),
    );
    expect(readGuestFlowId(uppercase)).toBeUndefined();
  });

  it("pins the key, scope and current command", () => {
    const { start, service, binding, code, challenge, pending, request } =
      fixture();
    const { current } = code.durable;
    const verify = request(code.tab.commands.verify, challenge.challengeId);
    const check = (stored = current, anchor = binding, worker = service) =>
      worker.verifyCurrent(
        anchor,
        stored,
        verify,
        "verify",
        pending,
        challenge.issuedAt,
      );
    expect(check()).toBe(true);
    expect(check(current, { ...binding, family: "viewer" })).toBe(false);
    const otherCompany = loadGuestProofs({
      ...settings,
      companyId: randomUUID(),
    });
    const newGeneration = loadGuestProofs({ ...settings, keyGeneration: 2 });
    expect(check(current, binding, otherCompany)).toBe(false);
    expect(check(current, binding, newGeneration)).toBe(false);
    const fields = [
      "envelopeId",
      "reviewRevisionId",
      "assignmentId",
      "attemptId",
    ] as const;
    for (const field of fields) {
      const scope = { ...challenge.scope, [field]: randomUUID() };
      const candidate = { ...challenge, scope };
      const context = { ...current.context, challenge: candidate };
      expect(check({ ...current, context })).toBe(false);
    }
    for (const candidate of [
      { ...challenge, scope: { ...challenge.scope, companyId: randomUUID() } },
      {
        ...challenge,
        scope: {
          ...challenge.scope,
          purpose: "sign" as const,
          attemptId: null,
        },
      },
      { ...challenge, invitationId: randomUUID() },
      {
        ...challenge,
        invitationVerifier: randomBytes(32).toString("base64url"),
      },
      { ...challenge, challengeId: randomUUID() },
    ]) {
      const context = { ...current.context, challenge: candidate };
      expect(check({ ...current, context })).toBe(false);
    }
    expect(
      service.verifyCurrent(
        binding,
        current,
        verify,
        "resend",
        pending,
        challenge.issuedAt,
      ),
    ).toBe(false);
    expect(
      service.verifyCurrent(
        binding,
        current,
        request(start.tab.commands.logout, challenge.challengeId),
        "logout",
        pending,
        challenge.issuedAt,
      ),
    ).toBe(false);
    vi.stubEnv(keySetting, randomBytes(32).toString("base64"));
    expect(check(current, binding, loadGuestProofs(settings))).toBe(false);
  });

  it("uses exclusive binding, challenge and earlier live deadlines", () => {
    const flow = fixture("viewer");
    const { service, start, current, binding, code, challenge, pending } = flow;
    const { request } = flow;
    const { current: codeState } = code.durable;
    const challengeAt = challenge.expiresAt;
    const codeCommand = (
      command: "verify" | "resend" | "logout",
      instant: number,
      live: Live = pending,
    ) =>
      service.verifyCurrent(
        binding,
        codeState,
        request(code.tab.commands[command], challenge.challengeId),
        command,
        live,
        instant,
      );
    const initial = { expiresAt: binding.expiresAt, challenge: null };
    const initialLogout = (instant: number) =>
      service.verifyCurrent(
        binding,
        current,
        request(start.tab.commands.logout),
        "logout",
        initial,
        instant,
      );
    expect(initialLogout(binding.expiresAt - 1)).toBe(true);
    expect(initialLogout(binding.expiresAt)).toBe(false);
    expect(codeCommand("verify", challengeAt - 1)).toBe(true);
    expect(codeCommand("verify", challengeAt)).toBe(false);
    const earlier = { ...pending, expiresAt: now + 2_000 };
    expect(codeCommand("verify", earlier.expiresAt, earlier)).toBe(false);
    for (const command of ["resend", "logout"] as const) {
      expect(codeCommand(command, challengeAt)).toBe(true);
      expect(codeCommand(command, liveUntil - 1)).toBe(true);
      expect(codeCommand(command, liveUntil)).toBe(false);
    }
    const exhausted: Live = {
      ...pending,
      challenge: { ...pending.challenge, state: "exhausted" },
    };
    const retired: Live = {
      ...pending,
      challenge: { ...pending.challenge, state: "retired" },
    };
    expect(codeCommand("verify", challengeAt - 1, exhausted)).toBe(false);
    expect(codeCommand("resend", challengeAt - 1, exhausted)).toBe(true);
    expect(codeCommand("logout", challengeAt - 1, exhausted)).toBe(true);
    expect(codeCommand("resend", challengeAt - 1, retired)).toBe(false);
    expect(codeCommand("logout", challengeAt - 1, retired)).toBe(false);
  });

  it("checks retained redemption and resend after two lost replies", () => {
    const flow = fixture();
    const { service, start, binding, code, current, challenge, pending } = flow;
    const { request } = flow;
    const first = code.durable.current;
    const replacement = {
      ...challenge,
      challengeId: randomUUID(),
      issuedAt: now + 55_000,
      expiresAt: now + 605_000,
    };
    const second = service.issueCodeEntry(
      binding,
      first,
      replacement,
      liveUntil,
      replacement.issuedAt,
    ).durable.current;
    for (const [source, result, proof] of [
      [current, first, start.tab.commands.continue],
      [first, second, code.tab.commands.continue],
    ] as const) {
      const resultChallenge = result.context.challenge;
      const instant = result.context.issuedAt + 1;
      const sourceChallenge =
        source.context.stage === "code"
          ? source.context.challenge.challengeId
          : null;
      const live = {
        ...pending,
        challenge: { ...pending.challenge, id: resultChallenge.challengeId },
      };
      const sourceDeadline =
        source.context.stage === "redeem"
          ? challenge.invitationExpiresAt
          : liveUntil;
      const retained: Retained = {
        source: source.context,
        verifier: source.continue,
        resultInvitationId: resultChallenge.invitationId,
        resultChallengeId: resultChallenge.challengeId,
        firstResultGeneration: result.context.generation,
        expiresAt: Math.min(resultChallenge.expiresAt, sourceDeadline),
      };
      const browser = request(proof, sourceChallenge);
      const recover = (
        state = result,
        pinned = retained,
        req = browser,
        at = instant,
      ) =>
        service.verifyRetainedContinue(binding, pinned, state, req, live, at);
      expect(recover()).toBe(true);
      const lost = service.issueCodeEntry(
        binding,
        result,
        resultChallenge,
        liveUntil,
        instant,
      );
      expect(recover(lost.durable.current)).toBe(true);
      const delivered = service.issueCodeEntry(
        binding,
        lost.durable.current,
        resultChallenge,
        liveUntil,
        instant + 1,
      );
      expect(
        recover(delivered.durable.current, retained, browser, instant + 1),
      ).toBe(true);
      const unbound = request(lost.tab.commands.continue, sourceChallenge);
      expect(recover(lost.durable.current, retained, unbound)).toBe(false);
      const crossed = { ...retained, resultChallengeId: randomUUID() };
      expect(recover(result, crossed)).toBe(false);
      const future = {
        ...retained,
        firstResultGeneration: result.context.generation + 1,
      };
      expect(recover(result, future)).toBe(false);
      const otherSource = request(proof, randomUUID());
      expect(recover(result, retained, otherSource)).toBe(false);
      const expiresAt = retained.expiresAt;
      expect(recover(result, retained, browser, expiresAt)).toBe(false);
      const logout = (proof: string) =>
        service.verifyCurrent(
          binding,
          delivered.durable.current,
          request(proof, resultChallenge.challengeId),
          "logout",
          live,
          instant + 1,
        );
      expect(logout(lost.tab.commands.logout)).toBe(false);
      expect(logout(delivered.tab.commands.logout)).toBe(true);
    }
  });

  it("fails with fixed issuance and configuration errors", () => {
    const { service, challenge, binding, current, code } = fixture();
    const issue = new Error("Unable to issue guest proof.");
    const config = new Error("Invalid guest proof configuration.");
    const mint = (value: Challenge, deadline: number, instant: number) =>
      service.issueCodeEntry(binding, current, value, deadline, instant);
    expect(() => service.issueStart("signer", Number.MAX_SAFE_INTEGER)).toThrow(
      issue,
    );
    const tooLong = { ...challenge, expiresAt: challenge.expiresAt + 1 };
    expect(() => mint(tooLong, liveUntil, challenge.issuedAt)).toThrow(issue);
    const { issuedAt, invitationExpiresAt } = challenge;
    expect(() => mint(challenge, issuedAt, issuedAt)).toThrow(issue);
    const expired = () => mint(challenge, liveUntil, invitationExpiresAt);
    expect(expired).toThrow(issue);
    const changedExpiry = { ...challenge, expiresAt: challenge.expiresAt - 1 };
    expect(() =>
      service.issueCodeEntry(
        binding,
        code.durable.current,
        changedExpiry,
        liveUntil,
        challenge.issuedAt,
      ),
    ).toThrow(issue);
    expect(() =>
      loadGuestProofs({ ...settings, origin: "http://signing.example.test" }),
    ).toThrow(config);
    const trailingSlash = { ...settings, origin: origin + "/" };
    expect(() => loadGuestProofs(trailingSlash)).toThrow(config);
    expect(() => loadGuestProofs({ ...settings, keyGeneration: 0 })).toThrow(
      config,
    );
    vi.stubEnv(keySetting, "malformed");
    expect(() => loadGuestProofs(settings)).toThrow(config);
  });
});
