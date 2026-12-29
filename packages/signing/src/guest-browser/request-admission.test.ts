// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGuestBrowserBoundary } from "./request-admission.ts";

const authority = "guest.example.test:8443";
const origin = "https://" + authority;
const config = { origin, keyVersion: 1 };
const now = Date.UTC(2026, 11, 28, 12);
const expiresAt = now + 60_000;
const secret = Buffer.alloc(32, 29).toString("base64url");

function startFixture(family = "signer") {
  const boundary = loadGuestBrowserBoundary(config);
  const proof = boundary.issueLandingProof({ family, expiresAt, now });
  const headers = {
    host: [authority],
    origin: [origin],
    "content-type": ["application/json"],
    "x-opencharter-csrf": [proof],
    "sec-fetch-site": ["same-origin"],
    "sec-fetch-mode": ["cors"],
    "sec-fetch-dest": ["empty"],
  };
  const observation = {
    method: "POST",
    authority,
    path: "/signing/guest/start",
    redirected: false,
    headers,
    rawStartBody: JSON.stringify({ family }),
  };
  return { boundary, observation, proof };
}

beforeEach(() => {
  const key = Buffer.alloc(32).toString("base64");
  vi.stubEnv("APP_SIGNING_GUEST_LANDING_KEY", key);
});
afterEach(() => vi.unstubAllEnvs());

describe("guest command admission", () => {
  it.each([
    ["/s", "signer"],
    ["/v", "viewer"],
  ])("admits explicit %s starts and repeated shell proof use", (_, family) => {
    const { boundary, observation } = startFixture(family);
    const admission = { command: "start", family };
    expect(boundary.admitGuestCommand(observation, now)).toEqual(admission);
    expect(boundary.admitGuestCommand(observation, now + 1)).toEqual(admission);
  });

  it("accepts the exact authority without Host or Fetch Metadata", () => {
    const { boundary, observation, proof } = startFixture();
    const headers = {
      origin: [origin],
      "content-type": ["application/json"],
      "x-opencharter-csrf": [proof],
    };
    const rawStartBody = ' \t{ "family":\n"signer" }\r\n';
    const request = { ...observation, headers, rawStartBody };
    expect(boundary.admitGuestCommand(request, now)).toEqual({
      command: "start",
      family: "signer",
    });
  });

  it.each(["redeem", "verify", "resend", "continue", "logout", "open-notice"])(
    "checks the fixed %s command and returns only its classification",
    (command) => {
      const { boundary } = startFixture();
      const tabProof = "gt1." + secret;
      const headersWithoutTab = {
        host: [authority],
        origin: [origin],
        "x-opencharter-csrf": ["gc1." + secret],
        "sec-fetch-site": ["same-origin"],
      };
      const headers = {
        ...headersWithoutTab,
        "x-opencharter-guest-tab": [tabProof],
      };
      const observation = {
        method: "POST",
        authority,
        path: "/signing/guest/" + command,
        redirected: false,
        headers,
      };
      expect(boundary.admitGuestCommand(observation, now)).toEqual({ command });

      const tabHeaderCases = {
        absent: headersWithoutTab,
        duplicate: {
          ...headers,
          "x-opencharter-guest-tab": [tabProof, tabProof],
        },
        wrongPrefix: {
          ...headers,
          "x-opencharter-guest-tab": ["gc1." + secret],
        },
        noncanonical: {
          ...headers,
          // A canonical 32-byte base64url value cannot end in "_".
          "x-opencharter-guest-tab": [tabProof.slice(0, -1) + "_"],
        },
      };
      for (const [variant, invalidHeaders] of Object.entries(tabHeaderCases)) {
        const request = { ...observation, headers: invalidHeaders };
        const admission = boundary.admitGuestCommand(request, now);
        expect(admission, variant).toBeUndefined();
      }

      expect(
        boundary.admitGuestCommand(
          { ...observation, headers: { ...headers, origin: ["null"] } },
          now,
        ),
      ).toBeUndefined();
      expect(
        boundary.admitGuestCommand(
          {
            ...observation,
            headers: { ...headers, "x-opencharter-csrf": ["gl1." + secret] },
          },
          now,
        ),
      ).toBeUndefined();
    },
  );

  it("denies wrong methods, aliases, redirects and authority", () => {
    const { boundary, observation } = startFixture();
    for (const overrides of [
      { method: "GET" },
      { method: "HEAD" },
      { method: "OPTIONS" },
      { method: "post" },
      { path: "/s" },
      { path: "/v" },
      { path: "/signing/guest/Start" },
      { path: "/signing/guest/%73tart" },
      { path: "/signing/guest/../guest/start" },
      { path: "/signing//guest/start" },
      { path: "/signing/guest/start/" },
      { path: "/signing/guest/start?" },
      { path: "/signing/guest/start#x" },
      { path: origin + observation.path },
      { redirected: true },
      { authority: "guest.example.test" },
      { authority: "other.example.test:8443" },
      { authority: "guest.example.test:08443" },
      { authority: authority + "," + authority },
    ]) {
      expect(
        boundary.admitGuestCommand({ ...observation, ...overrides }, now),
      ).toBeUndefined();
    }
  });

  it("denies ambiguous, missing or incorrect headers", () => {
    const { boundary, observation, proof } = startFixture();
    for (const overrides of [
      { origin: undefined },
      { origin: [] },
      { origin: [origin, origin] },
      { origin: [origin + ", " + origin] },
      { origin: ["null"] },
      { origin: ["https://other.example.test:8443"] },
      { origin: ["https://guest.example.test"] },
      { origin: ["https://Guest.example.test:8443"] },
      { origin: [origin + "/"] },
      { origin: [origin + "\r\n"] },
      { host: [authority, authority] },
      { host: ["other.example.test:8443"] },
      { host: ["guest.example.test"] },
      { "x-opencharter-csrf": [proof, proof] },
      { "x-opencharter-csrf": [proof + "," + proof] },
      { "x-opencharter-csrf": [proof + " "] },
      { "x-opencharter-csrf": [] },
      { "content-type": ["application/json", "application/json"] },
      { "content-type": ["text/plain"] },
      { "x-opencharter-guest-tab": ["gt1." + secret] },
      { "x-forwarded-host": [authority] },
    ]) {
      const headers = { ...observation.headers, ...overrides };
      expect(
        boundary.admitGuestCommand({ ...observation, headers }, now),
      ).toBeUndefined();
    }
  });

  it("denies speculation, navigation and foreign fetches", () => {
    const { boundary, observation } = startFixture();
    for (const overrides of [
      { "sec-fetch-site": ["same-site"] },
      { "sec-fetch-site": ["cross-site"] },
      { "sec-fetch-site": ["none"] },
      { "sec-fetch-site": ["same-origin", "same-origin"] },
      { "sec-fetch-mode": ["navigate"] },
      { "sec-fetch-mode": ["no-cors"] },
      { "sec-fetch-dest": ["document"] },
      { "sec-fetch-user": ["?1"] },
      { "sec-purpose": ["prefetch;prerender"] },
      { purpose: ["prefetch"] },
      { "x-moz": ["prefetch"] },
    ]) {
      const headers = { ...observation.headers, ...overrides };
      expect(
        boundary.admitGuestCommand({ ...observation, headers }, now),
      ).toBeUndefined();
    }

    const headers = {
      origin: [origin],
      "content-type": ["application/json"],
      "x-opencharter-csrf": observation.headers["x-opencharter-csrf"],
      "sec-fetch-mode": ["cors"],
    };
    expect(
      boundary.admitGuestCommand({ ...observation, headers }, now),
    ).toBeUndefined();
  });

  it("admits only a matched family and one bounded start body field", () => {
    const { boundary, observation } = startFixture();
    for (const rawStartBody of [
      '{"family":"viewer"}',
      '{"family":"view"}',
      '{"family":"signer","family":"signer"}',
      '{"family":"signer","invitation":"synthetic"}',
      '{"family":"signer","code":"synthetic"}',
      '{"family":"signer","selector":null}',
      '{"family":"signer","keyVersion":1}',
      '{"family":"signer","__proto__":null}',
      '{"fami\\u006cy":"signer"}',
      '{"family":"signer"}{}',
      '{"family":["signer"]}',
      '["signer"]',
      " ".repeat(64) + '{"family":"signer"}',
      { family: "signer" },
    ]) {
      expect(
        boundary.admitGuestCommand({ ...observation, rawStartBody }, now),
      ).toBeUndefined();
    }
    expect(boundary.admitGuestCommand(observation, expiresAt)).toBeUndefined();
  });

  it("rejects hostile values without invoking them", () => {
    const { boundary, observation } = startFixture();
    const getter = vi.fn(() => origin);
    const headers = { ...observation.headers, origin: [origin] };
    Object.defineProperty(headers.origin, "0", { get: getter });
    const { proxy, revoke } = Proxy.revocable(observation, {});
    revoke();
    for (const input of [
      null,
      Object.create(observation),
      proxy,
      { ...observation, [Symbol("extra")]: true },
      { ...observation, company: "synthetic" },
      {
        ...observation,
        get headers() {
          return getter();
        },
      },
      { ...observation, headers },
    ]) {
      expect(boundary.admitGuestCommand(input, now)).toBeUndefined();
    }
    expect(getter).not.toHaveBeenCalled();
  });
});
