// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes, randomUUID } from "node:crypto";
import type { BrowserContext, Page, Route } from "@playwright/test";

const authority = "guest-shell.example.test";
export const origin = `https://${authority}`;
export const unavailable =
  "We couldn't continue. Check your message or ask the sender for a new link.";
const startPath = "/signing/guest/start";
const redeemPath = "/signing/guest/redeem";
const json = "application/json; charset=utf-8";
const secret = () => randomBytes(32).toString("base64url");

type Purpose = "sign" | "view" | "final-confirmation";

export function makeInvitation(purpose: Purpose) {
  return [
    "gi1",
    "1",
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
    purpose,
    purpose === "final-confirmation" ? randomUUID() : "-",
    "1800000000000",
    secret(),
    secret(),
  ].join(".");
}

async function broker() {
  // Load the complete signing module graph through Playwright's ESM loader.
  const [shell, landing, pending, start] = await Promise.all([
    import("../../../packages/signing/src/guest-shell/landing.ts"),
    import("../../../packages/signing/src/guest-browser/landing-proof.ts"),
    import("../../../packages/signing/src/guest-browser/pending-command.ts"),
    import("../../../packages/signing/src/guest-start/response.ts"),
  ]);
  const name = "APP_SIGNING_GUEST_LANDING_KEY";
  const previous = process.env[name];
  process.env[name] = randomBytes(32).toString("base64");
  try {
    const config = { origin, keyVersion: 1 };
    return {
      render: shell.loadGuestShell(config),
      verifier: landing.loadGuestLandingProofs(config),
      readPendingBody: pending.readPendingBody,
      respondToGuestStart: start.respondToGuestStart,
    };
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
}

export async function openLanding(page: Page, path: string, fragment = "") {
  try {
    await page.goto(origin + path + (fragment ? "#" + fragment : ""));
  } catch {
    throw new Error("Synthetic landing navigation failed.");
  }
}

async function send(route: Route, response: Response) {
  await route.fulfill({
    status: response.status,
    headers: Object.fromEntries(response.headers),
    body: await response.text(),
  });
}

type Options = {
  family?: "signer" | "viewer";
  invitation?: string;
  hold?: { step: "start" | "redeem"; until: Promise<void> };
  start?: "duplicate" | "oversized" | "redirect" | "lost" | "denied";
  redeem?: "crossed" | "lost";
};

export async function installBroker(
  context: BrowserContext,
  options: Options = {},
) {
  const { render, verifier, readPendingBody, respondToGuestStart } =
    await broker();
  const family = options.family ?? "signer";
  const flowId = randomUUID();
  const cookie = "gb1." + flowId + "." + secret();
  const tab = {
    flowId,
    proof: "gt1." + secret(),
    commands: {
      redeem: "gc1." + secret(),
      continue: "gc1." + secret(),
      logout: "gc1." + secret(),
    },
  };
  const events = {
    starts: 0,
    redeems: 0,
    unexpected: 0,
    exits: 0,
    startValid: false,
    redeemValid: false,
  };

  await context.route("**/*", async (route) => {
    try {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin || url.search) {
        events.unexpected++;
        await route.abort();
        return;
      }
      const target = url.pathname;
      const method = request.method();
      if (method === "GET" && (target === "/s" || target === "/v")) {
        const observation = {
          method,
          origin,
          authority,
          target,
          redirected: false,
        };
        await send(route, render(observation, Date.now()));
        return;
      }
      if (method === "GET" && target === "/exit") {
        events.exits++;
        await route.fulfill({
          contentType: "text/html",
          body: "<title>Exit</title>",
        });
        return;
      }
      const command = target === startPath || target === redeemPath;
      if (method !== "POST" || !command) {
        events.unexpected++;
        await route.abort();
        return;
      }

      const headers = await request.allHeaders();
      const body = request.postData() ?? "";
      const common =
        headers.origin === origin &&
        headers.referer === undefined &&
        headers["content-type"] === "application/json";
      if (target === startPath) {
        events.starts++;
        events.startValid =
          common &&
          body === JSON.stringify({ family }) &&
          !headers["x-opencharter-guest-tab"] &&
          verifier.verify({
            family,
            proof: headers["x-opencharter-csrf"],
            now: Date.now(),
          });
        if (options.hold?.step === "start") await options.hold.until;
        switch (options.start) {
          case "lost":
            await route.abort();
            return;
          case "duplicate":
            await route.fulfill({
              contentType: json,
              body: JSON.stringify(tab).replace(
                '{"flowId"',
                '{"flowId":null,"flowId"',
              ),
            });
            return;
          case "oversized":
            await route.fulfill({ contentType: json, body: " ".repeat(513) });
            return;
          case "redirect":
            await route.fulfill({
              status: 302,
              headers: { Location: "/exit" },
            });
            return;
          case "denied":
            await route.fulfill({
              status: 400,
              contentType: json,
              body: "{}",
            });
            return;
        }

        const response = await respondToGuestStart(
          { command: "start", origin, family },
          Date.now,
          async ({ operationId }) => ({
            operationId,
            expiresAt: Date.now() + 60_000,
            cookie,
            tab,
          }),
        );
        await send(route, response);
        return;
      }

      events.redeems++;
      const normalized = readPendingBody("redeem", body);
      const cookiePair = `__Secure-oc-guest-pre-${flowId}=${cookie}`;
      events.redeemValid =
        common &&
        normalized?.command === "redeem" &&
        normalized.flowId === flowId &&
        normalized.invitation === options.invitation &&
        headers["x-opencharter-csrf"] === tab.commands.redeem &&
        headers["x-opencharter-guest-tab"] === tab.proof &&
        headers.cookie?.split("; ").includes(cookiePair) === true;
      if (options.hold?.step === "redeem") await options.hold.until;
      if (options.redeem === "lost") {
        await route.abort();
        return;
      }
      await route.fulfill({
        contentType: json,
        body: JSON.stringify({
          flowId: options.redeem === "crossed" ? randomUUID() : flowId,
          challengeId: randomUUID(),
          commands: {
            verify: "gc1." + secret(),
            resend: "gc1." + secret(),
            continue: "gc1." + secret(),
            logout: "gc1." + secret(),
          },
        }),
      });
    } catch {
      // A held reply can outlive its browser request. Never emit route diagnostics.
      await route.abort().catch(() => {});
    }
  });
  return events;
}
