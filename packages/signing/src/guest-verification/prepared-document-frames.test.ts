// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import * as envelopePayloads from "../envelope-payloads.ts";
import * as fieldCoordinates from "../pdf/field-coordinates.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import * as renditions from "../pdf/review-rendition-set.ts";
import * as signingProcess from "../pdf/standard-signing-process.ts";
import { id } from "../review-commitment.fixture.ts";
import * as standardFrame from "../standard-pdf-frame.ts";
import * as authorityChecks from "./document-authorization.ts";
import {
  documentAuthorization,
  type DocumentArtifactScope,
} from "./document-contracts.ts";
import { documentWorkerFixture } from "./document-worker.fixture.ts";
import {
  encryptedDocumentFixture,
  previewBytes,
} from "./prepared-document-frames.fixture.ts";
import { loadPreparedDocumentFrames } from "./prepared-document-frames.ts";
import { checkFrameManifest, sha256 } from "./prepared-frame-input.ts";

type EncryptedFixture = Awaited<ReturnType<typeof encryptedDocumentFixture>>;
type Review = EncryptedFixture["review"];
type WorkerFixture = ReturnType<typeof documentWorkerFixture>;
const { standardSigningProcessLimitBytes } = signingProcess;
let signer: EncryptedFixture;
let viewer: EncryptedFixture;
let sealed: EncryptedFixture;

beforeAll(async () => {
  [signer, viewer, sealed] = await Promise.all([
    encryptedDocumentFixture("standard", "signing"),
    encryptedDocumentFixture("standard", "secure-send"),
    encryptedDocumentFixture("sealed", "signing"),
  ]);
});

beforeEach(() => {
  vi.stubEnv(
    "APP_SIGNING_GUEST_LANDING_KEY",
    Buffer.alloc(32, 1).toString("base64"),
  );
  vi.stubEnv(
    "APP_SIGNING_GUEST_PROOF_KEY",
    Buffer.alloc(32, 2).toString("base64"),
  );
  vi.stubEnv("APP_SIGNING_GUEST_KEY", Buffer.alloc(32, 3).toString("base64"));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

type Fault =
  | "tenant"
  | "slot"
  | "frame digest"
  | "noncanonical"
  | "short"
  | "source version"
  | "source digest"
  | "review commitment"
  | "journal"
  | "renderer"
  | "replacement"
  | "replay"
  | "process budget"
  | "interrupted frame"
  | "preview handoff cancellation"
  | "pending retirement"
  | "failed retirement"
  | "vault expiry";

function setup(
  sample: EncryptedFixture,
  options: Parameters<typeof documentWorkerFixture>[0] = {},
  fault?: Fault,
) {
  const reviewInput = structuredClone(sample.review);
  for (const [index, row] of reviewInput.artifacts.entries()) {
    const { frame, frameSha256 } = sample.review.artifacts[index];
    row.frame = Buffer.from(frame);
    row.frameSha256 = Buffer.from(frameSha256);
  }
  let binding: DocumentArtifactScope | undefined;
  let current = true;
  let expireAfterVault = false;
  const calls: string[] = [];
  const transferred: Uint8Array[] = [];
  let adapterResult: Promise<unknown> | undefined;
  let finishRead: () => void = () => {};
  let reachingRead: () => void = () => {};
  const blocked = new Promise<void>((resolve) => {
    reachingRead = resolve;
  });
  const resumeRead = new Promise<void>((resolve) => {
    finishRead = resolve;
  });

  const worker: WorkerFixture = documentWorkerFixture({
    ...options,
    reviewInput,
    artifactAdapter: (database) => {
      const adapter = loadPreparedDocumentFrames({
        processBytes:
          fault === "process budget" ? 1024 : standardSigningProcessLimitBytes,
        open(scope, guard) {
          binding = scope;
          calls.push("open");
          return {
            stillCurrent() {
              if (expireAfterVault) {
                expireAfterVault = false;
                queueMicrotask(worker.expired);
              }
              return current;
            },
            async readAuthorization(selector) {
              const authority = documentAuthorization.parse(
                await database.readAuthorization(selector, guard),
              );
              assert(authority.review.review !== null);
              assert(typeof authority.review.review === "object");
              const projection = authority.review.review as Review;
              const { artifacts, ...metadata } = projection;
              assert.equal(artifacts.length, 4);
              if (fault === "review commitment") {
                authority.review.storedReview = {
                  ...(authority.review.storedReview as object),
                  reviewCommitment: Buffer.alloc(32),
                };
              }
              if (fault === "journal") authority.review.events = [];
              return {
                ...authority,
                review: { ...authority.review, review: metadata },
              };
            },
            async readFrame(selector, limit) {
              calls.push(
                `frame ${selector.documentSlot} ${selector.artifactPurpose}`,
              );
              const row = reviewInput.artifacts.find(
                ({ ciphertextVersionId }) =>
                  ciphertextVersionId === selector.ciphertextVersionId,
              );
              assert(row);
              const { frame, frameSha256, ...observed } = row;
              const metadata = {
                ...observed,
                pageCount:
                  reviewInput.assignment.documents[selector.documentSlot - 1]
                    .pageCount,
                frameBytes: frame.length,
                frameSha256: frameSha256.toString("hex"),
              };
              const bytes = Buffer.from(frame);
              const last =
                selector.documentSlot === 2 &&
                selector.artifactPurpose === "normalized-pdf";
              if (fault === "tenant") metadata.companyId = id(501);
              if (fault === "slot") metadata.documentSlot += 1;
              if (fault === "frame digest" && last) {
                bytes[bytes.length - 1] ^= 1;
              }
              const base64 = new Uint8Array(
                Buffer.from(bytes.toString("base64"), "ascii"),
              );
              expect(base64.length).toBe(limit.base64Bytes);
              if (fault === "noncanonical") base64[0] = 0x0a;
              if (fault === "interrupted frame" && last) {
                reachingRead();
                await resumeRead;
              }
              const result = fault === "short" ? base64.slice(0, -4) : base64;
              transferred.push(result);
              return { metadata, base64: result };
            },
            standard: {
              async readEnvelopeKey() {
                calls.push("key");
                const key = sample.key();
                transferred.push(key);
                return key;
              },
              async readVaultVersion(source) {
                const document = sample.sources[source.documentSlot - 1];
                expireAfterVault = fault === "vault expiry";
                return {
                  companyId: source.companyId,
                  documentId: document.documentId,
                  documentVersionId:
                    fault === "source version"
                      ? id(502)
                      : document.documentVersionId,
                  bytes: document.byteLength,
                  sha256:
                    fault === "source digest"
                      ? "a".repeat(64)
                      : sha256(document.bytes),
                };
              },
              async observeSource(pdf) {
                calls.push("source");
                const digest = sha256(pdf);
                const source = sample.sources.find(
                  ({ bytes }) => sha256(bytes) === digest,
                );
                assert(source);
                return {
                  bytes: pdf.length,
                  sha256: digest,
                  pages: source.pageCount,
                  pixels: source.pageCount * 96 * 96,
                };
              },
              async renderPreview(pdf, limits) {
                calls.push("preview");
                expect(limits.bytes).toBe(25 * 1024 * 1024);
                const frame = new Uint8Array(previewBytes(limits.pages));
                if (fault === "renderer") frame[0] = 0;
                if (fault === "replacement") current = false;
                transferred.push(frame);
                const digest = sha256(pdf);
                return {
                  get pdfSha256() {
                    if (fault === "preview handoff cancellation") {
                      worker.controller.abort();
                    }
                    return digest;
                  },
                  frame,
                };
              },
            },
            dispose() {
              calls.push("dispose");
              current = false;
              if (
                fault === "pending retirement" ||
                fault === "failed retirement"
              ) {
                reachingRead();
                return resumeRead.then(() => {
                  if (fault === "failed retirement") throw new Error();
                  return true as const;
                });
              }
              return true;
            },
          };
        },
      });
      if (fault !== "replay") {
        return (scope, guard) => {
          const pending = adapter(scope, guard);
          adapterResult = pending;
          return pending;
        };
      }
      return async (scope, guard) => {
        const original = await adapter(scope, guard);
        try {
          await expect(adapter(scope, guard)).rejects.toThrow(
            "Guest document unavailable.",
          );
          return original;
        } catch (error) {
          await original.dispose();
          throw error;
        }
      };
    },
  });
  return {
    ...worker,
    workerCalls: worker.calls,
    calls,
    transferred,
    binding: () => binding,
    adapterResult: () => adapterResult,
    blocked,
    finishRead,
    executeOriginal: () => worker.execute(worker.admit(), worker.args),
  };
}

it.each([
  {
    mode: "standard",
    purpose: "sign",
    command: "preview",
    narrow: true,
    ordinal: 1,
  },
  {
    mode: "standard",
    purpose: "view",
    command: "download",
    filtered: true,
    ordinal: 1,
  },
  { mode: "sealed", purpose: "sign", command: "preview", ordinal: 1 },
  { mode: "sealed", purpose: "sign", command: "download", ordinal: 2 },
] as const)(
  "transfers the selected $mode $command through T242",
  async (selection) => {
    const sample =
      selection.mode === "sealed"
        ? sealed
        : selection.purpose === "view"
          ? viewer
          : signer;
    const job = setup(sample, selection);
    const response = await job.executeOriginal();
    const scope = job.binding();
    assert(scope);
    const index = scope.selection.document.slot - 1;
    let expected: Uint8Array;
    if (selection.mode === "sealed") {
      expected = sample.review.artifacts[2 * index + 1].frame;
      expect(job.calls).not.toContain("key");
      expect(job.calls).not.toContain("source");
      expect(job.calls).not.toContain("preview");
    } else if (selection.command === "preview") {
      expected = previewBytes(sample.sources[index].pageCount);
      expect(job.calls).toContain("preview");
    } else {
      expected = sample.pdfs[index];
      expect(job.calls).not.toContain("preview");
    }
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array(expected),
    );
    expect(job.released()?.output).toEqual({
      kind: scope.kind,
      bytes: expected.length,
      sha256: sha256(expected),
    });
    expect(job.calls.filter((call) => call.startsWith("frame "))).toEqual([
      `frame 1 ${selection.mode === "sealed" ? "document" : "input-pdf"}`,
      "frame 1 normalized-pdf",
      `frame 2 ${selection.mode === "sealed" ? "document" : "input-pdf"}`,
      "frame 2 normalized-pdf",
    ]);
    expect(job.calls.filter((call) => call === "dispose")).toHaveLength(1);
    expect(
      job.transferred.every((bytes) => bytes.every((byte) => byte === 0)),
    ).toBe(true);
  },
);

it.each([
  "tenant",
  "slot",
  "frame digest",
  "noncanonical",
  "short",
  "source version",
  "source digest",
  "review commitment",
  "journal",
  "renderer",
  "replacement",
  "process budget",
] as const)("denies %s without T241 release", async (fault) => {
  const job = setup(signer, {}, fault);
  expect((await job.executeOriginal()).status).toBe(400);
  expect(job.released()).toBeUndefined();
  expect(
    job.transferred.every((bytes) => bytes.every((byte) => byte === 0)),
  ).toBe(true);
  expect(job.calls.filter((call) => call === "dispose")).toHaveLength(
    fault === "process budget" ? 0 : 1,
  );
});

it.each(["preparation commit", "preparation audit"] as const)(
  "denies an unconfirmed %s before opening the reader",
  async (fault) => {
    const job = setup(signer, { fault });
    expect((await job.executeOriginal()).status).toBe(400);
    expect(job.calls).toEqual([]);
    expect(job.released()).toBeUndefined();
  },
);

it("rejects a locator without original confirmed preparation", async () => {
  const job = setup(signer);
  const response = await job.executeOriginal();
  expect(response.status).toBe(200);
  await response.arrayBuffer();
  const scope = job.binding();
  assert(scope);
  const open = vi.fn();
  const adapter = loadPreparedDocumentFrames({
    processBytes: standardSigningProcessLimitBytes,
    open,
  });
  await expect(
    adapter(scope, {
      signal: new AbortController().signal,
      requireLive: () => job.args.trustedNow(),
    }),
  ).rejects.toThrow("Guest document unavailable.");
  expect(open).not.toHaveBeenCalled();
});

it("consumes original preparation custody at most once", async () => {
  const job = setup(signer, {}, "replay");
  const response = await job.executeOriginal();
  expect(response.status).toBe(200);
  await response.arrayBuffer();
  expect(job.calls.filter((call) => call === "open")).toHaveLength(1);
});

it("rejects oversized original and normalized stages before reads", async () => {
  const job = setup(signer);
  const response = await job.executeOriginal();
  expect(response.status).toBe(200);
  await response.arrayBuffer();
  const scope = job.binding();
  assert(scope);
  const oversized = structuredClone(scope);
  oversized.artifacts[0].frameBytes =
    pdfProcessingLimits.sourceBytesPerDocument + 34;
  expect(() =>
    checkFrameManifest(oversized, standardSigningProcessLimitBytes),
  ).toThrow();
  const aggregate = structuredClone(scope);
  for (const index of [1, 3]) {
    aggregate.artifacts[index].frameBytes =
      pdfProcessingLimits.standardBytesPerArtifact + 33;
  }
  expect(() =>
    checkFrameManifest(aggregate, standardSigningProcessLimitBytes),
  ).toThrow();
});

it("retires an interrupted read and clears a late owned reply", async () => {
  const job = setup(signer, {}, "interrupted frame");
  const pending = job.executeOriginal();
  await job.blocked;
  try {
    job.controller.abort();
    expect((await pending).status).toBe(400);
    await expect(job.adapterResult()).rejects.toThrow(
      "Guest document unavailable.",
    );
    expect(job.released()).toBeUndefined();
    expect(job.calls).toContain("dispose");
    expect(canReserveProcess()).toBe(false);
  } finally {
    job.finishRead();
  }
  await vi.waitFor(() => {
    expect(job.transferred).toHaveLength(4);
    expect(
      job.transferred.every((bytes) => bytes.every((byte) => byte === 0)),
    ).toBe(true);
    expect(canReserveProcess()).toBe(true);
  });
});

function canReserveProcess() {
  const release = signingProcess.reserveStandardSigningProcess();
  release?.();
  return release !== undefined;
}

it("clears a completed preview handed off during cancellation", async () => {
  const job = setup(signer, {}, "preview handoff cancellation");
  expect((await job.executeOriginal()).status).toBe(400);
  expect(job.workerCalls).not.toContain("release");
  expect(job.calls.filter((call) => call === "dispose")).toHaveLength(1);
  expect(job.transferred).toHaveLength(6);
  expect(
    job.transferred.every((bytes) => bytes.every((byte) => byte === 0)),
  ).toBe(true);
});

it("clears a completed PDF handed off during cancellation", async () => {
  const job = setup(viewer, { purpose: "view", command: "download" });
  const read = renditions.readReopenedPdfBackgroundsForReview;
  const release = renditions.releaseStandardReviewRenditionSet;
  const arrayBuffer = Blob.prototype.arrayBuffer;
  let selectedPdf: Blob | undefined;
  let selected: Uint8Array | undefined;
  const readSpy = vi.spyOn(renditions, "readReopenedPdfBackgroundsForReview");
  readSpy.mockImplementation((...args) => {
    const backgrounds = read(...args);
    selectedPdf = backgrounds?.[0].pdf;
    return backgrounds;
  });
  async function rememberSelected(this: Blob) {
    const buffer = await arrayBuffer.call(this);
    if (this === selectedPdf) selected = new Uint8Array(buffer);
    return buffer;
  }
  vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementation(rememberSelected);
  const releaseSpy = vi.spyOn(renditions, "releaseStandardReviewRenditionSet");
  releaseSpy.mockImplementation((...args) => {
    const released = release(...args);
    if (released) queueMicrotask(() => job.controller.abort());
    return released;
  });

  expect((await job.executeOriginal()).status).toBe(400);
  expect(job.workerCalls).not.toContain("release");
  assert(selected);
  expect(selected.length).toBeGreaterThan(0);
  expect(selected.every((byte) => byte === 0)).toBe(true);
});

it("holds the process until a cancelled PDF copy is cleared", async () => {
  const job = setup(viewer, { purpose: "view", command: "download" });
  const read = renditions.readReopenedPdfBackgroundsForReview;
  const arrayBuffer = Blob.prototype.arrayBuffer;
  const reserve = signingProcess.reserveStandardSigningProcess;
  let selectedPdf: Blob | undefined;
  let selected: Uint8Array | undefined;
  let clearedAtRelease: boolean | undefined;
  let startCopy: () => void = () => {};
  let finishCopy: () => void = () => {};
  const copying = new Promise<void>((resolve) => {
    startCopy = resolve;
  });
  const resumeCopy = new Promise<void>((resolve) => {
    finishCopy = resolve;
  });
  const readSpy = vi.spyOn(renditions, "readReopenedPdfBackgroundsForReview");
  readSpy.mockImplementation((...args) => {
    const backgrounds = read(...args);
    selectedPdf = backgrounds?.[0].pdf;
    return backgrounds;
  });
  async function delaySelected(this: Blob) {
    const buffer = await arrayBuffer.call(this);
    if (this === selectedPdf) {
      selected = new Uint8Array(buffer);
      startCopy();
      await resumeCopy;
    }
    return buffer;
  }
  vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementation(delaySelected);
  const reserveSpy = vi.spyOn(signingProcess, "reserveStandardSigningProcess");
  reserveSpy.mockImplementationOnce(() => {
    const release = reserve();
    assert(release);
    return () => {
      clearedAtRelease = selected?.every((byte) => byte === 0);
      release();
    };
  });

  const pending = job.executeOriginal();
  try {
    await copying;
    job.controller.abort();
    expect((await pending).status).toBe(400);
    await expect(job.adapterResult()).rejects.toThrow(
      "Guest document unavailable.",
    );
    expect(job.calls).toContain("dispose");
    expect(job.workerCalls).not.toContain("release");
    expect(canReserveProcess()).toBe(false);
    expect(selected?.some((byte) => byte !== 0)).toBe(true);
  } finally {
    finishCopy();
  }
  await vi.waitFor(() => {
    expect(clearedAtRelease).toBe(true);
    expect(canReserveProcess()).toBe(true);
  });
});

it("denies the plaintext copy when field mapping expires", async () => {
  const job = setup(viewer, { purpose: "view", command: "download" });
  const copy = vi.spyOn(Blob.prototype, "arrayBuffer");
  const map = fieldCoordinates.mapStandardReopenedPdfFields;
  let copiesAtExpiry = 0;
  const mapping = vi.spyOn(fieldCoordinates, "mapStandardReopenedPdfFields");
  mapping.mockImplementation((...args) => {
    const mapped = map(...args);
    copiesAtExpiry = copy.mock.calls.length;
    job.expired();
    return mapped;
  });

  expect((await job.executeOriginal()).status).toBe(400);
  expect(mapping).toHaveBeenCalledOnce();
  expect(copy).toHaveBeenCalledTimes(copiesAtExpiry);
  expect(job.workerCalls).not.toContain("release");
  await vi.waitFor(() => expect(canReserveProcess()).toBe(true));
});

it("gates T241 and process reuse on retirement", async () => {
  const job = setup(signer, {}, "pending retirement");
  const pending = job.executeOriginal();
  await job.blocked;
  expect(job.workerCalls).not.toContain("release");
  expect(canReserveProcess()).toBe(false);

  job.finishRead();
  const response = await pending;
  expect(response.status).toBe(200);
  await response.arrayBuffer();
  expect(job.workerCalls).toContain("release");
  expect(canReserveProcess()).toBe(true);
});

it("holds the process while cancelled retirement is pending", async () => {
  const job = setup(signer, {}, "pending retirement");
  const pending = job.executeOriginal();
  await job.blocked;
  job.controller.abort();
  expect((await pending).status).toBe(400);
  expect(job.workerCalls).not.toContain("release");
  expect(canReserveProcess()).toBe(false);

  job.finishRead();
  await vi.waitFor(() => expect(canReserveProcess()).toBe(true));
  expect(job.calls.filter((call) => call === "dispose")).toHaveLength(1);
});

it("denies release and process reuse after retirement fails", async () => {
  const releaseProcess = vi.fn();
  vi.spyOn(signingProcess, "reserveStandardSigningProcess").mockReturnValueOnce(
    releaseProcess,
  );
  const job = setup(signer, {}, "failed retirement");
  const pending = job.executeOriginal();
  await job.blocked;
  expect(releaseProcess).not.toHaveBeenCalled();
  job.finishRead();

  expect((await pending).status).toBe(400);
  expect(job.workerCalls).not.toContain("release");
  expect(releaseProcess).not.toHaveBeenCalled();
  expect(job.calls.filter((call) => call === "dispose")).toHaveLength(1);
});

it("denies key retrieval when verification expires", async () => {
  const job = setup(signer);
  const check = authorityChecks.checkDocumentAuthorization;
  vi.spyOn(authorityChecks, "checkDocumentAuthorization").mockImplementation(
    (...args) => {
      const result = check(...args);
      if (job.calls.includes("frame 2 normalized-pdf")) {
        job.expired();
      }
      return result;
    },
  );

  expect((await job.executeOriginal()).status).toBe(400);
  expect(job.calls).toContain("frame 2 normalized-pdf");
  expect(job.calls).not.toContain("key");
  expect(job.workerCalls).not.toContain("release");
});

it("denies source decryption when the Vault read expires", async () => {
  const open = vi.spyOn(envelopePayloads, "openEnvelopePayload");
  const job = setup(signer, {}, "vault expiry");
  expect((await job.executeOriginal()).status).toBe(400);
  expect(job.calls).toContain("key");
  expect(open).not.toHaveBeenCalled();
  expect(job.workerCalls).not.toContain("release");
});

it.each(["input-pdf", "normalized-pdf"] as const)(
  "denies %s decryption when frame verification expires",
  async (purpose) => {
    const job = setup(signer);
    const open = vi.spyOn(envelopePayloads, "openEnvelopePayload");
    const decode = standardFrame.decodeStandardPdfFrame;
    vi.spyOn(standardFrame, "decodeStandardPdfFrame").mockImplementation(
      (...args) => {
        const decoded = decode(...args);
        if (args[1] === purpose) job.expired();
        return decoded;
      },
    );

    expect((await job.executeOriginal()).status).toBe(400);
    expect(
      open.mock.calls.some(([, context]) => context.purpose === purpose),
    ).toBe(false);
    expect(job.workerCalls).not.toContain("release");
  },
);
