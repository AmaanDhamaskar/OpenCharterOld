// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadGuestCredentials,
  type GuestCredentialScope,
} from "../guest-credentials.ts";
import type { Active, Command } from "./verified-contracts.ts";
import { loadGuestProofs } from "./worker.ts";

const credentialKey = "APP_SIGNING_GUEST_KEY";
const proofKey = "APP_SIGNING_GUEST_PROOF_KEY";
const credentialKeyVersion = 7;
const settings = {
  companyId: randomUUID(),
  origin: "https://signing.example.test:8443",
  keyGeneration: 3,
};

const startAt = 1_000_000;
const verifiedAt = startAt + 810_000;
const issuedAt = verifiedAt + 1;
const expiresAt = verifiedAt + 900_000;
const authorityExpiresAt = expiresAt + 60_000;

function fixture(purpose: GuestCredentialScope["purpose"] = "sign") {
  const proofs = loadGuestProofs(settings);
  const verified = proofs.verifiedFlow(credentialKeyVersion);
  const credentials = loadGuestCredentials(credentialKeyVersion);
  const start = proofs.issueStart(
    purpose === "view" ? "viewer" : "signer",
    startAt,
  );
  const { binding, current } = start.durable;
  const { cookieVerifier, tabVerifier, ...anchor } = binding;
  const scope = {
    companyId: settings.companyId,
    envelopeId: randomUUID(),
    reviewRevisionId: randomUUID(),
    assignmentId: randomUUID(),
    ...(purpose === "final-confirmation"
      ? { purpose, attemptId: randomUUID() }
      : { purpose, attemptId: null }),
  };
  const challengeAt = startAt + 800_000;
  const invitation = credentials.issueInvitation(
    scope,
    startAt + 805_000,
    startAt,
  );
  const admitted = credentials.verifyInvitation(
    invitation.credential,
    settings.companyId,
    purpose,
    challengeAt,
  );
  if (!admitted) throw new Error("Synthetic invitation was rejected.");
  const challenge = {
    scope: admitted.scope,
    invitationExpiresAt: admitted.expiresAt,
    invitationVerifier: admitted.verifier,
    invitationId: randomUUID(),
    challengeId: randomUUID(),
    issuedAt: challengeAt,
    expiresAt: startAt + 870_000,
  };
  const codeContext = {
    scope,
    challengeId: challenge.challengeId,
    invitationVerifier: admitted.verifier,
    expiresAt: challenge.expiresAt,
  };
  const code = credentials.issueCode(codeContext, challengeAt);
  const comparison = credentials.compareCode(
    code.code,
    codeContext,
    code.verifier,
    verifiedAt,
  );
  if (comparison !== "equal") throw new Error("Synthetic code was rejected.");

  const codeEntry = proofs.issueCodeEntry(
    { ...anchor, cookieVerifier, tabVerifier },
    current,
    challenge,
    authorityExpiresAt,
    challengeAt,
  );
  const source = codeEntry.durable.current.context;
  const slot = {
    anchor,
    source,
    command: "verify" as const,
    operationId: randomUUID(),
    credentialKeyVersion,
  };
  function issueSession(
    context = { scope: challenge.scope, challengeId: challenge.challengeId },
    deadline = expiresAt,
  ) {
    const result = credentials.issueSession(
      { ...context, expiresAt: deadline },
      verifiedAt,
    );
    return {
      credential: result.credential,
      session: {
        id: result.sessionId,
        keyVersion: credentialKeyVersion,
        expiresAt: deadline,
        verifier: result.verifier,
      },
    };
  }
  const { credential, session } = issueSession();
  const pending = {
    binding,
    current: codeEntry.durable.current,
    request: {
      origin: settings.origin,
      flowId: anchor.flowId,
      challengeId: challenge.challengeId,
      cookie: start.cookie,
      tab: start.tab.proof,
      proof: codeEntry.tab.commands.verify,
    },
    locked: {
      slot,
      authorityExpiresAt,
      flowState: "code",
      invitationState: "redeemed",
      challengeState: "pending",
    },
    session,
  };
  const live: Active = {
    slot,
    session,
    authorityExpiresAt,
    generation: source.generation + 1,
    verifiedAt,
    issuedAt,
    flowState: "verified",
    invitationState: "redeemed",
    challengeState: "consumed",
    sessionState: "active",
  };
  return {
    verified,
    proofs,
    pending,
    live,
    credential,
    issueSession,
    challenge,
  };
}

function installed(f: ReturnType<typeof fixture>) {
  const prepared = f.verified.prepare(f.pending, f.credential, verifiedAt);
  if (!prepared) throw new Error("Synthetic preparation failed.");
  const tab = prepared.takeTransient({ ...prepared.durable }, f.live, issuedAt);
  if (!tab) throw new Error("Synthetic session was rejected.");
  return {
    prepared,
    tab,
    request(command: Command) {
      return {
        origin: settings.origin,
        flowId: tab.flowId,
        cookie: f.credential,
        tab: tab.proof,
        proof: tab.commands[command],
      };
    },
  };
}

beforeEach(() => {
  vi.stubEnv(credentialKey, randomBytes(32).toString("base64"));
  vi.stubEnv(proofKey, randomBytes(32).toString("base64"));
});

afterEach(() => vi.unstubAllEnvs());

describe("verified guest flow", () => {
  it.each(["sign", "view", "final-confirmation"] as const)(
    "checks the exact verified %s tab and its two commands",
    (purpose) => {
      const f = fixture(purpose);
      const { tab, prepared, request } = installed(f);
      const { durable } = prepared;
      const stored = JSON.stringify(durable);
      const reply = JSON.stringify(tab);
      expect(Object.keys(tab)).toEqual(["flowId", "proof", "commands"]);
      expect(Object.keys(tab.commands)).toEqual(["open-notice", "logout"]);
      for (const secret of [
        f.credential,
        f.pending.request.cookie,
        f.pending.request.tab,
        f.live.session.verifier,
        tab.proof.slice(4),
        ...Object.values(tab.commands).map((proof) => proof.slice(4)),
      ]) {
        expect(stored.includes(secret)).toBe(false);
      }
      expect(reply.includes(f.live.session.id)).toBe(false);
      expect(reply.includes(f.live.slot.operationId)).toBe(false);
      expect(reply.includes(f.live.session.verifier)).toBe(false);
      const secrets = [tab.proof, ...Object.values(tab.commands)].map((proof) =>
        proof.slice(4),
      );
      expect(new Set(secrets).size).toBe(3);
      expect(
        prepared.takeTransient(durable, f.live, issuedAt) === undefined,
      ).toBe(true);
      // Both commands can authenticate beyond the original pending deadlines.
      for (const command of ["open-notice", "logout"] as const) {
        expect(
          f.verified.verify(
            durable,
            f.live,
            request(command),
            command,
            expiresAt - 1,
          ),
        ).toBe(true);
      }
    },
  );

  it("requires the exact pending proof set and locked slot", () => {
    const f = fixture("final-confirmation");
    const { pending, credential, verified, proofs } = f;
    const { locked, request } = pending;
    const { slot } = locked;
    const { source, anchor } = slot;
    const { challenge } = source;
    const { scope } = challenge;
    const rotated = proofs.issueCodeEntry(
      pending.binding,
      pending.current,
      challenge,
      locked.authorityExpiresAt,
      verifiedAt - 1,
    ).durable.current;
    for (const bad of [
      {
        ...pending,
        current: rotated,
        locked: { ...locked, slot: { ...slot, source: rotated.context } },
      },
      {
        ...pending,
        request: { ...request, tab: fixture().pending.request.tab },
      },
      { ...pending, request: { ...request, proof: "gc1.bad" } },
      {
        ...pending,
        request: { ...request, origin: "https://wrong.example.test" },
      },
      { ...pending, locked: { ...locked, flowState: "retired" } },
      { ...pending, locked: { ...locked, invitationState: "retired" } },
      { ...pending, locked: { ...locked, challengeState: "retired" } },
      { ...pending, locked: { ...locked, challengeState: "exhausted" } },
      { ...pending, locked: { ...locked, authorityExpiresAt: expiresAt - 1 } },
    ]) {
      expect(verified.prepare(bad, credential, verifiedAt) === undefined).toBe(
        true,
      );
    }
    for (const changed of [
      { ...slot, source: rotated.context },
      { ...slot, command: "resend" },
      { ...slot, credentialKeyVersion: credentialKeyVersion + 1 },
      {
        ...slot,
        anchor: { ...anchor, keyGeneration: settings.keyGeneration + 1 },
      },
      { ...slot, anchor: { ...anchor, bindingGeneration: 2 } },
      { ...slot, anchor: { ...anchor, flowId: randomUUID() } },
      { ...slot, anchor: { ...anchor, family: "viewer" } },
      ...[
        { ...challenge, invitationId: randomUUID() },
        { ...challenge, challengeId: randomUUID() },
        { ...challenge, expiresAt: challenge.expiresAt - 1 },
        ...[
          { ...scope, companyId: randomUUID() },
          { ...scope, envelopeId: randomUUID() },
          { ...scope, reviewRevisionId: randomUUID() },
          { ...scope, assignmentId: randomUUID() },
          { ...scope, attemptId: randomUUID() },
          { ...scope, purpose: "sign", attemptId: null },
        ].map((scope) => ({ ...challenge, scope })),
      ].map((challenge) => ({ ...slot, source: { ...source, challenge } })),
    ]) {
      const bad = { ...pending, locked: { ...locked, slot: changed } };
      expect(verified.prepare(bad, credential, verifiedAt) === undefined).toBe(
        true,
      );
    }
    expect(
      verified.prepare(pending, credential, challenge.expiresAt) === undefined,
    ).toBe(true);
  });

  it("authenticates T13 against the independent locked scope", () => {
    const f = fixture("final-confirmation");
    const { pending, verified, challenge } = f;
    const { scope, challengeId } = challenge;
    for (const context of [
      { scope, challengeId: randomUUID() },
      { scope: { ...scope, companyId: randomUUID() }, challengeId },
      { scope: { ...scope, assignmentId: randomUUID() }, challengeId },
      {
        scope: {
          ...scope,
          purpose: "final-confirmation" as const,
          attemptId: randomUUID(),
        },
        challengeId,
      },
      {
        scope: { ...scope, purpose: "view" as const, attemptId: null },
        challengeId,
      },
    ]) {
      const { credential, session } = f.issueSession(context);
      expect(
        verified.prepare({ ...pending, session }, credential, verifiedAt) ===
          undefined,
      ).toBe(true);
    }
    expect(
      verified.prepare(pending, f.issueSession().credential, verifiedAt) ===
        undefined,
    ).toBe(true);
    expect(
      verified.prepare(pending, pending.session.id, verifiedAt) === undefined,
    ).toBe(true);
    for (const session of [
      { ...pending.session, expiresAt: verifiedAt },
      { ...pending.session, expiresAt: expiresAt + 1 },
      { ...pending.session, id: randomUUID() },
      { ...pending.session, keyVersion: credentialKeyVersion + 1 },
    ]) {
      expect(
        verified.prepare({ ...pending, session }, f.credential, verifiedAt) ===
          undefined,
      ).toBe(true);
    }
  });

  it("discards detached, expired and cancelled transient results", () => {
    const f = fixture();
    const { live } = f;
    function prepare() {
      const prepared = f.verified.prepare(f.pending, f.credential, verifiedAt);
      if (!prepared) throw new Error("Synthetic preparation failed.");
      return prepared;
    }
    for (const changed of [
      { ...live, slot: { ...live.slot, operationId: randomUUID() } },
      { ...live, session: f.issueSession().session },
      { ...live, generation: live.generation + 1 },
    ]) {
      const prepared = prepare();
      const committed = { ...prepared.durable };
      expect(
        prepared.takeTransient(committed, changed, issuedAt) === undefined,
      ).toBe(true);
      expect(
        prepared.takeTransient(committed, live, issuedAt) === undefined,
      ).toBe(true);
    }
    const cancelled = prepare();
    cancelled.discard();
    expect(
      cancelled.takeTransient(cancelled.durable, live, issuedAt) === undefined,
    ).toBe(true);
    const expired = prepare();
    expect(
      expired.takeTransient(expired.durable, live, f.challenge.expiresAt) ===
        undefined,
    ).toBe(true);
  });

  it("consumes a detached holder for the same operation and session", () => {
    const { verified, pending, credential, live } = fixture();
    const installed = verified.prepare(pending, credential, verifiedAt);
    const detached = verified.prepare(pending, credential, verifiedAt);
    if (!installed || !detached) {
      throw new Error("Synthetic preparation failed.");
    }
    const committed = { ...installed.durable };
    expect(
      detached.takeTransient(committed, live, issuedAt) === undefined,
    ).toBe(true);
    expect(
      detached.takeTransient(detached.durable, live, issuedAt) === undefined,
    ).toBe(true);
    expect(
      installed.takeTransient(committed, live, issuedAt) !== undefined,
    ).toBe(true);
  });

  it.each(["tabVerifier", "open-notice", "logout"] as const)(
    "requires the independently committed %s verifier at release",
    (field) => {
      const { verified, pending, credential, live } = fixture();
      const prepared = verified.prepare(pending, credential, verifiedAt);
      const other = verified.prepare(pending, credential, verifiedAt);
      if (!prepared || !other) throw new Error("Synthetic preparation failed.");
      const committed = { ...prepared.durable, [field]: other.durable[field] };
      expect(
        prepared.takeTransient(committed, live, issuedAt) === undefined,
      ).toBe(true);
      expect(
        prepared.takeTransient(prepared.durable, live, issuedAt) === undefined,
      ).toBe(true);
    },
  );

  it("checks live parents, deadlines, keys and command bindings", () => {
    const f = fixture();
    const { request, prepared } = installed(f);
    const other = installed(fixture());
    const repeated = installed(f);
    const notice = request("open-notice");
    const { live, verified } = f;
    const { durable } = prepared;
    for (const bad of [
      { ...notice, cookie: other.request("open-notice").cookie },
      { ...notice, flowId: other.tab.flowId },
      { ...notice, tab: repeated.tab.proof },
      { ...notice, proof: repeated.tab.commands["open-notice"] },
      { ...notice, proof: request("logout").proof },
      { ...notice, origin: "https://wrong.example.test" },
      { ...notice, tab: f.pending.request.tab },
      { ...notice, challengeId: f.challenge.challengeId },
      {
        ...notice,
        get proof() {
          throw new Error("Synthetic accessor");
        },
      },
    ]) {
      expect(verified.verify(durable, live, bad, "open-notice", issuedAt)).toBe(
        false,
      );
    }
    for (const stale of [
      { ...live, flowState: "retired" },
      { ...live, invitationState: "revoked" },
      { ...live, challengeState: "retired" },
      { ...live, sessionState: "revoked" },
      { ...live, issuedAt: issuedAt + 1 },
      { ...live, authorityExpiresAt: issuedAt },
      { ...live, generation: live.generation + 1 },
      { ...live, slot: { ...live.slot, operationId: randomUUID() } },
    ]) {
      expect(
        verified.verify(durable, stale, notice, "open-notice", issuedAt),
      ).toBe(false);
    }
    expect(
      verified.verify(durable, live, notice, "open-notice", expiresAt),
    ).toBe(false);
    expect(verified.verify(durable, live, notice, "logout", issuedAt)).toBe(
      false,
    );
    expect(
      verified.verify(durable, live, notice, "verify" as Command, issuedAt),
    ).toBe(false);
    function acceptsWithReload(
      version = credentialKeyVersion,
      keyGeneration = settings.keyGeneration,
    ) {
      return loadGuestProofs({ ...settings, keyGeneration })
        .verifiedFlow(version)
        .verify(durable, live, notice, "open-notice", issuedAt);
    }
    expect(acceptsWithReload()).toBe(true);
    expect(acceptsWithReload(credentialKeyVersion + 1)).toBe(false);
    expect(
      acceptsWithReload(credentialKeyVersion, settings.keyGeneration + 1),
    ).toBe(false);
    const previousProofKey = process.env[proofKey];
    vi.stubEnv(proofKey, randomBytes(32).toString("base64"));
    expect(acceptsWithReload()).toBe(false);
    vi.stubEnv(proofKey, previousProofKey);
    vi.stubEnv(credentialKey, randomBytes(32).toString("base64"));
    expect(acceptsWithReload()).toBe(false);
  });
});
