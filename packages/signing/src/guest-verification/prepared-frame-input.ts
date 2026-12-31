// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as same, types } from "node:util";
import { fixedByteViewSchema } from "../byte-views.ts";
import { z } from "zod";
import { documentPreviewBytes } from "../guest-browser/document-preview-frame.ts";
import { checkPdfSetProjection, pdfProcessingLimits } from "../pdf/limits.ts";
import { standardSigningProcessLimitBytes } from "../pdf/standard-signing-process.ts";
import {
  frameOverhead,
  isRecord,
  readData,
  reviewProjectionSchema,
} from "../review-commitment-projections.ts";
import { requireDocument } from "./document-authorization.ts";
import type { DocumentArtifactScope } from "./document-contracts.ts";
import { hexDigest } from "./notice-contracts.ts";

const frameMetadata = reviewProjectionSchema.shape.artifacts.element
  .omit({ frame: true, frameSha256: true })
  .extend({
    pageCount: z.int().min(1).max(pdfProcessingLimits.pagesPerDocument),
    frameBytes: z
      .int()
      .min(frameOverhead + 1)
      .max(pdfProcessingLimits.standardBytesPerArtifact + frameOverhead),
    frameSha256: hexDigest,
  });
export type FrameMetadata = ReturnType<typeof frameMetadata.parse>;

export const metadataBytes = 64 * 1024;
export const independentMetadataBytes = 4 * 1024 * 1024;
const wireChunk = 64 * 1024;
const MiB = 1024 * 1024;

export function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Capture bounded plain data before verification or schema parsing. */
export function readMetadata(value: unknown, limit: number) {
  let remaining = limit;
  function visit(input: unknown, depth: number): unknown {
    remaining -= 16;
    requireDocument(remaining >= 0 && depth <= 16);
    if (
      input === null ||
      typeof input === "boolean" ||
      (typeof input === "number" && Number.isSafeInteger(input))
    ) {
      return input;
    }
    if (typeof input === "string") {
      remaining -= 2 * input.length;
      requireDocument(remaining >= 0);
      return input;
    }
    if (types.isUint8Array(input)) {
      const bytes = fixedByteViewSchema.parse(input);
      requireDocument(
        !types.isSharedArrayBuffer(bytes.buffer) && bytes.length <= 32,
      );
      remaining -= bytes.length;
      requireDocument(remaining >= 0);
      return Buffer.from(bytes);
    }
    if (Array.isArray(input) && !types.isProxy(input)) {
      requireDocument(
        input.length <= remaining / 16 &&
          Object.getPrototypeOf(input) === Array.prototype &&
          Reflect.ownKeys(input).length === input.length + 1,
      );
      return Array.from({ length: input.length }, (_, index) =>
        visit(readData(input, String(index)), depth + 1),
      );
    }
    requireDocument(isRecord(input));
    const keys = Reflect.ownKeys(input);
    requireDocument(keys.length <= remaining / 16);
    return Object.fromEntries(
      keys.map((key) => {
        requireDocument(typeof key === "string" && key !== "__proto__");
        remaining -= 2 * key.length;
        return [key, visit(readData(input, key), depth + 1)];
      }),
    );
  }
  return visit(value, 0);
}

/** Byte ownership spans one fixed backing allocation in the private lane. */
export function ownedBytes(input: unknown) {
  const bytes = fixedByteViewSchema.parse(input);
  const { buffer } = bytes;
  requireDocument(
    types.isArrayBuffer(buffer) &&
      !buffer.resizable &&
      bytes.byteOffset === 0 &&
      bytes.byteLength === buffer.byteLength,
  );
  return new Uint8Array(buffer);
}

export function clearOwned(input: unknown) {
  try {
    ownedBytes(input).fill(0);
  } catch {
    // Only an exclusively owned fixed allocation can be cleared here.
  }
}

export function checkFrameManifest(
  scope: DocumentArtifactScope,
  processBytes: number,
) {
  const original = scope.mode === "sealed" ? "document" : "input-pdf";
  type Measurement = {
    documentId: string;
    documentVersionId: string;
    pageCount: number;
    byteLength: number;
  };
  const stage: Record<"input" | "normalized", Measurement[]> = {
    input: [],
    normalized: [],
  };
  const resources = new Set<string>();
  const ciphertexts = new Set<string>();
  let size = 0;
  let largest = 0;
  for (const [index, row] of scope.artifacts.entries()) {
    const {
      documentSlot,
      documentId,
      documentVersionId,
      pageCount,
      frameBytes,
      artifactPurpose,
      resourceId,
      ciphertextVersionId,
      keyVersion,
      sealedUploadId,
    } = row;
    const input = index % 2 === 0;
    requireDocument(
      documentSlot === Math.floor(index / 2) + 1 &&
        artifactPurpose === (input ? original : "normalized-pdf") &&
        keyVersion === scope.artifacts[0].keyVersion &&
        (keyVersion === null) === (scope.mode === "sealed") &&
        (sealedUploadId !== null) === (original === "document" && input) &&
        !resources.has(resourceId) &&
        !ciphertexts.has(ciphertextVersionId),
    );
    resources.add(resourceId);
    ciphertexts.add(ciphertextVersionId);
    if (!input) {
      const counterpart = scope.artifacts[index - 1];
      requireDocument(
        documentId === counterpart.documentId &&
          documentVersionId === counterpart.documentVersionId &&
          pageCount === counterpart.pageCount,
      );
    }
    stage[input ? "input" : "normalized"].push({
      documentId,
      documentVersionId,
      pageCount,
      byteLength: frameBytes - frameOverhead,
    });
    size += frameBytes;
    largest = Math.max(largest, frameBytes);
  }
  const { command, document, rendition } = scope.selection;
  const selected = scope.artifacts[2 * document.slot - 1];
  requireDocument(
    scope.artifacts.length <= 2 * pdfProcessingLimits.documents &&
      stage.input.length === stage.normalized.length &&
      stage.input.length > 0 &&
      selected &&
      selected.documentId === document.documentId &&
      selected.documentVersionId === document.documentVersionId &&
      selected.resourceId === rendition.resourceId &&
      selected.ciphertextVersionId === rendition.ciphertextVersionId &&
      selected.frameSha256 === rendition.frameSha256 &&
      selected.keyVersion === rendition.keyVersion &&
      (command !== "download" || document.access === "preview-and-download") &&
      scope.kind ===
        (scope.mode === "sealed"
          ? "sealed-ciphertext"
          : command === "preview"
            ? "rendered-preview"
            : "normalized-pdf") &&
      checkPdfSetProjection({
        mode: scope.mode,
        stage: "input",
        documents: stage.input,
      }).success &&
      checkPdfSetProjection({
        mode: scope.mode,
        stage: "normalized",
        documents: stage.normalized,
      }).success,
  );

  // Account for the resident ordered set, one buffered driver reply and
  // conversion/open/parser copies, private output and T242's output copy.
  const workingBytes =
    size +
    8 * largest +
    pdfProcessingLimits.bytesPerSet +
    pdfProcessingLimits.standardBytesPerArtifact +
    2 * documentPreviewBytes +
    16 * MiB;
  requireDocument(
    Number.isSafeInteger(processBytes) &&
      processBytes <= standardSigningProcessLimitBytes &&
      workingBytes <= processBytes,
  );
  return selected;
}

export function encodedFrameLength(bytes: number) {
  return 4 * Math.ceil(bytes / 3);
}

export type FrameReply = Readonly<{
  metadata: unknown;
  base64: Uint8Array;
}>;

export function decodePreparedFrame(
  expected: FrameMetadata,
  reply: FrameReply,
  requireLive: () => void,
) {
  const encoded = ownedBytes(reply.base64);
  let frame: Buffer<ArrayBuffer> | undefined;
  let verified = false;
  try {
    requireLive();
    requireDocument(encoded.length === encodedFrameLength(expected.frameBytes));
    const metadata = frameMetadata.parse(
      readMetadata(reply.metadata, metadataBytes),
    );
    requireDocument(same(metadata, expected));
    const text = Buffer.from(encoded.buffer);
    frame = Buffer.alloc(expected.frameBytes);
    let offset = 0;
    for (let start = 0; start < text.length; start += wireChunk) {
      requireLive();
      const end = Math.min(start + wireChunk, text.length);
      const block = text.toString("latin1", start, end);
      const decoded = Buffer.from(block, "base64");
      try {
        requireDocument(
          decoded.toString("base64") === block &&
            offset + decoded.length === Math.min((end / 4) * 3, frame.length),
        );
        frame.set(decoded, offset);
        offset += decoded.length;
      } finally {
        decoded.fill(0);
      }
    }
    const marker = expected.mode === "sealed" ? "4f43534c02" : "4f43535001";
    requireDocument(
      offset === frame.length &&
        frame.subarray(0, 5).toString("hex") === marker &&
        sha256(frame) === expected.frameSha256,
    );
    verified = true;
    return { metadata, frame };
  } finally {
    encoded.fill(0);
    if (!verified) frame?.fill(0);
  }
}
