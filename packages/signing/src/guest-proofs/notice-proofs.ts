// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { readGuestNotice } from "../guest-notice.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import { snapshot } from "../review-commitment-projections.ts";
import {
  closed,
  digest,
  flowId,
  readProof,
  secretBytes,
  time,
} from "./contracts.ts";
import type { Active, Durable, SessionRequest } from "./verified-contracts.ts";

const currentNotice = closed({
  locked: closed({
    checkedAt: time,
    state: z.unknown(),
    durable: z.unknown(),
  }),
  review: z.unknown(),
  storedReview: z.unknown(),
  history: z.unknown(),
  access: z.unknown(),
});

const ordinal = z.int().min(1).max(pdfProcessingLimits.documents);
const target = z.union([
  closed({ command: z.enum(["preview", "download"]), ordinal }),
  closed({ command: z.literal("consent") }),
]);
const verifierSet = z.strictObject({
  documents: z
    .array(z.strictObject({ preview: digest, download: digest.nullable() }))
    .min(1)
    .max(pdfProcessingLimits.documents),
  consent: digest.nullable(),
});
const receipt = z.strictObject({
  operationId: flowId,
  verifiers: verifierSet.extend({ binding: digest }),
});

type VerifierSet = Readonly<{
  documents: readonly Readonly<{ preview: string; download: string | null }>[];
  consent: string | null;
}>;
type NoticeVerifiers = VerifierSet & Readonly<{ binding: string }>;
type Notice = NonNullable<ReturnType<typeof readGuestNotice>>["notice"];
type Presentation = Readonly<{ notice: Notice; proofs: VerifierSet }>;

type LiveSession = { state: Active; durable: Durable };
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
  matchesOpenNotice: (session: LiveSession, proof: string) => boolean;
  scopeMac: (session: LiveSession, ...fields: unknown[]) => Buffer;
  matches: (expected: Buffer, verifier: string) => boolean;
};

export function createNoticeProofs(verified: VerifiedSession) {
  function readCurrent(raw: unknown, now: number) {
    const input = currentNotice.parse(raw);
    const { checkedAt, durable, state } = input.locked;
    const session = verified.readLiveSession(durable, state, now);
    if (session && checkedAt >= session.state.issuedAt && checkedAt <= now) {
      return { input, session };
    }
  }

  function readContext(
    { input, session }: NonNullable<ReturnType<typeof readCurrent>>,
    operationId: string,
    now: number,
  ) {
    const { locked, review, storedReview, history, access } = input;
    const { slot, authorityExpiresAt } = session.state;
    if (operationId === slot.operationId) return undefined;
    const checked = readGuestNotice(review, storedReview, history, access);
    if (!checked) return undefined;
    const noticeCheckedAt = Date.parse(checked.checkedAt);
    if (noticeCheckedAt < locked.checkedAt || noticeCheckedAt > now) {
      return undefined;
    }
    const approvedExpiry = Date.parse(checked.notice.expiresAt);
    if (now >= approvedExpiry || authorityExpiresAt > approvedExpiry) {
      return undefined;
    }
    const { scope } = slot.source.challenge;
    if (
      scope.companyId !== checked.scope.companyId ||
      scope.envelopeId !== checked.scope.envelopeId ||
      scope.reviewRevisionId !== checked.scope.reviewRevisionId ||
      scope.assignmentId !== checked.scope.assignmentId ||
      scope.purpose !== checked.scope.purpose ||
      scope.attemptId !== checked.scope.attemptId
    ) {
      return undefined;
    }

    const { notice, commitment, assignedDocuments } = checked;
    return {
      session,
      checked,
      fields: [
        operationId,
        commitment,
        notice.expiresAt,
        notice.purpose,
        notice.mode,
        notice.purpose === "signing" ? notice.consent.version : null,
        assignedDocuments.map(
          ({ documentId, documentVersionId, access }, index) => [
            index + 1,
            documentId,
            documentVersionId,
            access,
          ],
        ),
      ],
    };
  }

  type Context = NonNullable<ReturnType<typeof readContext>>;
  type Command = z.output<typeof target>["command"];

  function bindingMac(context: Context, verifiers: VerifierSet) {
    return verified.scopeMac(
      context.session,
      "receipt",
      context.fields,
      verifiers.documents.map(({ preview, download }) => [preview, download]),
      verifiers.consent,
    );
  }

  function commandMac(
    context: Context,
    command: Command,
    ordinal: number | null,
    version: string | null,
    secret: string,
  ) {
    return verified.scopeMac(
      context.session,
      "operation",
      context.fields,
      command,
      ordinal,
      version,
      secret,
    );
  }

  function issue(
    context: Context,
    command: Command,
    ordinal: number | null,
    version: string | null,
  ) {
    const secret = randomBytes(secretBytes).toString("base64url");
    const verifier = commandMac(context, command, ordinal, version, secret);
    return { proof: "gc1." + secret, verifier: verifier.toString("base64url") };
  }

  function hold(
    presentation: Presentation | undefined,
    verifiers: NoticeVerifiers,
    operationId: string,
    preparedAt: number,
    originalCheck: string,
    expiresAt: number,
    signal: AbortSignal,
  ) {
    function discard() {
      presentation = undefined;
      signal.removeEventListener("abort", discard);
    }
    signal.addEventListener("abort", discard, { once: true });

    return Object.freeze({
      verifiers,
      takeTransient(rawReceipt: unknown, current: unknown, now: number) {
        const next = presentation;
        discard();
        if (!next || signal.aborted) return undefined;
        try {
          time.parse(now);
          if (now < preparedAt || now >= expiresAt) return undefined;
          const stored = receipt.parse(snapshot(rawReceipt));
          if (stored.operationId !== operationId) return undefined;
          const live = readCurrent(current, now);
          const context = live && readContext(live, operationId, now);
          if (!context || context.checked.checkedAt < originalCheck) {
            return undefined;
          }
          const expected = bindingMac(context, stored.verifiers);
          if (
            verified.matches(expected, stored.verifiers.binding) &&
            verified.matches(expected, verifiers.binding) &&
            !signal.aborted
          ) {
            return next;
          }
        } catch {
          return undefined;
        }
      },
      discard,
    });
  }

  return Object.freeze({
    /** Prepare on the original admitted request under the independent notice locks. */
    prepare(
      rawRequest: unknown,
      current: unknown,
      noticeOperationId: string,
      now: number,
      responseExpiresAt: number,
      signal: AbortSignal,
    ) {
      try {
        const operationId = flowId.parse(noticeOperationId);
        time.parse(now);
        time.parse(responseExpiresAt);
        if (signal.aborted || now >= responseExpiresAt) return undefined;
        const live = readCurrent(current, now);
        if (!live) return undefined;
        const request = verified.authenticateRequest(
          live.session,
          rawRequest,
          now,
        );
        if (
          !request ||
          !verified.matchesOpenNotice(live.session, request.proof)
        ) {
          return undefined;
        }
        const context = readContext(live, operationId, now);
        if (!context) return undefined;
        const { checked } = context;
        const documents = checked.assignedDocuments.map(
          ({ access, documentVersionId }, index) => ({
            preview: issue(context, "preview", index + 1, documentVersionId),
            download:
              access === "preview-and-download"
                ? issue(context, "download", index + 1, documentVersionId)
                : null,
          }),
        );
        const consent =
          checked.notice.purpose === "signing"
            ? issue(context, "consent", null, null)
            : null;
        const verifiers = Object.freeze({
          documents: Object.freeze(
            documents.map(({ preview, download }) =>
              Object.freeze({
                preview: preview.verifier,
                download: download?.verifier ?? null,
              }),
            ),
          ),
          consent: consent?.verifier ?? null,
        });
        const proofs = Object.freeze({
          documents: Object.freeze(
            documents.map(({ preview, download }) =>
              Object.freeze({
                preview: preview.proof,
                download: download?.proof ?? null,
              }),
            ),
          ),
          consent: consent?.proof ?? null,
        });
        if (signal.aborted) return undefined;
        return hold(
          Object.freeze({ notice: checked.notice, proofs }),
          Object.freeze({
            ...verifiers,
            binding: bindingMac(context, verifiers).toString("base64url"),
          }),
          operationId,
          now,
          checked.checkedAt,
          responseExpiresAt,
          signal,
        );
      } catch {
        return undefined;
      }
    },

    /** Proof verdict only. The caller still needs current authority and a committed effect audit. */
    verify(
      rawReceipt: unknown,
      current: unknown,
      rawRequest: unknown,
      rawTarget: unknown,
      now: number,
      signal: AbortSignal,
    ) {
      try {
        time.parse(now);
        if (signal.aborted) return false;
        const selection = target.parse(rawTarget);
        const { operationId, verifiers } = receipt.parse(snapshot(rawReceipt));
        const live = readCurrent(current, now);
        if (!live) return false;
        const request = verified.authenticateRequest(
          live.session,
          rawRequest,
          now,
        );
        const secret = request && readProof(request.proof, "gc1");
        if (!secret) return false;
        const context = readContext(live, operationId, now);
        if (
          !context ||
          !verified.matches(bindingMac(context, verifiers), verifiers.binding)
        ) {
          return false;
        }
        const { checked } = context;
        if (selection.command === "consent") {
          return (
            checked.notice.purpose === "signing" &&
            verifiers.consent !== null &&
            verified.matches(
              commandMac(context, "consent", null, null, secret),
              verifiers.consent,
            ) &&
            !signal.aborted
          );
        }
        const { command, ordinal } = selection;
        const document = checked.assignedDocuments[ordinal - 1];
        const stored = verifiers.documents[ordinal - 1]?.[command];
        if (!document || typeof stored !== "string") return false;
        const { access, documentVersionId } = document;
        return (
          (command === "preview" || access === "preview-and-download") &&
          verified.matches(
            commandMac(context, command, ordinal, documentVersionId, secret),
            stored,
          ) &&
          !signal.aborted
        );
      } catch {
        return false;
      }
    },
  });
}
