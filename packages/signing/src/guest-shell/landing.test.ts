// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGuestLandingProofs } from "../guest-browser/landing-proof.ts";
import { loadGuestShell } from "./landing.ts";

const origin = "https://guest.example.test:8443";
const config = { origin, keyVersion: 1 };
const now = 1_800_000_000_000;
const request = {
  method: "GET",
  origin,
  authority: "guest.example.test:8443",
  target: "/s",
  redirected: false,
};

beforeEach(() => {
  const key = randomBytes(32).toString("base64");
  vi.stubEnv("APP_SIGNING_GUEST_LANDING_KEY", key);
});
afterEach(() => vi.unstubAllEnvs());

describe("guest shell responses", () => {
  it.each([
    ["/s", "signer"],
    ["/v", "viewer"],
  ])("serves a neutral %s landing", async (target, family) => {
    const render = loadGuestShell(config);
    const response = render({ ...request, target }, now);
    const html = await response.text();
    const csp = response.headers.get("Content-Security-Policy") ?? "";
    const nonce = csp.match(/script-src 'nonce-([^']+)'/)?.[1];
    const proof = html.match(/gl1\.[A-Za-z0-9_.-]+/)?.[0];
    const verifier = loadGuestLandingProofs(config);

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.has("Set-Cookie")).toBe(false);
    expect(response.headers.has("Location")).toBe(false);
    const reportOnly = response.headers.has(
      "Content-Security-Policy-Report-Only",
    );
    expect(reportOnly).toBe(false);
    expect(csp.includes("default-src 'none'")).toBe(true);
    expect(csp.includes("frame-ancestors 'none'")).toBe(true);
    expect(csp.includes("worker-src 'none'")).toBe(true);
    expect(csp.includes("connect-src 'self'")).toBe(true);
    expect(csp.includes("frame-src 'none'")).toBe(true);
    expect(csp.includes("blob:")).toBe(false);
    const scriptAllowed = Boolean(
      nonce && html.includes(`<script nonce="${nonce}">`),
    );
    expect(scriptAllowed).toBe(true);
    expect(html.includes("<title>Guest access</title>")).toBe(true);
    expect(html.includes('type="button" disabled')).toBe(true);
    expect(html.includes('<div id="access-notice" hidden></div>')).toBe(true);
    expect(html.includes('<div id="document-view" hidden></div>')).toBe(true);
    expect(
      html.includes('<button id="exit-action" type="button" hidden disabled>'),
    ).toBe(true);
    expect(
      html.includes(
        'id="status" role="status" aria-atomic="true" tabindex="-1"',
      ),
    ).toBe(true);
    expect(verifier.verify({ family, proof, now: now + 299_999 })).toBe(true);
    expect(verifier.verify({ family, proof, now: now + 300_000 })).toBe(false);
    const otherFamily = family === "signer" ? "viewer" : "signer";
    expect(verifier.verify({ family: otherFamily, proof, now })).toBe(false);
  });

  it.each(["/s", "/v"])("serves HEAD %s", async (target) => {
    const render = loadGuestShell(config);
    const head = render({ ...request, method: "HEAD", target }, now);
    const get = render({ ...request, target }, now);
    const headPolicy = head.headers.get("Content-Security-Policy");
    const getPolicy = get.headers.get("Content-Security-Policy");

    expect(head.status).toBe(200);
    expect(head.body === null).toBe(true);
    expect(head.headers.has("Set-Cookie")).toBe(false);
    const contentType = get.headers.get("Content-Type");
    expect(head.headers.get("Content-Type")).toBe(contentType);
    expect(headPolicy?.includes("script-src 'nonce-")).toBe(true);
    expect(headPolicy !== getPolicy).toBe(true);
    expect((await head.text()).length).toBe(0);
  });

  it("suppresses the body on rejected HEAD observations", async () => {
    const render = loadGuestShell(config);
    const rejected = [
      render({ ...request, method: "HEAD", target: "/s?" }, now),
      render({ ...request, method: "HEAD", redirected: true }, now),
      render({ ...request, method: "HEAD", cookie: "unexpected" }, now),
      render({ ...request, method: "HEAD" }, Number.MAX_SAFE_INTEGER),
    ];

    for (const response of rejected) {
      expect(response.status).toBe(400);
      expect(response.body).toBeNull();
      expect((await response.text()).length).toBe(0);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(response.headers.has("Set-Cookie")).toBe(false);
    }
  });

  it("denies invalid ingress observations", async () => {
    const render = loadGuestShell(config);
    for (const change of [
      { target: "/S" },
      { target: "/%73" },
      { target: "/s?" },
      { target: "/s/" },
      { target: "/s#fragment" },
      { method: "POST" },
      { origin: "https://guest.example.test" },
      { authority: "guest.example.test" },
      { authority: "GUEST.example.test:8443" },
      { redirected: true },
      { cookie: "unexpected" },
    ]) {
      const response = render({ ...request, ...change }, now);
      expect(response.status).toBe(400);
      expect(response.headers.has("Set-Cookie")).toBe(false);
      expect((await response.text()).includes("<script")).toBe(false);
    }
    expect(render(request, Number.MAX_SAFE_INTEGER).status).toBe(400);
  });
});
