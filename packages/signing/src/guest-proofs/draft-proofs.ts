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
import { custodyWindow, transaction } from "../guest-redemption/contracts.ts";
import { reviewInstantSchema } from "../review-commitment-projections.ts";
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
import type { createNoticeProofs } from "./notice-proofs.ts";
import type { Active, Durable, SessionRequest } from "./verified-contracts.ts";

const issuanceFields = {
  operationId: flowId,
  requestId: flowId,
  transaction,
  responseExpiresAt: time,
};
const issuance = closed(issuanceFields);
const token = closed({
  ...issuanceFields,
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
const committedToken = closed({ ...originalCommit, token });
const consentCommit = closed({
  ...originalCommit,
  transaction,
  operationId: flowId,
  receiptId: flowId,
  occurredAt: reviewInstantSchema,
});

type LiveSession = { state: Active; durable: Durable };
type Token = z.output<typeof token>;
type Issuance = z.output<typeof issuance>;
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
  notice: ReturnType<typeof createNoticeProofs>;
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
    rawIssuance: unknown,
    now: number,
    signal: AbortSignal,
    preview?: Preview,
    parentDeadline = live.context.deadline,
    releaseDeadline = parentDeadline,
  ) {
    const next: Issuance = issuance.parse(rawIssuance);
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
      discard,
    });
  }

  return Object.freeze({
    /** The original consent exchange is the only bootstrap for a plan proof. */
    preparePlan(
      rawRequest: unknown,
      originalConsentCommit: unknown,
      current: unknown,
      next: unknown,
      now: number,
      signal: AbortSignal,
    ) {
      try {
        if (signal.aborted) return undefined;
        const ack = consentCommit.parse(originalConsentCommit);
        const live = read(current, now);
        if (!live) return undefined;
        const { consent, disclosure, noticeCurrent } = live.context;
        if (
          ack.operationId !== consent.operationId ||
          ack.receiptId !== consent.receiptId ||
          ack.occurredAt !== consent.occurredAt ||
          !same(ack.transaction, consent.transaction) ||
          now >= consent.deadline ||
          !verified.notice.verify(
            {
              operationId: disclosure.operationId,
              verifiers: disclosure.verifiers,
            },
            noticeCurrent,
            rawRequest,
            { command: "consent" },
            now,
            signal,
          )
        ) {
          return undefined;
        }
        return issue(
          live,
          "field-plan",
          next,
          now,
          signal,
          undefined,
          live.context.deadline,
          consent.deadline,
        );
      } catch {
        return undefined;
      }
    },

    /** Consume one admitted command. The adapter still owns locks and effects. */
    authorize(
      rawHandoff: unknown,
      current: unknown,
      rawToken: unknown,
      now: number,
      signal: AbortSignal,
    ) {
      const handoff = takeAdmittedDraft(rawHandoff);
      if (!handoff || signal.aborted) return undefined;
      try {
        const live = read(current, now);
        const stored = token.parse(rawToken);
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
          !verified.matches(bindingMac(live, stored, preview), stored.binding) ||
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
            deadline: Math.min(live.context.deadline, stored.expiresAt),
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
        let advanced = false;
        function prepareNext(
          current: unknown,
          rawIssuance: unknown,
          at: number,
        ) {
          if (advanced) return undefined;
          advanced = true;
          try {
            const refreshed = read(current, at);
            if (
              signal.aborted ||
              !refreshed ||
              at < now ||
              at >= deadline ||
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

            const next = issuance.parse(rawIssuance);
            if (next.operationId === stored.operationId) return undefined;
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
              prepareNext,
            })
          : Object.freeze({
              command,
              draft,
              draftVersion: version,
              prepareNext,
            });
      } catch {
        return undefined;
      }
    },
  });
}
