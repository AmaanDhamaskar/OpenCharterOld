// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes, randomUUID } from "node:crypto";
import type { BrowserContext, Page, Route } from "@playwright/test";

const authority = "guest-shell.example.test";
export const origin = `https://${authority}`;
export const unavailable =
  "We couldn't continue. Check your message or ask the sender for a new link.";
const startPath = "/signing/guest/start";
const redeemPath = "/signing/guest/redeem";
const continuePath = "/signing/guest/continue";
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
  const [shell, landing, pending, start, redeem] = await Promise.all([
    import("../../../packages/signing/src/guest-shell/landing.ts"),
    import("../../../packages/signing/src/guest-browser/landing-proof.ts"),
    import("../../../packages/signing/src/guest-browser/pending-command.ts"),
    import("../../../packages/signing/src/guest-start/response.ts"),
    import("../../../packages/signing/src/guest-redemption/response.ts"),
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
      makePendingCommand: pending.makePendingCommand,
      respondToGuestStart: start.respondToGuestStart,
      respondToGuestRedemption: redeem.respondToGuestRedemption,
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

async function send(
  route: Route,
  response: Response,
  transformBody?: (body: string) => string,
) {
  const body = await response.text();
  await route.fulfill({
    status: response.status,
    headers: Object.fromEntries(response.headers),
    body: transformBody?.(body) ?? body,
  });
}

function observeCodeEntry(html: string) {
  // Observe the served closure only in this synthetic document. Export one
  // boolean after the normal acceptance handler has finished.
  const read = "const reply = await readReply(response, target);";
  const accept = 'status.textContent = "Verification request accepted.";';
  return html
    .replace(
      read,
      `${read}
      const sourceTabProof = tab?.proof;
      const sourceContinuation = tab?.commands.continue;`,
    )
    .replace(
      accept,
      `${accept}
      queueMicrotask(() => {
        const retained = tab;
        document.documentElement.dataset.codeEntryInstalled = String(
          retained?.stage === "code-entry" &&
          typeof sourceTabProof === "string" &&
          retained.proof === sourceTabProof &&
          retained.flowId === reply.flowId &&
          retained.challengeId === reply.challengeId &&
          Object.keys(retained.commands).length === 4 &&
          ["verify", "resend", "continue", "logout"].every(
            (name) => retained.commands[name] === reply.commands[name],
          ) &&
          typeof sourceContinuation === "string" &&
          !Object.values(retained.commands).includes(sourceContinuation),
        );
      });`,
    );
}

type ContinueReply =
  | "lost"
  | "crossed"
  | "denied"
  | "duplicate"
  | "oversized"
  | "wrong-type"
  | "old-proof"
  | "invalid-challenge";

type ContinuePlan = (page: Page) => readonly ContinueReply[];

type Options = {
  family?: "signer" | "viewer";
  invitation?: string | ((page: Page) => string | undefined);
  hold?: { step: "start" | "redeem" | "continue"; until: Promise<void> };
  start?: "duplicate" | "oversized" | "redirect" | "lost" | "denied";
  redeem?: "crossed" | "lost";
  continuations?: readonly ContinueReply[] | ContinuePlan;
  observeCodeEntry?: boolean;
};

function createFlow() {
  const flowId = randomUUID();
  return {
    cookie: "gb1." + flowId + "." + secret(),
    tab: {
      flowId,
      proof: "gt1." + secret(),
      commands: {
        redeem: "gc1." + secret(),
        continue: "gc1." + secret(),
        logout: "gc1." + secret(),
      },
    },
    challengeId: randomUUID(),
    redeemed: false,
    sequence: 0,
  };
}

function codeEntry(flow: ReturnType<typeof createFlow>) {
  return {
    flowId: flow.tab.flowId,
    challengeId: flow.challengeId,
    commands: {
      verify: "gc1." + secret(),
      resend: "gc1." + secret(),
      continue: "gc1." + secret(),
      logout: "gc1." + secret(),
    },
  };
}

export async function installBroker(
  context: BrowserContext,
  options: Options = {},
) {
  const {
    render,
    verifier,
    readPendingBody,
    makePendingCommand,
    respondToGuestStart,
    respondToGuestRedemption,
  } = await broker();
  const family = options.family ?? "signer";
  const flows = new WeakMap<Page, ReturnType<typeof createFlow>>();
  let firstFlow: ReturnType<typeof createFlow> | undefined;
  const events = {
    starts: 0,
    redeems: 0,
    continuations: 0,
    unexpected: 0,
    exits: 0,
    startValid: false,
    redeemValid: false,
    continuationsValid: true,
    sequences: [] as number[],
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
        await send(
          route,
          render(observation, Date.now()),
          options.observeCodeEntry ? observeCodeEntry : undefined,
        );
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
      const command = [startPath, redeemPath, continuePath].includes(target);
      if (method !== "POST" || !command) {
        events.unexpected++;
        await route.abort();
        return;
      }

      const page = request.frame().page();
      const headers = await request.allHeaders();
      const body = request.postData() ?? "";
      const common =
        headers.origin === origin &&
        headers.referer === undefined &&
        headers["content-type"] === "application/json";
      if (target === startPath) {
        events.starts++;
        const flow = createFlow();
        const { cookie, tab } = flow;
        firstFlow ??= flow;
        flows.set(page, flow);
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

      const flow = flows.get(page);
      if (!flow) {
        events.unexpected++;
        await route.abort();
        return;
      }
      const { tab, cookie } = flow;
      const { flowId } = tab;
      const cookiePair = `__Secure-oc-guest-pre-${flowId}=${cookie}`;
      const proof = headers["x-opencharter-csrf"];
      const tabProof = headers["x-opencharter-guest-tab"];
      const bound =
        common &&
        tabProof === tab.proof &&
        headers.cookie?.split("; ").includes(cookiePair) === true;
      if (target === redeemPath) {
        events.redeems++;
        const normalized = readPendingBody("redeem", body);
        const invitation =
          typeof options.invitation === "function"
            ? options.invitation(page)
            : options.invitation;
        events.redeemValid =
          bound &&
          !flow.redeemed &&
          normalized?.command === "redeem" &&
          normalized.flowId === flowId &&
          normalized.invitation === invitation &&
          proof === tab.commands.redeem;
        if (!events.redeemValid || normalized?.command !== "redeem") {
          await route.abort();
          return;
        }

        if (options.hold?.step === "redeem") await options.hold.until;
        flow.redeemed = true;
        if (options.redeem === "lost") {
          await route.abort();
          return;
        }
        if (options.redeem === "crossed") {
          await route.fulfill({
            contentType: json,
            body: JSON.stringify({ ...codeEntry(flow), flowId: randomUUID() }),
          });
          return;
        }
        const reply = await respondToGuestRedemption(
          makePendingCommand(
            normalized,
            { origin, tab: tabProof, proof },
            cookie,
          ),
          Date.now,
          async () => ({
            tab: codeEntry(flow),
            expiresAt: Date.now() + 10_000,
          }),
          new AbortController().signal,
        );
        await send(route, reply);
        return;
      }

      events.continuations++;
      const normalized = readPendingBody("continue", body);
      const valid =
        bound &&
        flow.redeemed &&
        normalized?.command === "continue" &&
        normalized.flowId === flowId &&
        normalized.challengeId === null &&
        normalized.sequence === flow.sequence + 1 &&
        proof === tab.commands.continue;
      events.continuationsValid &&= valid;
      if (!valid || normalized?.command !== "continue") {
        await route.abort();
        return;
      }

      flow.sequence = normalized.sequence;
      events.sequences.push(flow.sequence);
      if (options.hold?.step === "continue") await options.hold.until;
      const continuations =
        typeof options.continuations === "function"
          ? options.continuations(page)
          : options.continuations;
      const failure = continuations?.[flow.sequence - 1];
      const entry = codeEntry(flow);
      switch (failure) {
        case "lost":
          await route.abort();
          return;
        case "denied":
          await route.fulfill({ status: 400, contentType: json, body: "{}" });
          return;
        case "crossed":
          entry.flowId =
            firstFlow && firstFlow !== flow
              ? firstFlow.tab.flowId
              : randomUUID();
          break;
        case "old-proof":
          entry.commands.verify = tab.commands.logout;
          break;
        case "invalid-challenge":
          entry.challengeId = "00000000-0000-0000-0000-000000000000";
          break;
      }

      let projection = JSON.stringify(entry);
      if (failure === "duplicate") {
        projection = projection.replace('{"flowId"', '{"flowId":null,"flowId"');
      }
      if (failure === "oversized") projection += " ".repeat(513);
      await route.fulfill({
        contentType: failure === "wrong-type" ? "text/plain" : json,
        body: projection,
      });
    } catch {
      // A held reply can outlive its browser request. Never emit route diagnostics.
      await route.abort().catch(() => {});
    }
  });
  return events;
}
