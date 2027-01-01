// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { envelopePlanLimits } from "../envelope-plan.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import { readCheckedDraftDisplaySource } from "./preview-display.ts";

const maxProjectionBytes = 64 * 1024;
const maxJobMilliseconds = 165_000;
const id = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const digests = z.string().regex(/^[0-9a-f]{64}$/);
const remaining = z.int().positive().max(maxJobMilliseconds);
const release = z.strictObject({ id, remainingMs: remaining });
const page = z.strictObject({
  pixelDigest: digests,
  fieldIds: z.array(id).max(envelopePlanLimits.fields),
});
const slot = z.strictObject({
  documentSlot: z.int().positive().max(pdfProcessingLimits.documents),
  documentId: id,
  documentVersionId: id,
  resourceId: id,
  ciphertextVersionId: id,
  releases: z.tuple([release, release]),
  pages: z.array(page).min(1).max(pdfProcessingLimits.pagesPerDocument),
});
const projection = z.strictObject({
  v: z.literal(1),
  flowId: id,
  requestId: id,
  draftVersion: id,
  sessionId: id,
  assignmentId: id,
  reviewRevisionId: id,
  reviewCommitment: digests,
  valuesDigest: digests,
  sessionRemainingMs: remaining,
  reviewRemainingMs: remaining,
  previewRemainingMs: remaining,
  slots: z.array(slot).min(1).max(pdfProcessingLimits.documents),
});

export type DraftProjection = z.output<typeof projection>;
type Source = NonNullable<ReturnType<typeof readCheckedDraftDisplaySource>>;
type Exchange = Readonly<{
  flowId: string;
  requestId: string;
  draftVersion: string;
  sessionExpiresAt: number;
  reviewExpiresAt: number;
  previewExpiresAt: number;
}>;

const delivered = new WeakSet<object>();

export async function draftValuesDigest(values: Source["values"]) {
  if (values.length < 1 || values.length > envelopePlanLimits.fields) {
    throw new Error("Draft values unavailable.");
  }
  const bytes = new TextEncoder().encode(
    JSON.stringify(
      values.map(({ fieldId, kind, value }) => [fieldId, kind, value]),
    ),
  );
  try {
    // Allow the extra field identifiers and tags absent from the T248 body.
    if (bytes.length > 2 * maxProjectionBytes) {
      throw new Error("Draft values unavailable.");
    }
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  } finally {
    bytes.fill(0);
  }
}

export function readDraftProjection(body: unknown) {
  if (
    typeof body !== "string" ||
    body.length > maxProjectionBytes ||
    /[^ -~]/.test(body)
  ) {
    return;
  }
  try {
    const parsed = projection.safeParse(JSON.parse(body));
    if (!parsed.success || JSON.stringify(parsed.data) !== body) return;
    const value = parsed.data;
    const releaseIds = value.slots.flatMap(({ releases }) =>
      releases.map((entry) => entry.id),
    );
    const pages = value.slots.flatMap((entry) => entry.pages);
    const fields = pages.flatMap((entry) => entry.fieldIds);
    if (
      pages.length > pdfProcessingLimits.pagesPerSet ||
      fields.length < 1 ||
      fields.length > envelopePlanLimits.fields ||
      new Set(fields).size !== fields.length ||
      new Set(releaseIds).size !== releaseIds.length ||
      value.slots.some(
        (entry, index) =>
          index > 0 &&
          entry.documentSlot <= value.slots[index - 1].documentSlot,
      )
    ) {
      return;
    }
    return value;
  } catch {
    return undefined;
  }
}

/** Encode the checked metadata once inside the original T269 broker write. */
export async function projectBrokerDraft(
  handoff: object,
  exchange: Exchange,
  requireLive: () => number,
) {
  if (delivered.has(handoff)) return;
  delivered.add(handoff);
  try {
    const initial = requireLive();
    const source = readCheckedDraftDisplaySource(handoff);
    if (!source) return;
    const valuesDigest = await draftValuesDigest(source.values);
    // Sample steady time first to avoid extending a worker deadline while
    // the trusted epoch and lease observations are read.
    const tick = performance.now();
    const epoch = requireLive();
    if (epoch < initial || readCheckedDraftDisplaySource(handoff) !== source) {
      return;
    }
    const {
      flowId,
      requestId,
      draftVersion,
      sessionExpiresAt,
      reviewExpiresAt,
      previewExpiresAt,
    } = exchange;
    const { sessionId, assignmentId, reviewRevisionId, reviewCommitment } =
      source.binding;
    const milliseconds = (duration: number) =>
      Math.min(maxJobMilliseconds, Math.floor(duration));
    const wire = {
      v: 1,
      flowId,
      requestId,
      draftVersion,
      sessionId,
      assignmentId,
      reviewRevisionId,
      reviewCommitment,
      valuesDigest,
      sessionRemainingMs: milliseconds(sessionExpiresAt - epoch),
      reviewRemainingMs: milliseconds(reviewExpiresAt - epoch),
      previewRemainingMs: milliseconds(
        Math.min(previewExpiresAt - epoch, source.deadline - tick),
      ),
      slots: source.slots.map(({ releases, ...document }) => ({
        ...document,
        releases: releases.map(({ id, expiresAt }) => ({
          id,
          remainingMs: milliseconds(expiresAt - tick),
        })),
      })),
    };
    const body = JSON.stringify(projection.parse(wire));
    if (!readDraftProjection(body)) return;
    requireLive();
    return body;
  } catch {
    return undefined;
  }
}
