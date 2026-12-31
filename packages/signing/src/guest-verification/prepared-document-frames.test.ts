// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import { standardSigningProcessLimitBytes } from "../pdf/standard-signing-process.ts";
import { id } from "../review-commitment.fixture.ts";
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
afterEach(() => vi.unstubAllEnvs());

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
  | "interrupted frame";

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
  const calls: string[] = [];
  const transferred: Uint8Array[] = [];
  let finishRead: () => void = () => {};
  let reachingRead: () => void = () => {};
  const blocked = new Promise<void>((resolve) => {
    reachingRead = resolve;
  });
  const resumeRead = new Promise<void>((resolve) => {
    finishRead = resolve;
  });

  const worker = documentWorkerFixture({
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
            stillCurrent: () => current,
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
                return { pdfSha256: sha256(pdf), frame };
              },
            },
            dispose() {
              calls.push("dispose");
              current = false;
            },
          };
        },
      });
      if (fault !== "replay") return adapter;
      return async (scope, guard) => {
        const original = await adapter(scope, guard);
        try {
          await expect(adapter(scope, guard)).rejects.toThrow(
            "Guest document unavailable.",
          );
          return original;
        } catch (error) {
          original.dispose();
          throw error;
        }
      };
    },
  });
  return {
    ...worker,
    calls,
    transferred,
    binding: () => binding,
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
  job.controller.abort();
  expect((await pending).status).toBe(400);
  expect(job.released()).toBeUndefined();
  expect(job.calls).toContain("dispose");
  job.finishRead();
  await vi.waitFor(() => {
    expect(job.transferred).toHaveLength(4);
    expect(
      job.transferred.every((bytes) => bytes.every((byte) => byte === 0)),
    ).toBe(true);
  });
});
