// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserContext, Page, Route } from "@playwright/test";
import type { VerificationResult } from "../../../packages/signing/src/guest-verification/contracts.ts";

const authority = "guest-shell.example.test";
export const origin = `https://${authority}`;
export const unavailable =
  "We couldn't continue. Check your message or ask the sender for a new link.";
const startPath = "/signing/guest/start";
const redeemPath = "/signing/guest/redeem";
const continuePath = "/signing/guest/continue";
const verifyPath = "/signing/guest/verify";
const noticePath = "/signing/guest/open-notice";
const consentPath = "/signing/guest/consent";
const fieldPlanPath = "/signing/guest/field-plan";
const submitDraftPath = "/signing/guest/submit-draft";
const confirmDraftPath = "/signing/guest/confirm-draft";
const previewPath = "/signing/guest/preview";
const downloadPath = "/signing/guest/download";
const logoutPath = "/signing/guest/logout";
const guestCommands = [
  startPath,
  redeemPath,
  continuePath,
  verifyPath,
  noticePath,
  consentPath,
  fieldPlanPath,
  submitDraftPath,
  confirmDraftPath,
  previewPath,
  downloadPath,
  logoutPath,
];
export const syntheticCode = "00123456";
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

let draftCode: Promise<string> | undefined;

async function buildDraftFixture() {
  // Use the workspace's pinned Vite through its existing Vitest dependency.
  const requireFromFixture = createRequire(__filename);
  const vitest = requireFromFixture.resolve("vitest/package.json");
  const vite = createRequire(vitest).resolve("vite");
  const { build } = await import(pathToFileURL(vite).href);
  const result: unknown = await build({
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: false,
      lib: {
        entry: join(dirname(__filename), "signing-guest-draft.browser.ts"),
        name: "guestDraftFixture",
        formats: ["iife"],
      },
    },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  const code = (bundle as { output?: { code?: string }[] })?.output;
  if (code?.length !== 1 || !code[0].code) {
    throw new Error("Synthetic guest draft bundle unavailable.");
  }
  return code[0].code;
}

async function broker(draft?: Options["draft"]) {
  const mode = draft?.display ?? "normal";
  const asset = draft
    ? `(() => { ${await (draftCode ??= buildDraftFixture())}\nreturn guestDraftFixture.default(${JSON.stringify(mode)}); })()`
    : undefined;
  // Load the complete signing module graph through Playwright's ESM loader.
  const [shell, landing, pending, start, redeem, verify, verification] =
    await Promise.all([
      import("../../../packages/signing/src/guest-shell/landing.ts"),
      import("../../../packages/signing/src/guest-browser/landing-proof.ts"),
      import("../../../packages/signing/src/guest-browser/pending-command.ts"),
      import("../../../packages/signing/src/guest-start/response.ts"),
      import("../../../packages/signing/src/guest-redemption/response.ts"),
      import("../../../packages/signing/src/guest-verification/response.ts"),
      import("../../../packages/signing/src/guest-verification/contracts.ts"),
    ]);
  const name = "APP_SIGNING_GUEST_LANDING_KEY";
  const previous = process.env[name];
  process.env[name] = randomBytes(32).toString("base64");
  try {
    const config = { origin, keyVersion: 1 };
    return {
      render: shell.loadGuestShell(config, asset),
      verifier: landing.loadGuestLandingProofs(config),
      readPendingBody: pending.readPendingBody,
      makePendingCommand: pending.makePendingCommand,
      respondToGuestStart: start.respondToGuestStart,
      respondToGuestRedemption: redeem.respondToGuestRedemption,
      respondToGuestVerification: verify.respondToGuestVerification,
      verificationResultDigest: verification.verificationResultDigest,
      noticeHeaders: verify.privacyHeaders,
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
  const headers = Object.fromEntries(response.headers);
  const cookies = response.headers.getSetCookie();
  if (cookies.length) headers["set-cookie"] = cookies.join("\n");
  await route.fulfill({
    status: response.status,
    headers,
    body: transformBody?.(body) ?? body,
  });
}

function observeCodeEntry(html: string) {
  // Observe the served closure only in this synthetic document. Export one
  // boolean after the normal acceptance handler has finished.
  const read = "const reply = await readReply(response, target);";
  const accept = 'offerCodeEntry(reply, "Verification request accepted.");';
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

function observeVerified(html: string) {
  const install = 'tab = { stage: "verified", ...reply };';
  return html.replace(
    install,
    `const pendingTab = tab;
        ${install}
        document.documentElement.dataset.verifiedInstalled = String(
          Object.keys(tab).length === 4 &&
          tab.stage === "verified" &&
          tab.flowId === pendingTab.flowId &&
          tab.proof === reply.proof &&
          tab.proof !== pendingTab.proof &&
          Object.keys(tab.commands).length === 2 &&
          ["open-notice", "logout"].every((name) =>
            tab.commands[name] === reply.commands[name] &&
            !Object.values(pendingTab.commands).includes(tab.commands[name]),
          ),
        );`,
  );
}

function observeExit(html: string) {
  const localExit = "retire();\n    instructions.hidden = true;";
  return html.replace(
    localExit,
    `${localExit}
    document.documentElement.dataset.exitRetired = String(
      !ready && !invitation && !shellProof && !tab && !pending && !noticeAccess,
    );`,
  );
}

function observeNotice(html: string) {
  const install = "noticeAccess = { proofs: reply.proofs, expiresAt };";
  const consumeConsent = "noticeAccess.proofs.consent = null;";
  const retire = "noticeAccess = undefined;";
  return html
    .replace(
      install,
      `${install}
      document.documentElement.dataset.noticeInstalled = String(
        noticeAccess.proofs === reply.proofs &&
        Object.keys(noticeAccess).length === 2 &&
        noticeAccess.proofs.documents.length === reply.notice.documents.length,
      );`,
    )
    .replace(
      consumeConsent,
      `${consumeConsent}
      document.documentElement.dataset.consentProofRetired = String(
        noticeAccess.proofs.consent === null &&
        noticeAccess.proofs.documents.every((grant) => isProof(grant.preview, "gc1")),
      );`,
    )
    .replace(
      retire,
      `const hadNotice = Boolean(noticeAccess);
      ${retire}
      if (hadNotice) {
        document.documentElement.dataset.noticeRetired = String(!noticeAccess);
      }`,
    );
}

function observeFieldEditor(html: string) {
  const installed = "submitDraftProof: reply.submitDraftProof,\n        };";
  const cleared = "const editor = fieldEditor;\n    fieldEditor = undefined;";
  return html
    .replace(
      installed,
      `${installed}
      document.documentElement.dataset.fieldEditorInstalled = String(
        fieldEditor.submitDraftProof === reply.submitDraftProof &&
        !fieldPlanProof && !pending,
      );`,
    )
    .replace(
      cleared,
      `${cleared}
      if (editor) {
        document.documentElement.dataset.fieldEditorRetired = String(
          !fieldEditor && !fieldPlanProof,
        );
      }`,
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

type VerifyReply =
  | "success"
  | "retry"
  | "lost"
  | "denied"
  | "crossed-flow"
  | "crossed-challenge"
  | "old-proof"
  | "old-tab"
  | "extra-field"
  | "duplicate"
  | "oversized"
  | "wrong-type";

type VerifiedSession = Extract<
  VerificationResult,
  { outcome: "session_created" }
>;

type NoticeReply =
  | "lost"
  | "denied"
  | "redirect"
  | "wrong-type"
  | "cacheable"
  | "oversized"
  | "duplicate"
  | "selector"
  | "wrong-label"
  | "wrong-expiry"
  | "wrong-disclosure"
  | "reordered"
  | "crossed-purpose"
  | "proof-count"
  | "forbidden-download"
  | "missing-download"
  | "wrong-consent"
  | "reused-proof"
  | "duplicate-proof"
  | "wrong-proof";

type NoticeOptions = {
  mode?: "standard" | "sealed";
  expiresAt?: number;
  reply?: NoticeReply;
};

type ConsentReply =
  | "lost"
  | "denied"
  | "wrong-type"
  | "cacheable"
  | "referrer"
  | "duplicate"
  | "oversized"
  | "extra-field"
  | "unconfirmed";

type FieldPlanReply =
  | "lost"
  | "wrong-policy"
  | "wrong-length"
  | "duplicate"
  | "wrong-order"
  | "reused-proof"
  | "selector"
  | "oversized";

type FieldPlanOptions = {
  rows?: unknown[];
  hold?: (page: Page) => Promise<void> | undefined;
  reply?: FieldPlanReply;
  consent?: "reused-proof" | "wrong-order" | "sealed-proof";
};

const assignedRows = [
  [2, 2, "signature", 100, 100, 200, 100],
  [1, 1, "initials", 100, 100, 200, 100],
  [2, 1, "text", 100, 100, 200, 100],
  [1, 2, "date", 100, 100, 200, 100],
  [1, 1, "checkbox", 300, 100, 200, 100],
];

type DocumentCommand = "preview" | "download";
type DocumentGrant = { preview: string; download: string | null };

type DocumentOptions = {
  pages?: number;
  expiresAt?: number;
  reply?:
    | "lost"
    | "crossed-type"
    | "crossed-body"
    | "cacheable"
    | "wrong-policy"
    | "bad-size"
    | "bad-digest"
    | "bad-version"
    | "bad-dimensions"
    | "missing-page"
    | "trailing-bytes"
    | "wrong-disposition"
    | "partial";
};

type Options = {
  family?: "signer" | "viewer";
  invitation?: string | ((page: Page) => string | undefined);
  landingIssuedAt?: number;
  hold?: Partial<
    Record<
      "start" | "redeem" | "continue" | "verify" | "notice" | "logout",
      Promise<void>
    >
  >;
  start?: "duplicate" | "oversized" | "redirect" | "lost" | "denied";
  redeem?: "crossed" | "lost";
  continuations?: readonly ContinueReply[] | ContinuePlan;
  allowHistoryRestore?: boolean;
  observeCodeEntry?: boolean;
  observeVerified?: boolean;
  observeNotice?: boolean;
  notice?: NoticeOptions;
  holdConsent?: (page: Page) => Promise<void> | undefined;
  consent?: ConsentReply;
  fieldPlan?: FieldPlanOptions;
  draft?: {
    display?: "normal" | "crossed" | "incomplete";
    reply?: "lost" | "wrong-ack";
    hold?: Promise<void>;
  };
  documents?: (command: DocumentCommand, ordinal: number) => DocumentOptions;
  verifications?: readonly VerifyReply[];
  codes?: readonly string[];
  logout?: "lost" | "denied" | "redirect";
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
    entry: undefined as ReturnType<typeof codeEntry> | undefined,
    verifications: 0,
    session: undefined as VerifiedSession | undefined,
    noticeRequested: false,
    consentProof: "gc1." + secret(),
    consentRequested: false,
    fieldPlanProof: "gc1." + secret(),
    fieldPlanOffered: false,
    fieldPlanRequested: false,
    submitDraftProof: "gc1." + secret(),
    confirmDraftProof: "gc1." + secret(),
    submitted: false,
    confirmed: false,
    documentGrants: [] as DocumentGrant[],
    usedDocumentProofs: new Set<string>(),
  };
}

function codeEntry(flow: { tab: { flowId: string }; challengeId: string }) {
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

function verificationResult(
  flow: ReturnType<typeof createFlow>,
  retry: boolean,
  now: number,
): VerificationResult {
  if (retry) {
    const tab = codeEntry(flow);
    flow.entry = tab;
    return {
      outcome: "metered_denial",
      eligible: true,
      codeEntry: { tab, expiresAt: now + 10_000 },
    };
  }
  const sessionId = randomUUID();
  return {
    outcome: "session_created",
    sessionId,
    cookie: "gs1." + sessionId + "." + secret(),
    expiresAt: now + 60_000,
    tab: {
      flowId: flow.tab.flowId,
      proof: "gt1." + secret(),
      commands: {
        "open-notice": "gc1." + secret(),
        logout: "gc1." + secret(),
      },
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
    respondToGuestVerification,
    verificationResultDigest,
    noticeHeaders,
  } = await broker(options.draft);
  const draftFixture = options.draft
    ? await import("./signing-guest-draft.browser.ts")
    : undefined;
  const family = options.family ?? "signer";
  const flows = new WeakMap<Page, ReturnType<typeof createFlow>>();
  let firstFlow: ReturnType<typeof createFlow> | undefined;
  const events = {
    starts: 0,
    redeems: 0,
    continuations: 0,
    verifications: 0,
    notices: 0,
    consents: 0,
    fieldPlans: 0,
    fieldPlansValid: true,
    submissions: 0,
    submissionsValid: true,
    confirmations: 0,
    confirmationsValid: true,
    documents: [] as { command: DocumentCommand; ordinal: number }[],
    documentsValid: true,
    logouts: 0,
    verifiedLogouts: 0,
    unexpected: 0,
    exits: 0,
    startValid: false,
    redeemValid: false,
    continuationsValid: true,
    verificationsValid: true,
    noticesValid: true,
    consentsValid: true,
    logoutsValid: true,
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
        const rendered = render(
          observation,
          options.landingIssuedAt ?? Date.now(),
        );
        if (options.allowHistoryRestore) {
          // Chromium excludes no-store landings after the guest POSTs.
          // Context routing keeps the HTTP cache disabled.
          rendered.headers.set("cache-control", "private, no-cache");
        }
        await send(route, rendered, (body) => {
          const observed = options.observeCodeEntry
            ? observeCodeEntry(body)
            : body;
          const verified = options.observeVerified
            ? observeVerified(observed)
            : observed;
          const observedNotice = options.observeNotice
            ? observeNotice(verified)
            : verified;
          const observedFields = options.fieldPlan
            ? observeFieldEditor(observedNotice)
            : observedNotice;
          return observeExit(observedFields);
        });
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
      if (method !== "POST" || !guestCommands.includes(target)) {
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
        if (options.hold?.start) await options.hold.start;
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
      if (target === noticePath) {
        events.notices++;
        const { session } = flow;
        const cookies = headers.cookie?.split("; ") ?? [];
        const valid =
          common &&
          session !== undefined &&
          !flow.noticeRequested &&
          body === JSON.stringify({ flowId }) &&
          tabProof === session.tab.proof &&
          proof === session.tab.commands["open-notice"] &&
          cookies.includes(
            `__Secure-oc-guest-session-${flowId}=${session.cookie}`,
          ) &&
          !cookies.some((pair) =>
            pair.startsWith(`__Secure-oc-guest-pre-${flowId}=`),
          );
        events.noticesValid &&= valid;
        if (!valid) {
          await route.abort();
          return;
        }

        flow.noticeRequested = true;
        if (options.hold?.notice) await options.hold.notice;
        const kind = options.notice?.reply;
        if (kind === "lost") {
          await route.abort();
          return;
        }
        if (kind === "denied") {
          await route.fulfill({
            status: 400,
            headers: noticeHeaders,
            body: '{"error":"Unable to continue."}',
          });
          return;
        }
        if (kind === "redirect") {
          await route.fulfill({ status: 302, headers: { Location: "/exit" } });
          return;
        }
        await route.fulfill({
          headers: {
            ...noticeHeaders,
            "Content-Type": kind === "wrong-type" ? "text/plain" : json,
            "Cache-Control":
              kind === "cacheable"
                ? "private, max-age=60"
                : "private, no-store",
          },
          body: await noticeBody(
            family,
            options.notice,
            session,
            flow.consentProof,
            (grants) => {
              flow.documentGrants = grants;
            },
          ),
        });
        return;
      }
      if (target === previewPath || target === downloadPath) {
        const command = target === previewPath ? "preview" : "download";
        const { session } = flow;
        const { documentGrants, usedDocumentProofs } = flow;
        const ordinal =
          1 +
          documentGrants.findIndex(
            (grant, index) =>
              grant[command] === proof &&
              body === JSON.stringify({ flowId, ordinal: index + 1 }),
          );
        events.documents.push({ command, ordinal });
        const cookies = headers.cookie?.split("; ") ?? [];
        const sessionName = `__Secure-oc-guest-session-${flowId}=`;
        const selected = cookies.filter((pair) => pair.startsWith(sessionName));
        const valid =
          common &&
          session !== undefined &&
          flow.noticeRequested &&
          options.notice?.mode !== "sealed" &&
          ordinal > 0 &&
          !usedDocumentProofs.has(proof) &&
          tabProof === session.tab.proof &&
          selected.length === 1 &&
          selected[0] === sessionName + session.cookie &&
          !cookies.some((pair) =>
            pair.startsWith(`__Secure-oc-guest-pre-${flowId}=`),
          );
        events.documentsValid &&= valid;
        if (!valid) {
          await route.abort();
          return;
        }

        usedDocumentProofs.add(proof);
        await sendDocument(
          route,
          command,
          options.documents?.(command, ordinal),
        );
        return;
      }
      if (target === consentPath) {
        events.consents++;
        const { session } = flow;
        const cookies = headers.cookie?.split("; ") ?? [];
        const sessionName = `__Secure-oc-guest-session-${flowId}=`;
        const sessionCookies = cookies.filter((pair) =>
          pair.startsWith(sessionName),
        );
        const valid =
          common &&
          family === "signer" &&
          session !== undefined &&
          flow.noticeRequested &&
          !flow.consentRequested &&
          body === JSON.stringify({ flowId, version: 1, accepted: true }) &&
          tabProof === session.tab.proof &&
          proof === flow.consentProof &&
          sessionCookies.length === 1 &&
          sessionCookies[0] === sessionName + session.cookie &&
          !cookies.some((pair) =>
            pair.startsWith(`__Secure-oc-guest-pre-${flowId}=`),
          );
        events.consentsValid &&= valid;
        if (!valid) {
          await route.abort();
          return;
        }

        flow.consentRequested = true;
        await options.holdConsent?.(page);
        const kind = options.consent;
        if (kind === "lost") {
          await route.abort();
          return;
        }
        const draft = options.fieldPlan;
        const sealed = options.notice?.mode === "sealed";
        flow.fieldPlanOffered = Boolean(
          draft && (!sealed || draft.consent === "sealed-proof"),
        );
        let recorded = '{"status":"recorded"}';
        if (flow.fieldPlanOffered) {
          const fieldPlanProof =
            draft?.consent === "reused-proof"
              ? flow.consentProof
              : flow.fieldPlanProof;
          recorded = JSON.stringify(
            draft?.consent === "wrong-order"
              ? { fieldPlanProof, status: "recorded" }
              : { status: "recorded", fieldPlanProof },
          );
        }
        const replies: Partial<Record<ConsentReply, string>> = {
          denied: '{"error":"Unable to continue."}',
          duplicate: '{"status":"recorded","status":"recorded"}',
          oversized: recorded + " ".repeat(512),
          "extra-field": '{"status":"recorded","receipt":null}',
          unconfirmed: '{"status":"pending"}',
        };
        await route.fulfill({
          status: kind === "denied" ? 400 : 200,
          headers: {
            ...noticeHeaders,
            "Content-Type": kind === "wrong-type" ? "text/plain" : json,
            "Cache-Control":
              kind === "cacheable"
                ? "private, max-age=60"
                : "private, no-store",
            "Referrer-Policy": kind === "referrer" ? "origin" : "no-referrer",
            ...(!kind && flow.fieldPlanOffered
              ? { "Content-Length": String(Buffer.byteLength(recorded)) }
              : {}),
          },
          body: kind ? (replies[kind] ?? recorded) : recorded,
        });
        return;
      }
      if (target === fieldPlanPath) {
        events.fieldPlans++;
        const { session } = flow;
        const cookies = headers.cookie?.split("; ") ?? [];
        const sessionName = `__Secure-oc-guest-session-${flowId}=`;
        const sessionCookies = cookies.filter((pair) =>
          pair.startsWith(sessionName),
        );
        const valid =
          common &&
          family === "signer" &&
          session !== undefined &&
          flow.consentRequested &&
          flow.fieldPlanOffered &&
          options.notice?.mode !== "sealed" &&
          !flow.fieldPlanRequested &&
          body === JSON.stringify({ flowId }) &&
          tabProof === session.tab.proof &&
          proof === flow.fieldPlanProof &&
          sessionCookies.length === 1 &&
          sessionCookies[0] === sessionName + session.cookie &&
          !cookies.some((pair) =>
            pair.startsWith(`__Secure-oc-guest-pre-${flowId}=`),
          );
        events.fieldPlansValid &&= valid;
        if (!valid) {
          await route.abort();
          return;
        }

        flow.fieldPlanRequested = true;
        const draft = options.fieldPlan;
        await draft?.hold?.(page);
        if (draft?.reply === "lost") {
          await route.abort();
          return;
        }
        const fields = draft?.rows ?? draftFixture?.rows ?? assignedRows;
        const submitDraftProof =
          draft?.reply === "reused-proof"
            ? flow.fieldPlanProof
            : flow.submitDraftProof;
        let payload = JSON.stringify({ fields, submitDraftProof });
        if (draft?.reply === "wrong-order") {
          payload = JSON.stringify({ submitDraftProof, fields });
        } else if (draft?.reply === "selector") {
          payload = JSON.stringify({ fields, submitDraftProof, flowId });
        } else if (draft?.reply === "duplicate") {
          payload = payload.replace('{"fields":', '{"fields":null,"fields":');
        } else if (draft?.reply === "oversized") {
          payload += " ".repeat(65_536);
        }
        const extraByte = draft?.reply === "wrong-length" ? 1 : 0;
        const length = Buffer.byteLength(payload) + extraByte;
        await route.fulfill({
          headers: {
            ...noticeHeaders,
            "Content-Length": String(length),
            ...(draft?.reply === "wrong-policy"
              ? { "X-Content-Type-Options": "none" }
              : {}),
          },
          body: payload,
        });
        return;
      }
      if (target === submitDraftPath || target === confirmDraftPath) {
        const submitting = target === submitDraftPath;
        const { session } = flow;
        const cookies = headers.cookie?.split("; ") ?? [];
        const name = `__Secure-oc-guest-session-${flowId}=`;
        const selected = cookies.filter((pair) => pair.startsWith(name));
        const valid =
          common &&
          draftFixture !== undefined &&
          family === "signer" &&
          session !== undefined &&
          flow.fieldPlanRequested &&
          tabProof === session.tab.proof &&
          selected.length === 1 &&
          selected[0] === name + session.cookie &&
          !cookies.some((pair) =>
            pair.startsWith(`__Secure-oc-guest-pre-${flowId}=`),
          ) &&
          (submitting
            ? !flow.submitted &&
              proof === flow.submitDraftProof &&
              flow.documentGrants.every(({ preview }) =>
                flow.usedDocumentProofs.has(preview),
              ) &&
              body === JSON.stringify({ flowId, values: draftFixture.values })
            : flow.submitted &&
              !flow.confirmed &&
              proof === flow.confirmDraftProof &&
              body === JSON.stringify({ flowId, confirmed: true }));
        if (submitting) {
          events.submissions++;
          events.submissionsValid &&= valid;
        } else {
          events.confirmations++;
          events.confirmationsValid &&= valid;
        }
        if (!valid || !draftFixture) {
          await route.abort();
          return;
        }

        let payload: string;
        const responseHeaders = new Headers(noticeHeaders);
        if (submitting) {
          flow.submitted = true;
          payload = JSON.stringify({
            pages: [2, 2],
            confirmDraftProof: flow.confirmDraftProof,
          });
          responseHeaders.set(
            "x-synthetic-draft",
            await draftFixture.projection(flowId),
          );
        } else {
          flow.confirmed = true;
          await options.draft?.hold;
          if (options.draft?.reply === "lost") {
            await route.abort();
            return;
          }
          payload = JSON.stringify({
            signed: options.draft?.reply !== "wrong-ack",
          });
        }
        responseHeaders.set(
          "Content-Length",
          String(Buffer.byteLength(payload)),
        );
        await route.fulfill({
          headers: Object.fromEntries(responseHeaders),
          body: payload,
        });
        return;
      }
      if (target === logoutPath) {
        events.logouts++;
        const { entry, session } = flow;
        const cookies = headers.cookie?.split("; ") ?? [];
        const pendingName = "__Secure-oc-guest-pre-" + flowId;
        const sessionName = "__Secure-oc-guest-session-" + flowId;
        const cookieName = session ? sessionName : pendingName;
        const cookieValue = session ? session.cookie : cookie;
        const otherName = session ? pendingName : sessionName;
        const expectedBody = session
          ? JSON.stringify({ flowId })
          : JSON.stringify({ flowId, challengeId: entry?.challengeId });
        const valid =
          common &&
          entry !== undefined &&
          body === expectedBody &&
          tabProof === (session?.tab.proof ?? tab.proof) &&
          proof === (session?.tab.commands.logout ?? entry.commands.logout) &&
          cookies.includes(cookieName + "=" + cookieValue) &&
          !cookies.some((pair) => pair.startsWith(otherName + "="));
        events.logoutsValid &&= valid;
        if (session) events.verifiedLogouts++;
        if (options.hold?.logout) await options.hold.logout;
        if (!valid || options.logout === "lost") {
          await route.abort();
          return;
        }
        if (options.logout === "denied") {
          await route.fulfill({ status: 400, contentType: json, body: "{}" });
          return;
        }
        if (options.logout === "redirect") {
          await route.fulfill({ status: 302, headers: { Location: "/exit" } });
          return;
        }

        await route.fulfill({
          status: 204,
          headers: {
            "cache-control": "private, no-store",
            "set-cookie":
              cookieName +
              "=; Max-Age=0; Path=/signing/guest/; Secure; HttpOnly; SameSite=Strict",
          },
        });
        return;
      }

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

        if (options.hold?.redeem) await options.hold.redeem;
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
        const entry = codeEntry(flow);
        flow.entry = entry;
        const reply = await respondToGuestRedemption(
          makePendingCommand(
            normalized,
            { origin, tab: tabProof, proof },
            cookie,
          ),
          Date.now,
          async () => ({
            tab: entry,
            expiresAt: Date.now() + 10_000,
          }),
          new AbortController().signal,
        );
        await send(route, reply);
        return;
      }

      if (target === verifyPath) {
        events.verifications++;
        const index = flow.verifications++;
        const normalized = readPendingBody("verify", body);
        const entry = flow.entry;
        const expectedCode = options.codes?.[index] ?? syntheticCode;
        const valid =
          bound &&
          flow.redeemed &&
          entry !== undefined &&
          normalized?.command === "verify" &&
          normalized.flowId === flowId &&
          normalized.challengeId === entry.challengeId &&
          normalized.code === expectedCode &&
          proof === entry.commands.verify;
        events.verificationsValid &&= valid;
        if (!valid || normalized?.command !== "verify") {
          await route.abort();
          return;
        }

        if (options.hold?.verify) await options.hold.verify;
        const kind = options.verifications?.[index] ?? "success";
        if (kind === "lost") {
          await route.abort();
          return;
        }

        const now = Date.now();
        const requestExpiresAt = now + 10_000;
        const reply = await respondToGuestVerification(
          makePendingCommand(
            normalized,
            { origin, tab: tabProof, proof },
            cookie,
          ),
          {
            trustedNow: Date.now,
            requestExpiresAt,
            signal: new AbortController().signal,
          },
          async ({ requestId }, exchange) => {
            const loginRole = "signing_guest";
            const operation = {
              requestId,
              origin,
              flowId,
              target: {
                command: "verify_code",
                operationId: randomUUID(),
                companyId: randomUUID(),
                envelopeId: randomUUID(),
                reviewRevisionId: randomUUID(),
                assignmentId: randomUUID(),
                purpose: family === "viewer" ? "view" : "sign",
                attemptId: null,
                challengeId: flow.challengeId,
                loginRole,
              },
              transaction: { backendPid: 1234, xid: "4294967312", loginRole },
            };
            exchange.pin({ ...operation, expiresAt: requestExpiresAt });
            const result = verificationResult(flow, kind !== "success", now);
            if (result.outcome === "session_created") flow.session = result;
            if (kind !== "denied") {
              exchange.confirm({
                ...operation,
                source: "original",
                commandTag: "COMMIT",
                readyStatus: "I",
                outcome: result.outcome,
                resultDigest: verificationResultDigest(result),
              });
            }
            return { requestId, origin, flowId, result };
          },
        );
        if (kind === "success" || kind === "retry" || kind === "denied") {
          await send(route, reply);
          return;
        }

        // Alter one synthetic response after the real projector has run.
        await route.fulfill({
          contentType: kind === "wrong-type" ? "text/plain" : json,
          body: await malformedVerification(reply, kind, flow, proof),
        });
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
      if (options.hold?.continue) await options.hold.continue;
      const continuations =
        typeof options.continuations === "function"
          ? options.continuations(page)
          : options.continuations;
      const failure = continuations?.[flow.sequence - 1];
      const entry = codeEntry(flow);
      flow.entry = entry;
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

async function malformedVerification(
  response: Response,
  kind: VerifyReply,
  flow: ReturnType<typeof createFlow>,
  sourceVerifyProof: string,
) {
  const reply = (await response.json()) as ReturnType<typeof codeEntry>;
  switch (kind) {
    case "crossed-flow":
      reply.flowId = randomUUID();
      break;
    case "crossed-challenge":
      reply.challengeId = randomUUID();
      break;
    case "old-proof":
      reply.commands.verify = sourceVerifyProof;
      break;
    case "old-tab":
      return JSON.stringify({
        flowId: reply.flowId,
        proof: flow.tab.proof,
        commands: {
          "open-notice": "gc1." + secret(),
          logout: "gc1." + secret(),
        },
      });
    case "extra-field":
      return JSON.stringify({ ...reply, unexpected: "synthetic" });
    case "duplicate":
      return JSON.stringify(reply).replace(
        '{"flowId"',
        '{"flowId":null,"flowId"',
      );
    case "oversized":
      return JSON.stringify(reply) + " ".repeat(513);
  }
  return JSON.stringify(reply);
}

async function noticeBody(
  family: "signer" | "viewer",
  options: NoticeOptions | undefined,
  session: VerifiedSession,
  consentProof: string,
  saveGrants: (grants: DocumentGrant[]) => void,
) {
  const [projection, reviewFixture] = await Promise.all([
    import("../../../packages/signing/src/guest-notice.ts"),
    import("../../../packages/signing/src/review-commitment.fixture.ts"),
  ]);
  const kind = options?.reply;
  const signing = (family === "signer") !== (kind === "crossed-purpose");
  const mode = signing ? (options?.mode ?? "standard") : "standard";
  const purpose = signing ? "signing" : "secure-send";
  const review = reviewFixture.fixture(mode, purpose);
  if (mode === "standard") {
    review.assignment.grants[0].access = "preview-only";
    review.assignment.review.grants[0].access = "preview-only";
  }

  const now = Date.now();
  const utc = (time: number) =>
    new Date(time).toISOString().replace("Z", "456Z");
  const expiresAt = utc(options?.expiresAt ?? now + 3_600_000);
  review.terms.expiresAt = expiresAt;
  const { companyId, envelopeId, reviewRevisionId } = review.review;
  const result = projection.buildGuestNotice(
    review,
    reviewFixture.storedReview(review),
    { journalCount: 1, signatures: [] },
    {
      scope: {
        companyId,
        envelopeId,
        reviewRevisionId,
        assignmentId: review.assignment.assignments[0].assignmentId,
        purpose: signing ? "sign" : "view",
        attemptId: null,
      },
      expiresAt,
      checkedAt: utc(now),
    },
  );
  if (!result.success) throw new Error("Missing synthetic notice display.");

  const { notice } = result;
  const command = () => "gc1." + secret();
  const proofs = {
    documents: notice.documents.map(({ access }) => ({
      preview: command(),
      download: access === "preview-only" ? null : command(),
    })),
    consent: signing ? consentProof : null,
  };
  saveGrants(proofs.documents);
  let display: unknown = notice;
  switch (kind) {
    case "selector":
      return JSON.stringify({ notice, proofs, flowId: session.tab.flowId });
    case "wrong-label":
      display = {
        ...notice,
        documents: notice.documents.map((document) => ({
          ...document,
          label: "<img src=/exit>",
        })),
      };
      break;
    case "wrong-expiry":
      display = { ...notice, expiresAt: "2027-02-30T01:00:00.123456Z" };
      break;
    case "wrong-disclosure":
      display = { ...notice, accessNotice: "Synthetic replacement." };
      break;
    case "reordered":
      display = { ...notice, documents: [...notice.documents].reverse() };
      break;
    case "proof-count":
      proofs.documents.pop();
      break;
    case "forbidden-download":
      proofs.documents[0].download = command();
      break;
    case "missing-download":
      proofs.documents[1].download = null;
      break;
    case "wrong-consent":
      proofs.consent = signing ? null : command();
      break;
    case "reused-proof":
      proofs.documents[0].preview = "gc1." + session.tab.proof.slice(4);
      break;
    case "duplicate-proof":
      proofs.documents[1].preview = proofs.documents[0].preview;
      break;
    case "wrong-proof":
      proofs.documents[0].preview = "gc1." + "B".repeat(43);
      break;
  }

  const body = JSON.stringify({ notice: display, proofs });
  if (kind === "duplicate") {
    return body.replace('{"notice"', '{"notice":null,"notice"');
  }
  if (kind === "oversized") return body + " ".repeat(4096);
  return body;
}

function previewFrame(pages: number) {
  const frame = Buffer.alloc(8 + 11 * pages);
  frame.write("OCGP", 0);
  frame.writeUInt8(1, 4);
  frame.writeUInt16BE(pages, 6);
  for (let page = 0; page < pages; page++) {
    const offset = 8 + 11 * page;
    frame.writeUInt16BE(1, offset);
    frame.writeUInt16BE(1, offset + 2);
    frame.writeUInt32BE(3, offset + 4);
    frame.fill(page === 0 ? 255 : 128, offset + 8, offset + 11);
  }
  return frame;
}

function blankPdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((value, index) => {
    const offset = String(pdf.length).padStart(10, "0");
    pdf += `${index + 1} 0 obj\n${value}\nendobj\n`;
    return offset + " 00000 n \n";
  });
  return Buffer.from(
    pdf +
      "xref\n0 4\n0000000000 65535 f \n" +
      offsets.join("") +
      "trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n" +
      pdf.length +
      "\n%%EOF\n",
  );
}

async function sendDocument(
  route: Route,
  command: DocumentCommand,
  options: DocumentOptions = {},
) {
  const { reply, pages = 2, expiresAt = Date.now() + 12_000 } = options;
  if (reply === "lost") {
    await route.abort();
    return;
  }
  const { sendDocumentOutput } =
    await import("../../../packages/signing/src/guest-verification/document-response.ts");
  const preview = command === "preview";
  let body =
    preview === (reply !== "crossed-body") ? previewFrame(pages) : blankPdf();
  if (reply === "bad-version") body[4] = 2;
  if (reply === "bad-dimensions") body.writeUInt16BE(4097, 8);
  if (reply === "missing-page") body.writeUInt16BE(pages + 1, 6);
  if (reply === "trailing-bytes") body = Buffer.concat([body, Buffer.alloc(1)]);
  const response = sendDocumentOutput(
    Uint8Array.from(body),
    {
      kind: preview ? "rendered-preview" : "normalized-pdf",
      sha256: createHash("sha256").update(body).digest("hex"),
      bytes: body.length,
    },
    expiresAt,
    {
      signal: new AbortController().signal,
      requireLive: () => expiresAt,
    },
    () => {},
  );
  const headers = Object.fromEntries(response.headers);
  if (reply === "bad-size") headers["content-length"] = String(body.length + 1);
  if (reply === "bad-digest") {
    headers["content-digest"] =
      "sha-256=:" + Buffer.alloc(32).toString("base64") + ":";
  }
  if (reply === "crossed-type") {
    headers["content-type"] = preview
      ? "application/pdf"
      : "application/vnd.opencharter.guest-preview";
  }
  if (reply === "cacheable") headers["cache-control"] = "public, max-age=60";
  if (reply === "wrong-policy") delete headers["x-content-type-options"];
  if (reply === "wrong-disposition") {
    headers["content-disposition"] = 'attachment; filename="other.pdf"';
  }
  if (reply === "partial") headers["content-range"] = "bytes 0-18/19";
  await route.fulfill({
    status: reply === "partial" ? 206 : response.status,
    headers,
    body: Buffer.from(await response.arrayBuffer()),
  });
}
