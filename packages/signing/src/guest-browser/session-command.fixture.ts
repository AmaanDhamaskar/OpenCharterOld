// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import {
  loadGuestCredentials,
  type GuestCredentialScope,
} from "../guest-credentials.ts";
import type { Active, Command } from "../guest-proofs/verified-contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { loadGuestBrowserBoundary } from "./request-admission.ts";

export const authority = "signing.example.test:8443";
export const origin = "https://" + authority;
const companyId = randomUUID();
const startedAt = 1_000_000;
const challengeAt = startedAt + 1_000;
const verifiedAt = challengeAt + 1_000;
export const issuedAt = verifiedAt + 1;
export const expiresAt = verifiedAt + 900_000;
const authorityExpiresAt = expiresAt + 60_000;

export function sessionCookie(flowId: string, credential: string) {
  return "__Secure-oc-guest-session-" + flowId + "=" + credential;
}

export function sessionCommandFixture(
  purpose: GuestCredentialScope["purpose"] = "sign",
) {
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
