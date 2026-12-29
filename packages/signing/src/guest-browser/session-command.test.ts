// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadGuestCredentials,
  type GuestCredentialScope,
} from "../guest-credentials.ts";
import type { Active, Command } from "../guest-proofs/verified-contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { loadGuestBrowserBoundary } from "./request-admission.ts";

const authority = "signing.example.test:8443";
const origin = "https://" + authority;
const companyId = randomUUID();
const startedAt = 1_000_000;
const challengeAt = startedAt + 1_000;
const verifiedAt = challengeAt + 1_000;
const issuedAt = verifiedAt + 1;
const expiresAt = verifiedAt + 900_000;
const authorityExpiresAt = expiresAt + 60_000;

function sessionCookie(flowId: string, credential: string) {
  return "__Secure-oc-guest-session-" + flowId + "=" + credential;
}

function fixture(purpose: GuestCredentialScope["purpose"] = "sign") {
  const broker = loadGuestBrowserBoundary({ origin, keyVersion: 1 });
  const proofs = loadGuestProofs({ origin, companyId, keyGeneration: 1 });
  const credentials = loadGuestCredentials();
  const worker = proofs.verifiedFlow(1);
  const start = proofs.issueStart(
    purpose === "view" ? "viewer" : "signer",
    startedAt,
  );
  const { binding, current } = start.durable;
  const { cookieVerifier, tabVerifier, ...anchor } = binding;
  const { flowId } = anchor;
  const scope = {
    companyId,
    envelopeId: randomUUID(),
    reviewRevisionId: randomUUID(),
    assignmentId: randomUUID(),
    ...(purpose === "final-confirmation"
      ? { purpose, attemptId: randomUUID() }
      : { purpose, attemptId: null }),
  };
  const invitation = credentials.issueInvitation(
    scope,
    startedAt + 60_000,
    startedAt,
  );
  const admitted = credentials.verifyInvitation(
    invitation.credential,
    companyId,
    purpose,
    challengeAt,
  );
  if (!admitted) throw new Error("Synthetic invitation failed.");

  const codeContext = {
    scope: admitted.scope,
    challengeId: randomUUID(),
    invitationVerifier: admitted.verifier,
    expiresAt: challengeAt + 600_000,
  };
  const challenge = {
    ...codeContext,
    invitationId: randomUUID(),
    invitationExpiresAt: admitted.expiresAt,
    issuedAt: challengeAt,
  };
  const code = credentials.issueCode(codeContext, challengeAt);
  const comparison = credentials.compareCode(
    code.code,
    codeContext,
    code.verifier,
    verifiedAt,
  );
  if (comparison !== "equal") {
    throw new Error("Synthetic code comparison failed.");
  }

  const entry = proofs.issueCodeEntry(
    { ...anchor, cookieVerifier, tabVerifier },
    current,
    challenge,
    authorityExpiresAt,
    challengeAt,
  );
  const source = entry.durable.current.context;
  const slot = {
    anchor,
    source,
    command: "verify" as const,
    operationId: randomUUID(),
    credentialKeyVersion: 1,
  };
  const { credential, sessionId, verifier } = credentials.issueSession(
    { scope, challengeId: challenge.challengeId, expiresAt },
    verifiedAt,
  );
  const session = { id: sessionId, keyVersion: 1, expiresAt, verifier };
  const prepared = worker.prepare(
    {
      binding,
      current: entry.durable.current,
      request: {
        origin,
        flowId,
        challengeId: challenge.challengeId,
        cookie: start.cookie,
        tab: start.tab.proof,
        proof: entry.tab.commands.verify,
      },
      locked: {
        slot,
        authorityExpiresAt,
        flowState: "code",
        invitationState: "redeemed",
        challengeState: "pending",
      },
      session,
    },
    credential,
    verifiedAt,
  );
  const live: Active = {
    slot,
    session,
    generation: source.generation + 1,
    verifiedAt,
    issuedAt,
    authorityExpiresAt,
    flowState: "verified",
    invitationState: "redeemed",
    challengeState: "consumed",
    sessionState: "active",
  };
  if (!prepared) throw new Error("Synthetic session preparation failed.");
  const stored = structuredClone(prepared.durable);
  const tab = prepared.takeTransient(stored, live, issuedAt);
  if (!tab) throw new Error("Synthetic session proof release failed.");
  const { proof: tabProof, commands } = tab;

  const cookie = sessionCookie(flowId, credential);
  const pendingCookie = "__Secure-oc-guest-pre-" + flowId + "=" + start.cookie;
  function request(
    command: Command,
    raw = JSON.stringify({ flowId }),
    fields = [cookie],
  ) {
    const body = Buffer.from(raw);
    return {
      method: "POST",
      authority,
      path: "/signing/guest/" + command,
      redirected: false,
      headers: {
        host: [authority],
        origin: [origin],
        "content-type": ["application/json"],
        "content-length": [String(body.length)],
        "sec-fetch-site": ["same-origin"],
        "sec-fetch-mode": ["cors"],
        "sec-fetch-dest": ["empty"],
        "x-opencharter-csrf": [commands[command]],
        "x-opencharter-guest-tab": [tabProof],
        cookie: fields,
      },
      body,
    };
  }

  return {
    broker,
    worker,
    stored,
    live,
    flowId,
    credential,
    cookie,
    pendingCookie,
    tab,
    pending: { proof: entry.tab.commands.logout, tab: start.tab.proof },
    request,
  };
}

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

const commands = ["open-notice", "logout"] as const;

describe("verified guest browser commands", () => {
  it.each(["sign", "view", "final-confirmation"] as const)(
    "hands both %s commands to T189 using the exact split-cookie observation",
    (purpose) => {
      const f = fixture(purpose);
      const other = fixture();
      for (const command of commands) {
        const input = f.request(command, undefined, [
          "theme=dark; " + other.pendingCookie,
          f.cookie + "; " + other.cookie,
        ]);
        const offsetBody = Buffer.concat([Buffer.from("x"), input.body]);
        input.body = offsetBody.subarray(1);
        const handoff = f.broker.readGuestCommand(input, issuedAt);
        if (
          handoff?.command !== "open-notice" &&
          handoff?.command !== "session-logout"
        ) {
          throw new Error("Missing verified guest command.");
        }

        input.body.fill(0);
        input.headers.cookie.fill("theme=light");
        input.headers.origin[0] = "https://changed.example.test";
        input.headers["x-opencharter-csrf"][0] = f.pending.proof;
        input.headers["x-opencharter-guest-tab"][0] = f.pending.tab;
        input.path = "/signing/guest/verify";

        expect(handoff.command).toBe(
          command === "logout" ? "session-logout" : command,
        );
        expect(Object.isFrozen(handoff)).toBe(true);
        expect(Object.isFrozen(handoff.request)).toBe(true);
        expect(Object.keys(handoff).sort()).toEqual(["command", "request"]);
        expect(Object.keys(handoff.request).sort()).toEqual([
          "cookie",
          "flowId",
          "origin",
          "proof",
          "tab",
        ]);
        expect(handoff.request.origin === origin).toBe(true);
        expect(handoff.request.flowId === f.flowId).toBe(true);
        expect(handoff.request.cookie === f.credential).toBe(true);
        expect(handoff.request.tab === f.tab.proof).toBe(true);
        expect(handoff.request.proof === f.tab.commands[command]).toBe(true);
        expect(
          f.worker.verify(f.stored, f.live, handoff.request, command, issuedAt),
        ).toBe(true);
        expect(
          f.worker.verify(
            f.stored,
            f.live,
            handoff.request,
            command,
            expiresAt,
          ),
        ).toBe(false);
      }
    },
  );

  it.each(commands)("denies %s body and stage aliases", (command) => {
    const { broker, cookie, flowId, pendingCookie, request } = fixture();
    const canonical = JSON.stringify({ flowId });
    const pending = JSON.stringify({ flowId, challengeId: null });
    const escapedFlow =
      "\\u00" + flowId.charCodeAt(0).toString(16) + flowId.slice(1);
    for (const input of [
      request(command, canonical, [pendingCookie]),
      request(command, pending),
      request(command, pending, [cookie, pendingCookie]),
      request(command, canonical, [cookie, pendingCookie]),
      request(command, canonical, [cookie, cookie]),
      request(command, canonical.replace("flowId", "flow\\u0049d")),
      request(command, canonical.replace(flowId, escapedFlow)),
      request(command, JSON.stringify({ flowId: "A" + flowId.slice(1) })),
      request(command, canonical.replace("}", ',"flowId":"' + flowId + '"}')),
      request(command, canonical.replace("}", ',"sessionId":null}')),
      request(command, canonical + "\n"),
      request(command, " " + canonical),
      request(command, "\ufeff" + canonical),
      { ...request(command), path: "/signing/guest/verify" },
      { ...request(command), path: "/signing/guest/resend" },
    ]) {
      expect(broker.readGuestCommand(input, issuedAt) === undefined).toBe(true);
    }
  });

  it.each(commands)(
    "leaves syntactically valid mismatches on %s for T189 to deny",
    (command) => {
      const f = fixture();
      const other = fixture();
      const otherCommand = command === "logout" ? "open-notice" : "logout";
      const inputs = [
        f.request(command),
        f.request(command),
        f.request(command),
        f.request(command, undefined, [
          sessionCookie(f.flowId, other.credential),
        ]),
      ];
      inputs[0].headers["x-opencharter-csrf"] = [f.tab.commands[otherCommand]];
      inputs[1].headers["x-opencharter-guest-tab"] = [other.tab.proof];
      inputs[2].headers["x-opencharter-csrf"] = [f.pending.proof];
      inputs[2].headers["x-opencharter-guest-tab"] = [f.pending.tab];
      for (const input of inputs) {
        const handoff = f.broker.readGuestCommand(input, issuedAt);
        if (
          handoff?.command !== "open-notice" &&
          handoff?.command !== "session-logout"
        ) {
          throw new Error("Missing syntactically valid command.");
        }
        expect(
          f.worker.verify(f.stored, f.live, handoff.request, command, issuedAt),
        ).toBe(false);
      }
    },
  );

  it.each(commands)(
    "rejects ambiguous %s transport and credentials",
    (command) => {
      const f = fixture();
      const other = fixture();
      const input = f.request(command);
      function withHeaders(overrides: Record<string, string[]>) {
        return { ...input, headers: { ...input.headers, ...overrides } };
      }

      const padding = "x=".padEnd(8192 - f.cookie.length, "x");
      expect(
        f.broker.readGuestCommand(
          withHeaders({ cookie: [padding, f.cookie] }),
          issuedAt,
        ) !== undefined,
      ).toBe(true);

      for (const candidate of [
        { ...input, method: "OPTIONS" },
        { ...input, path: input.path + "?" },
        { ...input, path: input.path.replace("guest", "%67uest") },
        { ...input, authority: "signing.example.test" },
        { ...input, redirected: true },
        withHeaders({ host: [authority, authority] }),
        withHeaders({ origin: ["null"] }),
        withHeaders({ origin: [origin, origin] }),
        withHeaders({ origin: ["https://sibling.example.test:8443"] }),
        withHeaders({ "sec-fetch-mode": ["navigate"] }),
        withHeaders({ "x-forwarded-host": [authority] }),
        withHeaders({ "content-type": ["application/json; charset=utf-8"] }),
        withHeaders({ "content-encoding": ["gzip"] }),
        withHeaders({ "transfer-encoding": ["chunked"] }),
        withHeaders({ "content-length": [String(input.body.length - 1)] }),
        withHeaders({ "content-length": ["0" + input.body.length] }),
        withHeaders({
          "content-length": [
            String(input.body.length),
            String(input.body.length),
          ],
        }),
        withHeaders({ "x-opencharter-csrf": ["malformed"] }),
        withHeaders({ "x-opencharter-guest-tab": [f.tab.proof, f.tab.proof] }),
        withHeaders({ cookie: [other.cookie] }),
        withHeaders({ cookie: [f.cookie, other.cookie, other.cookie] }),
        withHeaders({ cookie: [f.cookie.slice(0, -1) + "_"] }),
        withHeaders({ cookie: [f.cookie.replace("=gs1.", '="gs1.') + '"'] }),
        withHeaders({ cookie: [f.cookie.replace("__Secure", "__secure")] }),
        withHeaders({ cookie: [f.cookie.replace("=gs1.", "=gb1.")] }),
        withHeaders({ cookie: [padding + "x", f.cookie] }),
        withHeaders({ cookie: [f.cookie, ...Array<string>(8).fill("x=y")] }),
        { ...input, body: Buffer.alloc(65_537) },
        { ...input, body: Buffer.alloc(input.body.length, 0xff) },
        {
          ...input,
          body: new Uint8Array(new SharedArrayBuffer(input.body.length)),
        },
      ]) {
        expect(
          f.broker.readGuestCommand(candidate, issuedAt) === undefined,
        ).toBe(true);
      }

      const getter = vi.fn(() => f.cookie);
      const headers = { ...input.headers, cookie: [f.cookie] };
      Object.defineProperty(headers.cookie, "0", { get: getter });
      const admitted = f.broker.readGuestCommand(
        { ...input, headers },
        issuedAt,
      );
      expect(admitted === undefined).toBe(true);
      expect(getter).not.toHaveBeenCalled();
    },
  );
});
