// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { isDeepStrictEqual as same } from "node:util";
import { z } from "zod";
import { companyKeyBytes } from "../byte-views.ts";
import { openEnvelopePayload } from "../envelope-payloads.ts";
import { closed } from "../guest-browser/contracts.ts";
import {
  checkDocumentPreviewFrame,
  documentPreviewBytes,
} from "../guest-browser/document-preview-frame.ts";
import { observeAbort } from "../guest-redemption/contracts.ts";
import { mapStandardReopenedPdfFields } from "../pdf/field-coordinates.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import {
  pdfGeometryPixelsPerDocument,
  pdfGeometryPixelsPerSet,
} from "../pdf/page-geometry.ts";
import {
  openStandardReviewRenditionSet,
  readReopenedPdfBackgroundsForReview,
  releaseStandardReviewRenditionSet,
} from "../pdf/review-rendition-set.ts";
import { reserveStandardSigningProcess } from "../pdf/standard-signing-process.ts";
import {
  frameOverhead,
  isRecord,
  readData,
  reviewProjectionSchema,
  reviewScopeSchema,
} from "../review-commitment-projections.ts";
import { decodeStandardPdfFrame } from "../standard-pdf-frame.ts";
import {
  checkDocumentAuthorization,
  checkDocumentClock,
  persistentDocumentAuthority,
  requireDocument,
} from "./document-authorization.ts";
import {
  documentArtifactScope,
  documentAuthorization,
  documentOutput,
  type DocumentArtifact,
  type DocumentArtifactAdapter,
  type DocumentArtifactScope,
  type DocumentGuard,
  type DocumentSelector,
} from "./document-contracts.ts";
import { takeOriginalPreparation } from "./document-worker.ts";
import { hexDigest } from "./notice-contracts.ts";
import {
  checkFrameManifest,
  clearOwned,
  decodePreparedFrame,
  encodedFrameLength,
  independentMetadataBytes,
  metadataBytes,
  ownedBytes,
  readMetadata,
  sha256,
  type FrameMetadata,
  type FrameReply,
} from "./prepared-frame-input.ts";

type Frame = { metadata: FrameMetadata; frame: Buffer<ArrayBuffer> };
type Assignment = ReturnType<typeof checkDocumentAuthorization>["assignment"];
type Envelope = ReturnType<typeof reviewProjectionSchema.shape.envelope.parse>;
type StandardLane = Readonly<{
  readEnvelopeKey: (envelope: Envelope) => Promise<Uint8Array>;
  readVaultVersion: (source: FrameMetadata) => Promise<unknown>;
  observeSource: (
    pdf: Uint8Array,
    limits: Readonly<{ pages: number; pixels: number }>,
  ) => Promise<unknown>;
  renderPreview: (
    pdf: Uint8Array,
    limits: Readonly<{ pages: number; bytes: number }>,
  ) => Promise<Readonly<{ pdfSha256: string; frame: Uint8Array }>>;
}>;
type PreparedReader = Readonly<{
  stillCurrent: () => boolean;
  // Fresh independently authenticated T233, T04, T79 metadata and T231.
  // Omit review.review.artifacts. Read the actual frames through readFrame.
  readAuthorization: (selector: DocumentSelector) => Promise<unknown>;
  readFrame: (
    selector: Readonly<FrameMetadata>,
    limits: Readonly<{ base64Bytes: number; metadataBytes: number }>,
  ) => Promise<FrameReply>;
  standard?: StandardLane;
  // Fence pending work immediately. Acknowledge only after private cleanup.
  dispose: () => true | Promise<true>;
}>;
type Options = Readonly<{
  processBytes: number;
  open: (scope: DocumentArtifactScope, guard: DocumentGuard) => PreparedReader;
}>;

const sourceLength = z
  .int()
  .positive()
  .max(pdfProcessingLimits.sourceBytesPerDocument);
const sourceVersion = closed({
  companyId: reviewScopeSchema.shape.companyId,
  documentId: reviewScopeSchema.shape.companyId,
  documentVersionId: reviewScopeSchema.shape.companyId,
  bytes: sourceLength,
  sha256: hexDigest,
});
const sourceObservation = closed({
  bytes: sourceLength,
  sha256: hexDigest,
  pages: z.int().positive().max(pdfProcessingLimits.pagesPerDocument),
  pixels: z.int().positive().max(pdfGeometryPixelsPerDocument),
});

function openStandardSource(
  key: Uint8Array,
  { metadata, frame }: Frame,
  requireLive: () => void,
) {
  const {
    artifactPurpose,
    companyId,
    envelopeId,
    reviewRevisionId,
    resourceId,
    keyVersion,
  } = metadata;
  requireDocument(keyVersion !== null && artifactPurpose === "input-pdf");
  const bytes = frame.length - frameOverhead;
  const { payload, frameSha256 } = decodeStandardPdfFrame(
    frame,
    artifactPurpose,
    bytes,
  );
  requireDocument(frameSha256 === metadata.frameSha256);
  requireLive();
  return openEnvelopePayload(
    key,
    {
      mode: "standard",
      companyId,
      envelopeId,
      reviewRevisionId,
      resourceId,
      purpose: artifactPurpose,
      keyVersion,
    },
    payload,
  );
}

type AwaitCurrent = <Value>(
  work: Promise<Value>,
  clearLate?: (value: Value) => void,
) => Promise<Value>;

async function observeStandardSources(
  lane: StandardLane,
  key: Uint8Array,
  frames: readonly Frame[],
  guard: DocumentGuard,
  wait: AwaitCurrent,
) {
  let sourcePixels = pdfGeometryPixelsPerSet;
  for (const frame of frames) {
    const { metadata } = frame;
    if (metadata.artifactPurpose !== "input-pdf") continue;
    guard.requireLive();
    const vault = sourceVersion.parse(
      readMetadata(
        await wait(lane.readVaultVersion(structuredClone(metadata))),
        metadataBytes,
      ),
    );
    requireDocument(
      vault.companyId === metadata.companyId &&
        vault.documentId === metadata.documentId &&
        vault.documentVersionId === metadata.documentVersionId &&
        vault.bytes === metadata.frameBytes - frameOverhead,
    );
    guard.requireLive();
    const pdf = openStandardSource(key, frame, guard.requireLive);
    try {
      const digest = sha256(pdf);
      requireDocument(pdf.length === vault.bytes && vault.sha256 === digest);
      const limits = Object.freeze({
        pages: metadata.pageCount,
        pixels: Math.min(sourcePixels, pdfGeometryPixelsPerDocument),
      });
      guard.requireLive();
      const observed = sourceObservation.parse(
        readMetadata(
          await wait(lane.observeSource(pdf, limits)),
          metadataBytes,
        ),
      );
      requireDocument(
        observed.bytes === vault.bytes &&
          observed.sha256 === vault.sha256 &&
          observed.pages === metadata.pageCount &&
          observed.pixels >= observed.pages &&
          observed.pixels <= limits.pixels &&
          sha256(pdf) === digest,
      );
      sourcePixels -= observed.pixels;
    } finally {
      pdf.fill(0);
    }
  }
}

function renditionSlot({ frameBytes, ...identity }: FrameMetadata) {
  return {
    ...identity,
    frameByteLength: frameBytes,
    sealedKeyParameters: null,
  };
}

async function prepareStandardOutput(
  lane: StandardLane,
  envelope: Envelope,
  scope: DocumentArtifactScope,
  frames: readonly Frame[],
  { context, grantReview }: Assignment,
  rendition: DocumentArtifact,
  guard: DocumentGuard,
  wait: AwaitCurrent,
) {
  guard.requireLive();
  const key = ownedBytes(
    await wait(lane.readEnvelopeKey(envelope), clearOwned),
  );
  let reopened: object | undefined;
  let selected: Uint8Array<ArrayBuffer> | undefined;
  let output: Uint8Array<ArrayBuffer> | undefined;
  try {
    requireDocument(key.length === companyKeyBytes);
    await observeStandardSources(lane, key, frames, guard, wait);
    const expectedSlots = scope.artifacts
      .filter(({ artifactPurpose }) => artifactPurpose === "normalized-pdf")
      .map((row) => renditionSlot({ ...context, ...row }));
    guard.requireLive();
    reopened = await openStandardReviewRenditionSet(
      {
        review: grantReview,
        verifiedAssignment: { context, grantReview },
        expectedSlots,
        signal: guard.signal,
      },
      async (expected, openSlot) => {
        guard.requireLive();
        const observed = frames[2 * expected.documentSlot - 1];
        requireDocument(observed);
        return openSlot(renditionSlot(observed.metadata), observed.frame, key);
      },
      {
        requireCurrent: guard.requireLive,
        // The frame manifest reserves process memory before any read.
        reserve: () => pdfGeometryPixelsPerSet,
        spendPixels: () => {},
      },
    );
    guard.requireLive();
    const mapping = mapStandardReopenedPdfFields(reopened, grantReview);
    requireDocument(mapping.success);
    {
      const backgrounds = readReopenedPdfBackgroundsForReview(
        reopened,
        grantReview,
        "standard",
        guard.signal,
      );
      const background = backgrounds?.[rendition.documentSlot - 1];
      requireDocument(background);
      guard.requireLive();
      selected = await wait(
        background.pdf.arrayBuffer().then((buffer) => new Uint8Array(buffer)),
        clearOwned,
      );
    }
    requireDocument(releaseStandardReviewRenditionSet(reopened, guard.signal));
    reopened = undefined;
    guard.requireLive();
    requireDocument(selected);

    if (scope.kind === "normalized-pdf") {
      output = selected;
    } else {
      const pdfSha256 = sha256(selected);
      const pages = rendition.pageCount;
      guard.requireLive();
      const rendered = await wait(
        lane.renderPreview(
          selected,
          Object.freeze({ pages, bytes: documentPreviewBytes }),
        ),
        (late) => clearOwned(late.frame),
      );
      const candidate = ownedBytes(rendered.frame);
      try {
        requireDocument(
          rendered.pdfSha256 === pdfSha256 &&
            sha256(selected) === pdfSha256 &&
            checkDocumentPreviewFrame(candidate, pages),
        );
        output = candidate;
      } finally {
        if (output !== candidate) candidate.fill(0);
      }
    }
    requireDocument(output);
    return output;
  } finally {
    if (reopened) releaseStandardReviewRenditionSet(reopened, guard.signal);
    key.fill(0);
    if (output !== selected) selected?.fill(0);
  }
}

/** Supply one checked T252 output to the original T242 preparation only. */
export function loadPreparedDocumentFrames(
  options: Options,
): DocumentArtifactAdapter {
  return async (input, custody) => {
    let reader: PreparedReader | undefined;
    let releaseProcess: (() => void) | undefined;
    let staged: Uint8Array<ArrayBuffer> | undefined;
    let disposed = false;
    let retirement: Promise<void> | undefined;
    let retired = false;
    let settled = false;
    let leased = false;
    let pendingWork = 0;
    let cleanupFailed = false;
    const frames: Frame[] = [];

    function releaseWhenSettled() {
      if (retired && settled && pendingWork === 0 && !cleanupFailed) {
        releaseProcess?.();
      }
    }

    async function retire() {
      disposed = true;
      custody.signal.removeEventListener("abort", abort);
      staged?.fill(0);
      if (reader) requireDocument((await reader.dispose()) === true);
      retired = true;
      releaseWhenSettled();
    }

    function dispose() {
      retirement ??= retire();
      return retirement;
    }

    function abort() {
      void dispose().catch(() => {
        // A failed retirement keeps the process reservation held.
      });
    }

    try {
      const scope = documentArtifactScope.parse(
        readMetadata(input, metadataBytes),
      );
      const original = takeOriginalPreparation(custody, scope);
      requireDocument(original);
      const selected = checkFrameManifest(scope, options.processBytes);
      const { audit } = original;
      const { selector } = audit;

      function live() {
        requireDocument(
          !disposed &&
            !custody.signal.aborted &&
            (reader === undefined || reader.stillCurrent() === true),
        );
        const now = custody.requireLive();
        requireDocument(now < scope.expiresAt);
        return now;
      }
      const guard = Object.freeze({
        signal: custody.signal,
        requireLive: live,
      });

      const wait: AwaitCurrent = async (work, clearLate) => {
        pendingWork += 1;
        let abandoned = false;
        let clear: (() => void) | undefined;
        const ready = work.then((value) => {
          if (clearLate) {
            clear = () => {
              try {
                clearLate(value);
              } catch {
                cleanupFailed = true;
              }
            };
            if (abandoned) clear();
          }
          return value;
        });
        function finishWork() {
          pendingWork -= 1;
          releaseWhenSettled();
        }
        // Abort can end the wait before the underlying work and cleanup finish.
        void ready.then(finishWork, finishWork);
        try {
          const value = await observeAbort(ready, guard.signal);
          live();
          return value;
        } catch (error) {
          abandoned = true;
          clear?.();
          throw error;
        }
      };

      live();
      releaseProcess = reserveStandardSigningProcess();
      requireDocument(releaseProcess);
      reader = options.open(structuredClone(scope), guard);
      custody.signal.addEventListener("abort", abort, { once: true });
      live();

      const current = documentAuthorization.parse(
        readMetadata(
          await wait(reader.readAuthorization(structuredClone(selector))),
          independentMetadataBytes,
        ),
      );
      const { authority, disclosure, scopeDigest, review } = current;
      const deadline = checkDocumentClock(
        authority,
        selector,
        Date.parse(audit.checkedAt),
        live(),
      );
      requireDocument(
        scopeDigest === audit.scopeDigest &&
          same(disclosure, original.disclosure) &&
          same(persistentDocumentAuthority(authority), original.authority) &&
          authority.access.checkedAt > audit.checkedAt &&
          deadline === audit.result.deadline &&
          isRecord(review.review) &&
          !Object.hasOwn(review.review, "artifacts"),
      );

      const identity = reviewScopeSchema.parse({
        companyId: scope.companyId,
        envelopeId: scope.envelopeId,
        reviewRevisionId: scope.reviewRevisionId,
        reviewRevisionNumber: audit.reviewRevisionNumber,
        purpose: selector.purpose === "sign" ? "signing" : "secure-send",
        mode: scope.mode,
      });
      for (const row of scope.artifacts) {
        live();
        const metadata = { ...identity, ...row };
        const reply = await wait(
          reader.readFrame(Object.freeze({ ...metadata }), {
            base64Bytes: encodedFrameLength(metadata.frameBytes),
            metadataBytes,
          }),
          (late) => clearOwned(late.base64),
        );
        frames.push(decodePreparedFrame(metadata, reply, live));
      }
      live();
      const projection = {
        ...review.review,
        artifacts: frames.map(({ metadata, frame }) => {
          const {
            documentId,
            documentVersionId,
            documentSlot,
            artifactPurpose,
            resourceId,
            ciphertextVersionId,
            keyVersion,
            sealedUploadId,
            frameSha256,
          } = metadata;
          return {
            ...identity,
            documentId,
            documentVersionId,
            documentSlot,
            artifactPurpose,
            resourceId,
            ciphertextVersionId,
            keyVersion,
            sealedUploadId,
            frame,
            frameSha256: Buffer.from(frameSha256, "hex"),
          };
        }),
      };
      const checked = checkDocumentAuthorization(
        { ...current, review: { ...review, review: projection } },
        selector,
        audit.transaction.loginRole,
      );
      requireDocument(
        same(checked.artifacts, scope.artifacts) &&
          same(checked.rendition, selected) &&
          same(checked.chain.checkpoint, scope.journal),
      );

      if (scope.mode === "sealed") {
        const rendition = frames.find(
          ({ metadata }) =>
            metadata.ciphertextVersionId === selected.ciphertextVersionId,
        );
        requireDocument(rendition);
        staged = rendition.frame;
      } else {
        requireDocument(reader.standard);
        const envelope = reviewProjectionSchema.shape.envelope.parse(
          readData(projection, "envelope"),
        );
        staged = await prepareStandardOutput(
          reader.standard,
          envelope,
          scope,
          frames,
          checked.assignment,
          selected,
          guard,
          wait,
        );
      }
      live();
      const output = documentOutput.parse({
        kind: scope.kind,
        bytes: staged.byteLength,
        sha256: sha256(staged),
      });
      requireDocument(
        (output.kind !== "normalized-pdf" ||
          output.bytes === selected.frameBytes - frameOverhead) &&
          (output.kind !== "sealed-ciphertext" ||
            (output.bytes === selected.frameBytes &&
              output.sha256 === selected.frameSha256)),
      );

      const body = staged;
      let offset = 0;
      live();
      leased = true;
      return Object.freeze({
        scope,
        output,
        async read(count: number) {
          try {
            live();
            const validCount = Number.isSafeInteger(count);
            requireDocument(validCount && count >= 1 && count <= metadataBytes);
            if (offset === body.length) return undefined;
            const end = offset + count;
            requireDocument(end <= body.length);
            const part = new Uint8Array(body.subarray(offset, end));
            body.fill(0, offset, end);
            offset = end;
            return part;
          } catch {
            abort();
            throw new Error("Guest document unavailable.");
          }
        },
        dispose,
      });
    } catch {
      abort();
      throw new Error("Guest document unavailable.");
    } finally {
      if (!leased) staged?.fill(0);
      for (const { frame } of frames) {
        if (!leased || frame !== staged) frame.fill(0);
      }
      settled = true;
      releaseWhenSettled();
    }
  };
}
