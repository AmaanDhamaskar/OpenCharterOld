// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Buffer } from "node:buffer";
import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { z } from "zod";
import {
  draftCommand,
  type DraftCommand,
} from "../guest-browser/draft-command.ts";
import { takeAdmittedDraft } from "../guest-browser/request-admission.ts";
import { readGuestSessionId } from "../guest-credentials.ts";
import { custodyWindow, transaction } from "../guest-redemption/contracts.ts";
import { takeStandardConsentHandoff } from "../guest-verification/consent-worker.ts";
import {
  closed,
  digest,
  flowId,
  readProof,
  secretBytes,
  time,
} from "./contracts.ts";
import { readDraftContext, sameDraftValues } from "./draft-context.ts";
import { readDraftPreview } from "./draft-preview-scope.ts";
import type { Active, Durable, SessionRequest } from "./verified-contracts.ts";

const issuanceFields = {
  operationId: flowId,
  requestId: flowId,
  transaction,
  responseExpiresAt: time,
};
const issuance = closed(issuanceFields);
const checkedDraftIdentity = closed({ version: flowId, expiresAt: time });
export const draftIssuanceToken = closed({
  ...issuanceFields,
  checkedDraft: checkedDraftIdentity.nullable(),
  command: draftCommand,
  issuedAt: time,
  expiresAt: time,
  verifier: digest,
  binding: digest,
});
const originalCommit = {
  source: z.literal("original"),
  commandTag: z.literal("COMMIT"),
  readyStatus: z.literal("I"),
};
const committedToken = closed({
  ...originalCommit,
  token: draftIssuanceToken,
});

type LiveSession = { state: Active; durable: Durable };
type Token = z.output<typeof draftIssuanceToken>;
type Issuance = z.output<typeof issuance>;
type Exchange = Readonly<{ responseExpiresAt: number; signal: AbortSignal }>;
type RetirementReason = "cancel" | "edit" | "replace" | "revoke";
type Retirement = Readonly<{
  predecessorOperationId: string;
  operationId: string;
  requestId: string;
  reason: RetirementReason;
  deadline: number;
}>;
type Preview = NonNullable<ReturnType<typeof readDraftPreview>>;
type VerifiedSession = {
  readLiveSession: (
    stored: unknown,
    live: unknown,
    now: number,
  ) => LiveSession | undefined;
  authenticateRequest: (
    session: LiveSession,
    request: unknown,
    now: number,
  ) => SessionRequest | undefined;
  scopeMac: (session: LiveSession, ...fields: unknown[]) => Buffer;
  matches: (expected: Buffer, verifier: string) => boolean;
};

export function createDraftProofs(verified: VerifiedSession) {
  function read(input: unknown, now: number) {
    time.parse(now);
    const context = readDraftContext(input, now);
    if (!context) return undefined;
    const { durable, state } = context.locked;
    const session = verified.readLiveSession(durable, state, now);
    if (session) return { context, session };
  }

  type Live = NonNullable<ReturnType<typeof read>>;
  type Descriptor = Omit<Token, "verifier" | "binding">;

  function previewIdentity(preview: Preview | undefined) {
    if (!preview) return null;
    return Object.freeze({
      version: preview.version,
      expiresAt: preview.expiresAt,
    });
  }

  function scope(
    { context }: Live,
    descriptor: Descriptor,
    preview: Preview | undefined,
  ) {
    const {
      operationId,
      requestId,
      transaction,
      responseExpiresAt,
      command,
      issuedAt,
      expiresAt,
      checkedDraft,
    } = descriptor;
    return [
      context.binding,
      operationId,
      requestId,
      transaction,
      responseExpiresAt,
      command,
      issuedAt,
      expiresAt,
      checkedDraft,
      preview?.binding ?? null,
    ];
  }

  function bindingMac(
    live: Live,
    stored: Omit<Token, "binding">,
    preview?: Preview,
  ) {
    return verified.scopeMac(
      live.session,
      "receipt",
      scope(live, stored, preview),
      stored.verifier,
    );
  }

  function issue(
    live: Live,
    command: DraftCommand,
    next: Issuance,
    now: number,
    signal: AbortSignal,
    preview?: Preview,
    parentDeadline = live.context.deadline,
    releaseDeadline = parentDeadline,
  ) {
    const { consent, disclosure, deadline, checkedAt } = live.context;
    const { operationId, transaction, responseExpiresAt } = next;
    const responseDeadline = Math.min(
      responseExpiresAt,
      deadline,
      now + custodyWindow,
      preview?.expiresAt ?? deadline,
      releaseDeadline,
    );
    if (
      signal.aborted ||
      now >= responseDeadline ||
      responseExpiresAt > now + custodyWindow ||
      operationId === consent.operationId ||
      operationId === disclosure.operationId ||
      operationId === consent.verificationOperationId ||
      transaction.xid === consent.transaction.xid ||
      transaction.xid === disclosure.transaction.xid
    ) {
      return undefined;
    }

    const descriptor = {
      ...next,
      command,
      checkedDraft: previewIdentity(preview),
      issuedAt: now,
      expiresAt: Math.min(
        deadline,
        preview?.expiresAt ?? deadline,
        parentDeadline,
      ),
    };
    const secret = randomBytes(secretBytes).toString("base64url");
    const verifier = verified
      .scopeMac(
        live.session,
        "operation",
        scope(live, descriptor, preview),
        secret,
      )
      .toString("base64url");
    const durable = Object.freeze({
      ...descriptor,
      transaction: Object.freeze(next.transaction),
      verifier,
      binding: bindingMac(live, { ...descriptor, verifier }, preview).toString(
        "base64url",
      ),
    });
    let held: Readonly<{ command: DraftCommand; proof: string }> | undefined =
      Object.freeze({ command, proof: "gc1." + secret });

    function discard() {
      held = undefined;
      signal.removeEventListener("abort", discard);
    }
    signal.addEventListener("abort", discard, { once: true });

    return Object.freeze({
      durable,
      releaseExpiresAt: responseDeadline,
      takeTransient(rawCommit: unknown, current: unknown, at: number) {
        const presentation = held;
        discard();
        if (!presentation || signal.aborted) return undefined;
        try {
          time.parse(at);
          if (at < now || at >= responseDeadline) return undefined;
          const { token: committed } = committedToken.parse(rawCommit);
          const refreshed = read(current, at);
          if (
            !refreshed ||
            refreshed.context.checkedAt < checkedAt ||
            !same(committed, durable)
          ) {
            return undefined;
          }
          const checked =
            command === "confirm-draft"
              ? readDraftPreview(refreshed.context, at)
              : undefined;
          if (
            (command !== "confirm-draft" || checked) &&
            same(committed.checkedDraft, previewIdentity(checked)) &&
            verified.matches(
              bindingMac(refreshed, committed, checked),
              durable.binding,
            ) &&
            !signal.aborted
          ) {
            return presentation;
          }
        } catch {
          return undefined;
        }
      },
      /** Terminal events can retire a committed issuance after its exchange closes. */
      retireCommitted<T>(
        rawCommit: unknown,
        reason: RetirementReason,
        at: number,
        retire: (request: Retirement) => Promise<T>,
      ) {
        const committed = committedToken.safeParse(rawCommit);
        if (
          !committed.success ||
          !same(committed.data.token, durable) ||
          !time.safeParse(at).success ||
          at < now
        ) {
          return undefined;
        }
        discard();
        return retire(
          Object.freeze({
            predecessorOperationId: durable.operationId,
            operationId: randomUUID(),
            requestId: randomUUID(),
            reason,
            deadline: at + custodyWindow,
          }),
        );
      },
      discard,
    });
  }

  const proofs = {
    /** The original consent exchange is the only bootstrap for a plan proof. */
    preparePlan(handoff: unknown, current: unknown, rawIssuance: unknown) {
      const original = takeStandardConsentHandoff(handoff);
      if (!original) return undefined;
      try {
        const now = original.requireLive();
        const live = read(current, now);
        const next = issuance.parse(rawIssuance);
        if (
          !live ||
          next.requestId !== original.requestId ||
          next.responseExpiresAt > original.responseExpiresAt ||
          live.context.checkedAt < original.committedAt ||
          live.context.locked.checkedAt < original.locked.checkedAt ||
          !same(live.session.state, original.locked.state) ||
          !same(live.session.durable, original.locked.durable) ||
          !same(live.context.consent, original.consent) ||
          !same(live.context.disclosure, original.disclosure)
        ) {
          return undefined;
        }
        original.requireLive();
        return issue(
          live,
          "field-plan",
          next,
          now,
          original.signal,
          undefined,
          live.context.deadline,
          original.responseExpiresAt,
        );
      } catch {
        return undefined;
      }
    },

    authorize(
      handoff: ReturnType<typeof takeAdmittedDraft>,
      current: unknown,
      rawToken: unknown,
      now: number,
      exchange: Exchange,
    ) {
      if (!handoff) return undefined;
      try {
        const { responseExpiresAt, signal } = exchange;
        time.parse(responseExpiresAt);
        if (signal.aborted || now >= responseExpiresAt) return undefined;
        const live = read(current, now);
        const stored = draftIssuanceToken.parse(rawToken);
        if (
          !live ||
          handoff.command !== stored.command ||
          now < stored.issuedAt ||
          now >= stored.expiresAt
        ) {
          return undefined;
        }
        const request = verified.authenticateRequest(
          live.session,
          handoff.request,
          now,
        );
        const secret = request && readProof(request.proof, "gc1");
        if (!secret) return undefined;
        const preview =
          handoff.command === "confirm-draft"
            ? readDraftPreview(live.context, now)
            : undefined;
        if (
          (handoff.command === "confirm-draft" && !preview) ||
          !same(stored.checkedDraft, previewIdentity(preview)) ||
          !verified.matches(
            bindingMac(live, stored, preview),
            stored.binding,
          ) ||
          !verified.matches(
            verified.scopeMac(
              live.session,
              "operation",
              scope(live, stored, preview),
              secret,
            ),
            stored.verifier,
          ) ||
          signal.aborted
        ) {
          return undefined;
        }

        if (handoff.command === "confirm-draft") {
          if (!preview || handoff.confirmed !== true) return undefined;
          return Object.freeze({
            command: handoff.command,
            draftVersion: preview.version,
            deadline: Math.min(
              live.context.deadline,
              stored.expiresAt,
              responseExpiresAt,
            ),
          });
        }

        const command = handoff.command;
        const draft =
          command === "submit-draft"
            ? live.context.readValues(handoff.values)
            : undefined;
        if (command === "submit-draft" && !draft) return undefined;
        const version = draft ? randomUUID() : undefined;
        const nextCommand =
          command === "submit-draft" ? "confirm-draft" : "submit-draft";
        const original = stored.binding;
        const deadline = Math.min(live.context.deadline, stored.expiresAt);
        const originalCheck = live.context.checkedAt;
        const reply = Object.freeze({
          requestId: randomUUID(),
          responseExpiresAt,
        });
        let advanced = false;
        function prepareNext(
          current: unknown,
          rawIssuance: unknown,
          at: number,
        ) {
          if (advanced) return undefined;
          advanced = true;
          try {
            if (
              signal.aborted ||
              at < now ||
              at >= deadline ||
              at >= responseExpiresAt
            ) {
              return undefined;
            }
            const next = issuance.parse(rawIssuance);
            if (
              next.operationId === stored.operationId ||
              next.requestId !== reply.requestId ||
              next.responseExpiresAt !== responseExpiresAt
            ) {
              return undefined;
            }
            const refreshed = read(current, at);
            if (
              !refreshed ||
              refreshed.context.checkedAt < originalCheck ||
              !verified.matches(bindingMac(refreshed, stored), original)
            ) {
              return undefined;
            }
            const checked = version
              ? readDraftPreview(refreshed.context, at)
              : undefined;
            if (
              version &&
              (!checked ||
                checked.version !== version ||
                !sameDraftValues(draft, checked.draft))
            ) {
              return undefined;
            }

            return issue(
              refreshed,
              nextCommand,
              next,
              at,
              signal,
              checked,
              deadline,
            );
          } catch {
            return undefined;
          }
        }

        return command === "field-plan"
          ? Object.freeze({
              command,
              fields: live.context.fieldPlan,
              reply,
              prepareNext,
            })
          : Object.freeze({
              command,
              draft,
              draftVersion: version,
              reply,
              prepareNext,
            });
      } catch {
        return undefined;
      }
    },
  };

  // Claim original ingress before a database read and keep credentials private.
  function claim(input: unknown, command: DraftCommand) {
    const admitted = takeAdmittedDraft(input);
    if (admitted?.command !== command) return undefined;
    const { origin, flowId, cookie } = admitted.request;
    const sessionId = readGuestSessionId(cookie);
    if (!sessionId) return undefined;
    let request: typeof admitted | undefined = admitted;
    return Object.freeze({
      origin,
      flowId,
      sessionId,
      authorize(
        current: unknown,
        token: unknown,
        now: number,
        exchange: Exchange,
      ) {
        const once = request;
        request = undefined;
        return proofs.authorize(once, current, token, now, exchange);
      },
      discard() {
        request = undefined;
      },
    });
  }

  return Object.freeze({
    preparePlan: proofs.preparePlan,
    /** Consume one admitted command. The adapter still owns locks and effects. */
    authorize(
      rawHandoff: unknown,
      current: unknown,
      rawToken: unknown,
      now: number,
      exchange: Exchange,
    ) {
      return proofs.authorize(
        takeAdmittedDraft(rawHandoff),
        current,
        rawToken,
        now,
        exchange,
      );
    },

    claim,

    claimFieldPlan(input: unknown) {
      const claimed = claim(input, "field-plan");
      if (!claimed) return undefined;
      return Object.freeze({
        ...claimed,
        authorize(...args: Parameters<typeof claimed.authorize>) {
          const result = claimed.authorize(...args);
          if (result?.command === "field-plan") return result;
        },
      });
    },
  });
}
