// SPDX-License-Identifier: AGPL-3.0-or-later

import { draftValuesDigest } from "../../../packages/signing/src/draft/presentation-projection.ts";
import { createGuestDraftReview } from "../../../packages/signing/src/guest-shell/draft-review.ts";

const id = (number: number) =>
  "00000000-0000-4000-8000-" + String(number).padStart(12, "0");

export const rows = [
  [2, 2, "signature", 100, 100, 200, 100],
  [1, 1, "checkbox", 300, 100, 200, 100],
] as const;

export const values = [" Synthetic Signer ", false] as const;
const fields = rows.map((position, index) => ({
  position,
  fieldId: id(30 + index),
}));
const entries = [
  { fieldId: fields[0].fieldId, kind: "signature", value: values[0] },
  { fieldId: fields[1].fieldId, kind: "checkbox", value: values[1] },
] as const;
const identity = {
  sessionId: id(1),
  assignmentId: id(2),
  reviewRevisionId: id(3),
  reviewCommitment: "a".repeat(64),
};
const requestId = id(4);
const version = id(5);
const pageFields = [1, 2].map((ordinal) =>
  [1, 2].map((page) =>
    fields
      .filter(({ position }) => position[0] === ordinal && position[1] === page)
      .map(({ fieldId }) => fieldId),
  ),
);

function pixels(slot: number, page: number) {
  const shade = pageFields[slot][page].length ? 45 : 245;
  return Uint8Array.from({ length: 24 * 16 * 4 }, (_, index) =>
    index % 4 === 3 ? 255 : shade,
  );
}

async function pixelsDigest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  bytes.fill(0);
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function checkedSlots() {
  return Promise.all(
    pageFields.map(async (pages, slot) => ({
      documentSlot: slot + 1,
      documentId: id(10 + slot * 6),
      documentVersionId: id(11 + slot * 6),
      resourceId: id(12 + slot * 6),
      ciphertextVersionId: id(13 + slot * 6),
      releases: [
        { id: id(14 + slot * 6), remainingMs: 40_000 },
        { id: id(15 + slot * 6), remainingMs: 40_000 },
      ],
      pages: await Promise.all(
        pages.map(async (fieldIds, page) => ({
          pixelDigest: await pixelsDigest(pixels(slot, page)),
          fieldIds,
        })),
      ),
    })),
  );
}

export async function projection(flowId: string) {
  return JSON.stringify({
    v: 1,
    flowId,
    requestId,
    draftVersion: version,
    ...identity,
    valuesDigest: await draftValuesDigest(entries),
    sessionRemainingMs: 40_000,
    reviewRemainingMs: 40_000,
    previewRemainingMs: 40_000,
    slots: await checkedSlots(),
  });
}

/** Synthetic trusted parent adapter. The renderer peer receives only T239 messages. */
export default function create(mode: "normal" | "crossed" | "incomplete") {
  if (window.location.hash || window.history.state !== null) {
    throw new Error("Guest history was not cleared before draft initialization.");
  }
  return createGuestDraftReview(({ exchange, pane, signal }) => {
    const channel = new MessageChannel();
    const binding = Object.freeze({
      ...identity,
      draftVersion: Object.freeze({}),
    });
    const job = Object.freeze({
      operation: "preview-fields" as const,
      jobId: crypto.randomUUID().replaceAll("-", ""),
      challenge: "1".repeat(64),
      bindingDigest: "2".repeat(64),
      generation: Object.freeze({}),
      pane,
      signal,
      deadline: performance.now() + 40_000,
      port: channel.port1,
    });
    const accepted = checkedSlots().then((slots) =>
      Object.freeze({
        ...job,
        binding,
        resultSetDigest: "3".repeat(64),
        nextSendSeq: 1,
        nextReceiveSeq: 1,
        slots: slots.map(({ releases, pages, ...slot }) => ({
          ...slot,
          releaseIds: releases.map(({ id }) => id),
          pageDigests: pages.map(({ pixelDigest }) => pixelDigest),
        })),
      }),
    );
    let painted: string | undefined;
    let seq = 0;
    channel.port2.onmessage = async ({ data }) => {
      const { slot, page } = data;
      if (signal.aborted || (mode === "incomplete" && slot === 1)) return;
      const bytes = pixels(slot, page);
      pane.width = 24;
      pane.height = 16;
      const context = pane.getContext("2d");
      if (!context) return;
      const image = context.createImageData(pane.width, pane.height);
      image.data.set(bytes);
      bytes.fill(0);
      context.putImageData(image, 0, 0);
      image.data.fill(0);
      const measured = context.getImageData(0, 0, pane.width, pane.height);
      const pixelDigest = await pixelsDigest(new Uint8Array(measured.data));
      measured.data.fill(0);
      if (signal.aborted) return;
      painted = slot + ":" + page;
      channel.port2.postMessage({
        ...data,
        type: "presented",
        slot: mode === "crossed" && slot === 1 ? 0 : slot,
        seq: ++seq,
        pixelDigest,
      });
    };
    signal.addEventListener(
      "abort",
      () => {
        channel.port1.close();
        channel.port2.close();
        painted = undefined;
      },
      { once: true },
    );

    return {
      authority: Object.freeze({}),
      draftVersion: binding.draftVersion,
      job,
      fields,
      async deliver(_request, response) {
        return response.headers.get("x-synthetic-draft") ?? "";
      },
      async accepted() {
        return {
          job: await accepted,
          exchange,
          requestId,
          draftVersion: version,
          pageFields,
        };
      },
      current: () => !signal.aborted,
      painted: (slot, page) => painted === slot + ":" + page,
      confirm(action, dispatch) {
        if (action.pages.length === 4 && action.readCurrent()) dispatch();
      },
    };
  });
}
