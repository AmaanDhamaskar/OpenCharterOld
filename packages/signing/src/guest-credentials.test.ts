// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadGuestCredentials,
  readGuestSessionId,
  type GuestCredentialScope,
} from "./guest-credentials.ts";

const keySetting = "APP_SIGNING_GUEST_KEY";
const now = Date.UTC(2026, 11, 26, 12);
const expiresAt = now + 60_000;

function scopeFor(
  purpose: GuestCredentialScope["purpose"],
): GuestCredentialScope {
  const ids = {
    companyId: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
    envelopeId: randomUUID(),
    reviewRevisionId: randomUUID(),
    assignmentId: randomUUID(),
  };
  return purpose === "final-confirmation"
    ? { ...ids, purpose, attemptId: randomUUID() }
    : { ...ids, purpose, attemptId: null };
}

function changed(value: string) {
  return (value.startsWith("A") ? "B" : "A") + value.slice(1);
}

function fixture(scope = scopeFor("sign")) {
  const credentials = loadGuestCredentials();
  const invitation = credentials.issueInvitation(scope, expiresAt, now);
  const access = { scope, challengeId: randomUUID(), expiresAt };
  const challenge = { ...access, invitationVerifier: invitation.verifier };
  const email = credentials.issueCode(challenge, now);
  const session = credentials.issueSession(access, now);

  return {
    credentials,
    invitation,
    scope,
    access,
    challenge,
    email,
    session,
    open(value: unknown, time = now) {
      return credentials.verifyInvitation(
        value,
        scope.companyId,
        scope.purpose,
        time,
      );
    },
    checkCode(value: unknown, context = challenge, verifier = email.verifier) {
      return credentials.verifyCode(value, context, verifier, now);
    },
    checkSession(
      value: unknown,
      context = access,
      verifier = session.verifier,
    ) {
      return credentials.verifySession(value, context, verifier, now);
    },
  };
}

beforeEach(() => {
  vi.stubEnv(keySetting, randomBytes(32).toString("base64"));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("guest credentials", () => {
  it.each(["sign", "view", "final-confirmation"] as const)(
    "issues independent credentials for %s and enforces exclusive expiry",
    (purpose) => {
      const guest = fixture(scopeFor(purpose));
      const { credentials, invitation, scope, access, email, session } = guest;
      const nextInvite = credentials.issueInvitation(scope, expiresAt, now);
      const nextSession = credentials.issueSession(access, now);
      const verified = guest.open(invitation.credential, expiresAt - 1);

      const expectedScope = JSON.stringify(scope);
      expect(JSON.stringify(verified?.scope) === expectedScope).toBe(true);
      expect(verified?.expiresAt).toBe(expiresAt);
      expect(verified?.verifier === invitation.verifier).toBe(true);
      expect(invitation.credential.includes(invitation.verifier)).toBe(false);
      expect(invitation.credential !== nextInvite.credential).toBe(true);
      expect(session.credential !== nextSession.credential).toBe(true);
      expect(session.verifier !== nextSession.verifier).toBe(true);
      const locator = readGuestSessionId(session.credential);
      expect(locator === session.sessionId).toBe(true);
      expect(/^[0-9]{8}$/.test(email.code)).toBe(true);

      for (const time of [expiresAt - 1, expiresAt]) {
        const codeValid = credentials.verifyCode(
          email.code,
          guest.challenge,
          email.verifier,
          time,
        );
        const sessionValid = credentials.verifySession(
          session.credential,
          access,
          session.verifier,
          time,
        );
        expect(codeValid).toBe(time < expiresAt);
        expect(sessionValid).toBe(time < expiresAt);
      }
      const expired = guest.open(invitation.credential, expiresAt);
      expect(expired === undefined).toBe(true);
    },
  );

  it("denies altered invitation fields before lookup", () => {
    const guest = fixture(scopeFor("final-confirmation"));
    const { credentials, invitation, scope } = guest;
    const fields = invitation.credential.split(".");
    const updatedFields = [
      ...[2, 3, 4, 5, 7].map((index) => [index, randomUUID()] as const),
      [6, "sign"],
      [8, String(expiresAt + 1)],
      [9, changed(fields[9])],
      [10, changed(fields[10])],
      [10, invitation.verifier],
    ] as const;
    for (const [index, value] of updatedFields) {
      const substituted = [...fields];
      substituted[index] = value;
      expect(guest.open(substituted.join(".")) === undefined).toBe(true);
    }

    const wrongCompany = credentials.verifyInvitation(
      invitation.credential,
      randomUUID(),
      scope.purpose,
      now,
    );
    expect(wrongCompany === undefined).toBe(true);
    for (const purpose of ["sign", "view"] as const) {
      const wrongFlow = credentials.verifyInvitation(
        invitation.credential,
        scope.companyId,
        purpose,
        now,
      );
      expect(wrongFlow === undefined).toBe(true);
    }
  });

  it("binds code and session to the scope, challenge and expiry", () => {
    const guest = fixture(scopeFor("final-confirmation"));
    const { scope, access, challenge, email, session } = guest;
    const differentScopes: GuestCredentialScope[] = [
      { ...scope, companyId: randomUUID() },
      { ...scope, envelopeId: randomUUID() },
      { ...scope, reviewRevisionId: randomUUID() },
      { ...scope, assignmentId: randomUUID() },
      { ...scope, purpose: "final-confirmation", attemptId: randomUUID() },
      { ...scope, purpose: "sign", attemptId: null },
      { ...scope, purpose: "view", attemptId: null },
    ];
    const changedContexts = [
      ...differentScopes.map((scope) => ({ ...access, scope })),
      { ...access, challengeId: randomUUID() },
      { ...access, expiresAt: expiresAt + 1 },
    ];
    for (const context of changedContexts) {
      const substituted = { ...challenge, ...context };
      expect(guest.checkCode(email.code, substituted)).toBe(false);
      expect(guest.checkSession(session.credential, context)).toBe(false);
    }
  });

  it("rejects changed secrets, invitations and credential types", () => {
    const guest = fixture();
    const { credentials, scope, access, challenge, email, session } = guest;
    const nextInvite = credentials.issueInvitation(scope, expiresAt, now);
    const alternate = { ...challenge, invitationVerifier: nextInvite.verifier };
    const wrongDigit = email.code.startsWith("0") ? "1" : "0";
    const wrongCode = wrongDigit + email.code.slice(1);
    expect(guest.checkCode(email.code, alternate)).toBe(false);
    expect(guest.checkCode(wrongCode)).toBe(false);
    const wrongVerifier = session.verifier;
    const sessionAsCode = guest.checkCode(email.code, challenge, wrongVerifier);
    expect(sessionAsCode).toBe(false);
    expect(guest.checkCode(session.credential)).toBe(false);
    expect(guest.checkSession(guest.invitation.credential)).toBe(false);
    for (const verifier of [email.verifier, guest.invitation.verifier]) {
      const valid = guest.checkSession(session.credential, access, verifier);
      expect(valid).toBe(false);
    }

    const [prefix, id, nonce] = session.credential.split(".");
    for (const value of [
      [prefix, randomUUID(), nonce].join("."),
      [prefix, id, changed(nonce)].join("."),
    ]) {
      expect(guest.checkSession(value)).toBe(false);
    }
  });

  it("rejects credentials after the secret or its version changes", () => {
    const { invitation, scope, access, challenge, email, session } = fixture();
    const newVersion = loadGuestCredentials(2);
    vi.stubEnv(keySetting, randomBytes(32).toString("base64"));
    const newKey = loadGuestCredentials();

    for (const verifier of [newVersion, newKey]) {
      const verified = verifier.verifyInvitation(
        invitation.credential,
        scope.companyId,
        scope.purpose,
        now,
      );
      expect(verified === undefined).toBe(true);
      const codeValid = verifier.verifyCode(
        email.code,
        challenge,
        email.verifier,
        now,
      );
      expect(codeValid).toBe(false);
      const sessionValid = verifier.verifySession(
        session.credential,
        access,
        session.verifier,
        now,
      );
      expect(sessionValid).toBe(false);
    }
  });

  it("rejects malformed, noncanonical and oversized inputs", () => {
    const guest = fixture();
    const { invitation, session, email, challenge, access } = guest;
    const malformed = [null, "", {}, 42, "x".repeat(1_000)];
    const fields = invitation.credential.split(".");
    const alternateTenant = [...fields];
    alternateTenant[2] = alternateTenant[2].toUpperCase();
    const alternateExpiry = [...fields];
    alternateExpiry[8] = "0" + alternateExpiry[8];

    for (const value of [
      ...malformed,
      alternateTenant.join("."),
      alternateExpiry.join("."),
      invitation.credential + "=",
      session.credential,
    ]) {
      expect(guest.open(value) === undefined).toBe(true);
    }
    for (const value of [...malformed, session.credential + "\n"]) {
      expect(readGuestSessionId(value) === undefined).toBe(true);
      expect(guest.checkSession(value)).toBe(false);
    }
    for (const value of [...malformed, email.code + "\n", "１２３４５６７８"]) {
      expect(guest.checkCode(value)).toBe(false);
    }
    const paddedCode = email.verifier + "=";
    expect(guest.checkCode(email.code, challenge, paddedCode)).toBe(false);
    const paddedSessionVerifier = session.verifier + "=";
    expect(
      guest.checkSession(session.credential, access, paddedSessionVerifier),
    ).toBe(false);
  });

  it("accepts the longest canonical invitation", () => {
    const limit = Number.MAX_SAFE_INTEGER;
    const credentials = loadGuestCredentials(limit);
    const scope = scopeFor("final-confirmation");
    const invitation = credentials.issueInvitation(scope, limit, now);
    const verified = credentials.verifyInvitation(
      invitation.credential,
      scope.companyId,
      scope.purpose,
      limit - 1,
    );
    expect(verified?.expiresAt).toBe(limit);
  });

  it("requires the applicable attempt and valid time limits", () => {
    const { credentials, scope, access, challenge } = fixture();
    const issueError = "Unable to issue guest credential.";
    const invite = (scope: GuestCredentialScope, expiry = expiresAt) =>
      credentials.issueInvitation(scope, expiry, now);

    expect(() => invite(scope, now)).toThrow(issueError);
    expect(() => invite(scope, Infinity)).toThrow(issueError);
    expect(() => credentials.issueInvitation(scope, expiresAt, -1)).toThrow(
      issueError,
    );

    const unexpected = { ...scope, attemptId: randomUUID() };
    const missing = { ...scope, purpose: "final-confirmation" };
    for (const invalid of [unexpected, missing]) {
      expect(() => invite(invalid as GuestCredentialScope)).toThrow(issueError);
    }

    const tooLongCode = { ...challenge, expiresAt: now + 600_001 };
    expect(() => credentials.issueCode(tooLongCode, now)).toThrow(issueError);
    const tooLongSession = { ...access, expiresAt: now + 900_001 };
    expect(() => credentials.issueSession(tooLongSession, now)).toThrow(
      issueError,
    );
  });

  it("redacts errors and refuses accessors", () => {
    const { credentials, scope } = fixture();
    const getter = vi.fn(() => scope.companyId);
    const malformed = Object.defineProperty({ ...scope }, "companyId", {
      get: getter,
    });
    const extra = { ...scope, extra: randomUUID() };
    const issueError = /^Unable to issue guest credential\.$/;
    for (const input of [malformed, extra]) {
      expect(() => credentials.issueInvitation(input, expiresAt, now)).toThrow(
        issueError,
      );
    }
    expect(getter).not.toHaveBeenCalled();

    const configError = /^Invalid guest credential key configuration\.$/;
    for (const key of [
      undefined,
      "",
      randomBytes(31).toString("base64"),
      randomBytes(32).toString("base64url"),
    ]) {
      vi.stubEnv(keySetting, key);
      expect(() => loadGuestCredentials()).toThrow(configError);
    }
    vi.stubEnv(keySetting, randomBytes(32).toString("base64"));
    expect(() => loadGuestCredentials(0)).toThrow(configError);
  });
});
