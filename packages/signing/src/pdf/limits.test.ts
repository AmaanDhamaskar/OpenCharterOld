// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";
import { checkDocumentGrants } from "../document-grants.ts";
import {
  checkPdfRenderDimensions,
  checkPdfSetProjection,
  matchReviewedPdfSet,
} from "./limits.ts";

const mib = 1024 * 1024;
const reservation = 65_538;
const invalid = { success: false, code: "invalid_shape" };
const overLimit = { success: false, code: "processing_limit" };
const duplicate = { success: false, code: "duplicate" };
const mismatch = { success: false, code: "review_mismatch" };

function id(index: number): string {
  return `ab290000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
}

function document(index: number, byteLength = mib, pageCount = 1) {
  return {
    documentId: id(index),
    documentVersionId: id(index + 100),
    byteLength,
    pageCount,
  };
}

const profiles = [
  ["standard", "input", 8 * mib, 0],
  ["sealed", "input", 8 * mib, 0],
  ["standard", "normalized", 24 * mib, 0],
  ["sealed", "normalized", 16 * mib, 0],
  ["standard", "candidate", 24 * mib, reservation],
  ["sealed", "candidate", 16 * mib, reservation],
  ["standard", "final", 24 * mib, reservation],
  ["sealed", "final", 16 * mib, reservation],
] as const;

type Mode = (typeof profiles)[number][0];

function reviewFor(mode: Mode, documents: ReturnType<typeof document>[]) {
  const recipientId = id(200);
  const references = documents.map(({ documentId, documentVersionId }) => ({
    documentId,
    documentVersionId,
  }));
  const result = checkDocumentGrants({
    mode,
    plan: {
      purpose: "signing",
      routing: { kind: "parallel" },
      documents: documents.map(({ documentId, pageCount }) => ({
        id: documentId,
        pageCount,
      })),
      recipients: [{ id: recipientId, role: "signer" }],
      fields: [
        {
          id: id(201),
          kind: "signature",
          recipientId,
          documentId: documents[0].documentId,
          page: 1,
          rect: { x: 0, y: 0, width: 100, height: 100 },
        },
      ],
    },
    reviewedDocuments: references
      .map((reference) => ({ ...reference, privileged: false }))
      .reverse(),
    grants: references.map((reference) => ({
      ...reference,
      recipientId,
      access: "preview-and-download",
    })),
  });
  if (!result.success) {
    throw new Error("Invalid synthetic review fixture.");
  }
  return result.review;
}

describe.each(profiles)("%s %s PDF sets", (mode, stage, cap, token) => {
  it("includes the full reservation in each projected file length", () => {
    const input = { mode, stage, documents: [document(1, cap - token, 128)] };
    const result = checkPdfSetProjection(input);
    expect(result).toEqual({
      success: true,
      set: { ...input, documents: [document(1, cap, 128)] },
      totalBytes: cap,
      totalPages: 128,
    });
    input.documents[0].byteLength += 1;
    expect(checkPdfSetProjection(input)).toEqual(overLimit);
    expect(result).toMatchObject({
      set: { documents: [document(1, cap, 128)] },
    });
  });

  it("enforces the 32 MiB limit across all projected documents", () => {
    const documents = Array.from({ length: 5 }, (_, index) =>
      document(index + 1, (index === 0 ? 8 : 6) * mib - token, 40),
    );
    const input = { mode, stage, documents };
    expect(checkPdfSetProjection(input)).toMatchObject({
      success: true,
      totalBytes: 32 * mib,
      totalPages: 200,
    });
    documents[1].byteLength += 1;
    expect(checkPdfSetProjection(input)).toEqual(overLimit);
  });

  it("checks measured lengths without adding the token again", () => {
    const documents = [document(1, cap, 128)];
    const review = reviewFor(mode, documents);
    const input = { mode, stage, documents };
    expect(matchReviewedPdfSet(input, review)).toMatchObject({
      success: true,
      totalBytes: cap,
    });
    documents[0].byteLength += 1;
    expect(matchReviewedPdfSet(input, review)).toEqual(overLimit);
  });

  it("checks measured totals with every document within its cap", () => {
    const documents = Array.from({ length: 5 }, (_, index) =>
      document(index + 1, 6 * mib + (index === 0 ? 2 * mib : 0), 40),
    );
    const review = reviewFor(mode, documents);
    const input = { mode, stage, documents };
    expect(matchReviewedPdfSet(input, review)).toMatchObject({
      success: true,
      totalBytes: 32 * mib,
      totalPages: 200,
    });
    documents[1].byteLength += 1;
    expect(matchReviewedPdfSet(input, review)).toEqual(overLimit);
  });
});

describe("PDF set validation", () => {
  const input = {
    mode: "standard",
    stage: "input",
    documents: [document(1, mib, 128), document(2, mib, 72)],
  };

  it("checks exact page and document counts before processing", () => {
    expect(checkPdfSetProjection(input)).toMatchObject({
      success: true,
      totalPages: 200,
    });
    expect(
      checkPdfSetProjection({ ...input, documents: [document(1, mib, 129)] }),
    ).toEqual(overLimit);
    const documents = [document(1, mib, 128), document(2, mib, 73)];
    expect(checkPdfSetProjection({ ...input, documents })).toEqual(overLimit);
    expect(
      matchReviewedPdfSet(
        { ...input, documents },
        reviewFor("standard", documents),
      ),
    ).toEqual(overLimit);

    const eight = Array.from({ length: 8 }, (_, index) => document(index + 1));
    expect(checkPdfSetProjection({ ...input, documents: eight }).success).toBe(
      true,
    );
    expect(
      checkPdfSetProjection({ ...input, documents: [...eight, document(9)] }),
    ).toEqual(overLimit);
    expect(checkPdfSetProjection({ ...input, documents: [] })).toEqual(invalid);
  });

  it.each(["candidate", "final"])(
    "requires a full measured %s length larger than the token",
    (stage) => {
      const documents = [document(1, reservation)];
      expect(
        matchReviewedPdfSet(
          { ...input, stage, documents },
          reviewFor("standard", documents),
        ),
      ).toEqual(invalid);
    },
  );

  it.each([0, -1, 0.5, NaN, Infinity, 2 ** 53, "1", 1n])(
    "rejects invalid numeric input %s",
    (value) => {
      for (const key of ["pageCount", "byteLength"]) {
        const documents = [{ ...document(1), [key]: value }];
        expect(checkPdfSetProjection({ ...input, documents })).toEqual(invalid);
      }
    },
  );

  it("rejects unknown keys, bad identities and sparse sets", () => {
    for (const malformed of [
      null,
      { ...input, mode: "other" },
      { ...input, stage: "other" },
      { ...input, extra: true },
      { ...input, documents: [null] },
      { ...input, documents: Array(2) },
      { ...input, documents: [{ ...document(1), extra: true }] },
      { ...input, documents: [{ ...document(1), documentId: "bad" }] },
      { ...input, documents: [{ ...document(1), documentVersionId: "bad" }] },
      { ...input, documents: Object.assign([document(1)], { extra: true }) },
      { ...input, documents: [Object.create(document(1))] },
    ]) {
      expect(checkPdfSetProjection(malformed)).toEqual(invalid);
    }
  });

  it("rejects accessors and skips rows in oversized sets", () => {
    const getter = vi.fn(() => document(1));
    const documents = [document(1)];
    Object.defineProperty(documents, "0", { get: getter });
    expect(checkPdfSetProjection({ ...input, documents })).toEqual(invalid);
    documents.length = 9;
    expect(checkPdfSetProjection({ ...input, documents })).toEqual(overLimit);
    const row = Object.defineProperty(document(1), "byteLength", {
      get: getter,
    });
    expect(checkPdfSetProjection({ ...input, documents: [row] })).toEqual(
      invalid,
    );
    expect(getter).not.toHaveBeenCalled();
  });

  it("rejects repeated document IDs and reused version identities", () => {
    const first = document(1);
    const second = document(2);
    for (const repeated of [
      { ...second, documentId: first.documentId.toUpperCase() },
      { ...second, documentVersionId: first.documentVersionId.toUpperCase() },
    ]) {
      const documents = [first, repeated];
      expect(checkPdfSetProjection({ ...input, documents })).toEqual(duplicate);
    }
  });
});

describe.each(["standard", "sealed"] as const)("matching %s review", (mode) => {
  const first = document(1, mib, 2);
  const second = document(2, mib, 3);
  const review = reviewFor(mode, [first, second]);

  it("preserves plan order and returns detached counts", () => {
    const measured = {
      mode,
      stage: "normalized",
      documents: [
        {
          ...first,
          documentId: first.documentId.toUpperCase(),
          documentVersionId: first.documentVersionId.toUpperCase(),
        },
        { ...second },
      ],
    };
    const result = matchReviewedPdfSet(measured, review);
    expect(result).toEqual({
      success: true,
      set: { ...measured, documents: [first, second] },
      totalBytes: 2 * mib,
      totalPages: 5,
    });
    measured.documents[0].pageCount = 128;
    expect(result).toMatchObject({ set: { documents: [first, second] } });
  });

  it("rejects missing, reordered, extra and altered slots", () => {
    for (const documents of [
      [first],
      [first, second, document(3)],
      [second, first],
      [first, { ...second, documentId: id(3) }],
      [first, { ...second, documentVersionId: id(4) }],
      [first, { ...second, pageCount: second.pageCount + 1 }],
    ]) {
      expect(
        matchReviewedPdfSet({ mode, stage: "final", documents }, review),
      ).toEqual(mismatch);
    }
    expect(
      matchReviewedPdfSet(
        {
          mode: mode === "sealed" ? "standard" : "sealed",
          stage: "final",
          documents: [first, second],
        },
        review,
      ),
    ).toEqual(mismatch);
  });
});

describe("PDF render limits", () => {
  it("accepts the render cutoffs and rejects overflow", () => {
    expect(checkPdfRenderDimensions({ width: 4_096, height: 1 })).toEqual({
      success: true,
      width: 4_096,
      height: 1,
      pixels: 4_096,
    });
    expect(checkPdfRenderDimensions({ width: 4_000, height: 4_000 })).toEqual({
      success: true,
      width: 4_000,
      height: 4_000,
      pixels: 16_000_000,
    });
    expect(checkPdfRenderDimensions({ width: 4_097, height: 1 })).toEqual(
      overLimit,
    );
    expect(checkPdfRenderDimensions({ width: 1, height: 4_097 })).toEqual(
      overLimit,
    );
    expect(checkPdfRenderDimensions({ width: 4_000, height: 4_001 })).toEqual(
      overLimit,
    );
  });

  it.each([0, -1, 1.5, NaN, Infinity, 2 ** 53, "1", 1n])(
    "rejects invalid dimensions %s",
    (value) => {
      expect(checkPdfRenderDimensions({ width: value, height: 1 })).toEqual(
        invalid,
      );
      expect(checkPdfRenderDimensions({ width: 1, height: value })).toEqual(
        invalid,
      );
    },
  );

  it("rejects unknown and accessor properties", () => {
    const getter = vi.fn(() => 100);
    const dimensions = { width: 1, height: 1 };
    Object.defineProperty(dimensions, "height", { get: getter });
    expect(checkPdfRenderDimensions(dimensions)).toEqual(invalid);
    expect(getter).not.toHaveBeenCalled();
    expect(checkPdfRenderDimensions({ width: 1, height: 1, extra: 1 })).toEqual(
      invalid,
    );
  });
});
