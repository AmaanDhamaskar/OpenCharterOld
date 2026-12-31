// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import {
  loadGuestCredentials,
  readGuestSessionId,
} from "../guest-credentials.ts";
import * as pendingProofs from "./contracts.ts";
import { createDraftProofs } from "./draft-proofs.ts";
import { createNoticeProofs } from "./notice-proofs.ts";
import * as verified from "./verified-contracts.ts";

const sessionWindow = 15 * 60 * 1000;

type ProofMac = (
  domain: "tab" | "command",
  anchor: pendingProofs.Anchor,
  ...fields: unknown[]
) => Buffer;

type PendingVerify = (
  binding: pendingProofs.Binding,
  current: pendingProofs.Current,
  request: unknown,
  command: "verify",
  live: pendingProofs.Live,
  now: number,
) => boolean;

type Identity = Pick<
  verified.Active,
  "slot" | "session" | "generation" | "verifiedAt"
>;

type TabProofs = Readonly<{
  flowId: string;
  proof: string;
  commands: Readonly<Record<verified.Command, string>>;
}>;

function verifyDeadline(slot: verified.Slot) {
  return Math.min(
    slot.anchor.expiresAt,
    slot.source.expiresAt,
    slot.source.challenge.expiresAt,
  );
}

function sessionFields(identity: Identity) {
  const { slot, session, generation, verifiedAt } = identity;
  const { source } = slot;
  return [
    "verified",
    slot.command,
    slot.operationId,
    slot.credentialKeyVersion,
    source.stage,
    source.generation,
    source.issuedAt,
    source.expiresAt,
    pendingProofs.challengeFields(source.challenge),
    generation,
    verifiedAt,
    session.id,
    session.keyVersion,
    session.expiresAt,
    session.verifier,
  ];
}

export function createVerifiedFlowProofs(
  configuration: pendingProofs.Configuration,
  credentialKeyVersion: number,
  mac: ProofMac,
  matches: (expected: Buffer, verifier: string) => boolean,
  verifyPending: PendingVerify,
) {
  const credentials = loadGuestCredentials(credentialKeyVersion);

  function identityMatches(identity: Identity) {
    const { slot, session, generation, verifiedAt } = identity;
    const { anchor, source } = slot;
    return (
      anchor.companyId === configuration.companyId &&
      anchor.origin === configuration.origin &&
      anchor.keyGeneration === configuration.keyGeneration &&
      source.flowId === anchor.flowId &&
      source.challenge.scope.companyId === anchor.companyId &&
      (source.challenge.scope.purpose === "view") ===
        (anchor.family === "viewer") &&
      slot.credentialKeyVersion === credentialKeyVersion &&
      session.keyVersion === credentialKeyVersion &&
      generation === source.generation + 1 &&
      source.issuedAt >= anchor.startedAt &&
      source.issuedAt <= verifiedAt &&
      verifiedAt < verifyDeadline(slot) &&
      session.expiresAt > verifiedAt &&
      session.expiresAt - verifiedAt <= sessionWindow
    );
  }

  function matchesSession(
    { slot, session }: Identity,
    credential: unknown,
    now: number,
  ) {
    const { scope, challengeId } = slot.source.challenge;
    const exactScope =
      scope.purpose === "final-confirmation"
        ? {
            ...scope,
            purpose: scope.purpose,
            attemptId: pendingProofs.id.parse(scope.attemptId),
          }
        : { ...scope, purpose: scope.purpose, attemptId: null };
    return (
      readGuestSessionId(credential) === session.id &&
      credentials.verifySession(
        credential,
        { scope: exactScope, challengeId, expiresAt: session.expiresAt },
        session.verifier,
        now,
      )
    );
  }

  function tabMac(identity: Identity, secret: string) {
    return mac(
      "tab",
      identity.slot.anchor,
      "gt1",
      sessionFields(identity),
      secret,
    );
  }

  function commandMac(
    identity: Identity,
    tabVerifier: string,
    command: verified.Command,
    secret: string,
  ) {
    return mac(
      "command",
      identity.slot.anchor,
      "gc1",
      sessionFields(identity),
      tabVerifier,
      command,
      secret,
    );
  }

  function currentState(
    input: unknown,
    durable: verified.Durable,
    now: number,
  ) {
    pendingProofs.time.parse(now);
    const state = verified.active.parse(input);
    const { slot, session, verifiedAt, issuedAt, authorityExpiresAt } = state;
    if (
      identityMatches(state) &&
      state.generation === durable.generation &&
      verifiedAt === durable.verifiedAt &&
      issuedAt >= verifiedAt &&
      issuedAt < verifyDeadline(slot) &&
      issuedAt <= now &&
      now < Math.min(session.expiresAt, authorityExpiresAt)
    ) {
      return state;
    }
  }

  function readLiveSession(stored: unknown, live: unknown, now: number) {
    const durable = verified.durable.parse(stored);
    const state = currentState(live, durable, now);
    if (state) return { state, durable };
  }

  function authenticateRequest(
    { state, durable }: NonNullable<ReturnType<typeof readLiveSession>>,
    input: unknown,
    now: number,
  ) {
    const request = verified.sessionRequest.parse(input);
    if (
      request.origin === state.slot.anchor.origin &&
      request.flowId === state.slot.anchor.flowId &&
      matchesSession(state, request.cookie, now) &&
      matchesTab(state, durable, request.tab)
    ) {
      return request;
    }
  }

  function matchesTab(
    identity: Identity,
    durable: verified.Durable,
    proof: string,
  ) {
    const secret = pendingProofs.readProof(proof, "gt1");
    return (
      secret !== undefined &&
      matches(tabMac(identity, secret), durable.tabVerifier)
    );
  }

  function matchesCommand(
    identity: Identity,
    durable: verified.Durable,
    command: verified.Command,
    proof: string,
  ) {
    const secret = pendingProofs.readProof(proof, "gc1");
    return (
      secret !== undefined &&
      matches(
        commandMac(identity, durable.tabVerifier, command, secret),
        durable[command],
      )
    );
  }

  function holdTab(
    tab: TabProofs | undefined,
    durable: Readonly<verified.Durable>,
    expiresAt: number,
  ) {
    return Object.freeze({
      durable,
      // The caller confirms the original commit and receipt, then loads its verifiers.
      takeTransient(stored: unknown, live: unknown, now: number) {
        const next = tab;
        tab = undefined;
        if (!next) return undefined;
        try {
          const committed = verified.durable.parse(stored);
          const state = currentState(live, committed, now);
          if (
            state &&
            now < expiresAt &&
            matchesTab(state, committed, next.proof) &&
            matchesCommand(
              state,
              committed,
              "open-notice",
              next.commands["open-notice"],
            ) &&
            matchesCommand(state, committed, "logout", next.commands.logout)
          ) {
            return next;
          }
        } catch {
          return undefined;
        }
      },
      discard() {
        tab = undefined;
      },
    });
  }

  const notice = createNoticeProofs({
    readLiveSession,
    authenticateRequest,
    matchesOpenNotice({ state, durable }, proof) {
      return matchesCommand(state, durable, "open-notice", proof);
    },
    scopeMac({ state, durable }, ...fields) {
      return mac(
        "command",
        state.slot.anchor,
        "gc1",
        "notice-v1",
        sessionFields(state),
        state.issuedAt,
        state.authorityExpiresAt,
        durable.tabVerifier,
        durable["open-notice"],
        ...fields,
      );
    },
    matches,
  });

  return {
    /** Requires the caller's exact under-lock T110 comparison and T88 authority. */
    prepare(input: unknown, credential: unknown, now: number) {
      try {
        pendingProofs.time.parse(now);
        const { binding, current, request, locked, session } =
          verified.pending.parse(input);
        const { slot, authorityExpiresAt } = locked;
        const { cookieVerifier, tabVerifier, ...anchor } = binding;
        const identity = {
          slot,
          session,
          generation: pendingProofs.generation.parse(
            slot.source.generation + 1,
          ),
          verifiedAt: now,
        };
        if (
          JSON.stringify(slot.anchor) !== JSON.stringify(anchor) ||
          JSON.stringify(slot.source) !== JSON.stringify(current.context) ||
          !identityMatches(identity) ||
          session.expiresAt > authorityExpiresAt ||
          !verifyPending(
            { ...anchor, cookieVerifier, tabVerifier },
            current,
            request,
            "verify",
            {
              expiresAt: authorityExpiresAt,
              challenge: {
                id: slot.source.challenge.challengeId,
                state: "pending",
              },
            },
            now,
          ) ||
          !matchesSession(identity, credential, now)
        ) {
          return undefined;
        }

        const tabSecret = randomBytes(pendingProofs.secretBytes).toString(
          "base64url",
        );
        const noticeSecret = randomBytes(pendingProofs.secretBytes).toString(
          "base64url",
        );
        const logoutSecret = randomBytes(pendingProofs.secretBytes).toString(
          "base64url",
        );
        const freshTab = tabMac(identity, tabSecret).toString("base64url");
        const logout = commandMac(identity, freshTab, "logout", logoutSecret);
        const durable = Object.freeze({
          generation: identity.generation,
          verifiedAt: now,
          tabVerifier: freshTab,
          "open-notice": commandMac(
            identity,
            freshTab,
            "open-notice",
            noticeSecret,
          ).toString("base64url"),
          logout: logout.toString("base64url"),
        });
        const tab = Object.freeze({
          flowId: anchor.flowId,
          proof: "gt1." + tabSecret,
          commands: Object.freeze({
            "open-notice": "gc1." + noticeSecret,
            logout: "gc1." + logoutSecret,
          }),
        });
        return holdTab(tab, durable, verifyDeadline(slot));
      } catch {
        return undefined;
      }
    },

    /** Checks the proof set for a worker-selected command under trusted live state. */
    verify(
      stored: unknown,
      live: unknown,
      input: unknown,
      command: verified.Command,
      now: number,
    ) {
      try {
        const session = readLiveSession(stored, live, now);
        const operation = verified.command.parse(command);
        if (!session) return false;
        const request = authenticateRequest(session, input, now);
        return (
          request !== undefined &&
          matchesCommand(
            session.state,
            session.durable,
            operation,
            request.proof,
          )
        );
      } catch {
        return false;
      }
    },

    notice,
    draft: createDraftProofs({
      readLiveSession,
      authenticateRequest,
      scopeMac({ state, durable }, ...fields) {
        return mac(
          "command",
          state.slot.anchor,
          "gc1",
          "signer-draft-v1",
          sessionFields(state),
          state.issuedAt,
          state.authorityExpiresAt,
          durable.tabVerifier,
          ...fields,
        );
      },
      matches,
      notice,
    }),
  };
}
