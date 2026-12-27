// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { freezePdfBlankCandidate } from "./blank-candidate.ts";
import { readPdfLayout } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { verifyCandidatePdfSealCoverage } from "./seal-coverage.ts";
import { createBlankSealReservation } from "./seal-reservation.ts";
import { PdfValueReader } from "./values.ts";

// Use the Node entry qualified by M4-T53.
const require = createRequire(import.meta.url);
const writer: typeof CantooPdfLib = require("@cantoo/pdf-lib");
const encoder = new TextEncoder();
const modes = ["standard", "sealed"] as const;

function budget(mode: (typeof modes)[number], reviewedPageCount: number) {
  return {
    mode,
    documentId: "00000000-0000-4000-8000-000000000001",
    documentVersionId: "00000000-0000-4000-8000-000000000002",
    reviewedPageCount,
    remainingSetBytes: pdfProcessingLimits.bytesPerSet,
    remainingSetPages: pdfProcessingLimits.pagesPerSet,
  };
}

async function authoredDocument(pageCount = 1) {
  const document = await writer.PDFDocument.create({ updateMetadata: false });
  for (let page = 0; page < pageCount; page += 1) {
    document.insertPage(0, [72, 96]);
  }
  return document;
}

function attachStream(
  document: CantooPdfLib.PDFDocument,
  contents: string | Uint8Array,
) {
  const stream = document.context.stream(contents);
  const ref = document.context.register(stream);
  document.getPage(0).node.addContentStream(ref);
  return { stream, ref };
}

function fixedError(code: string) {
  return { name: "PdfBlankCandidateError", code, message: code };
}

describe.each(modes)("freeze a %s PDF candidate", (mode) => {
  it.each([1, 3])("verifies the exact %i-page snapshot", async (pageCount) => {
    const document = await authoredDocument(pageCount);
    const blank = createBlankSealReservation();
    const decoy = [
      "% /ByteRange [ 0        0        0        0        ]",
      "% /Type /Sig /Contents " + Buffer.from(blank).toString("ascii"),
      "q Q",
    ].join("\n");
    const { ref } = attachStream(document, decoy);
    document.getPage(0).drawRectangle({ x: 5, y: 5, width: 10, height: 10 });

    const result = await freezePdfBlankCandidate(
      writer,
      document,
      budget(mode, pageCount),
    );
    const bytes = new Uint8Array(await result.pdf.arrayBuffer());
    const reader = new PdfValueReader(bytes);
    const layout = readPdfLayout(reader);
    const { coverage } = result;
    const { start, end } = coverage.reservation;
    const stream = layout.objects.get(ref.objectNumber)?.stream;
    assert(stream);
    const marker = encoder.encode(decoy);

    expect(result.pageCount).toBe(pageCount);
    expect(result.pdf.type).toBe("application/pdf");
    expect(result.pdf.size).toBe(bytes.length);
    expect(stream.end).toBeLessThan(start);
    const streamBytes = bytes.subarray(stream.start, stream.end);
    expect(Buffer.compare(streamBytes, marker)).toBe(0);
    expect(Buffer.compare(bytes.subarray(start, end), blank)).toBe(0);
    expect(coverage.byteRange).toEqual([0, start, end, bytes.length - end]);
    const coveredHash = createHash("sha256")
      .update(bytes.subarray(0, start))
      .update(bytes.subarray(end))
      .digest("hex");
    const fileHash = createHash("sha256").update(bytes).digest("hex");
    const tokenHash = createHash("sha256").update(blank).digest("hex");
    expect(coverage.coveredSha256 === coveredHash).toBe(true);
    expect(coverage.fileSha256 === fileHash).toBe(true);
    expect(coverage.tokenSha256 === tokenHash).toBe(true);

    // The caller receives copies of the Blob's bytes. Mutating a copy leaves
    // the candidate held for review unchanged.
    bytes.fill(0);
    const verified = await verifyCandidatePdfSealCoverage(
      new PdfValueReader(new Uint8Array(await result.pdf.arrayBuffer())),
    );
    expect(verified.fileSha256 === fileHash).toBe(true);
    expect(verified.coveredSha256 === coveredHash).toBe(true);
    expect(verified.tokenSha256 === tokenHash).toBe(true);
  });

  it("charges every byte to the remaining set budget", async () => {
    const makeDocument = async () => {
      const document = await authoredDocument();
      const { stream } = attachStream(document, "q Q");
      return { document, copy: vi.spyOn(stream, "copyBytesInto") };
    };
    const settings = budget(mode, 1);
    const first = await makeDocument();
    const { pdf } = await freezePdfBlankCandidate(
      writer,
      first.document,
      settings,
    );

    const exact = await makeDocument();
    await expect(
      freezePdfBlankCandidate(writer, exact.document, {
        ...settings,
        remainingSetBytes: pdf.size,
      }),
    ).resolves.toMatchObject({ pageCount: 1 });
    expect(exact.copy).toHaveBeenCalledTimes(1);

    const short = await makeDocument();
    await expect(
      freezePdfBlankCandidate(writer, short.document, {
        ...settings,
        remainingSetBytes: pdf.size - 1,
      }),
    ).rejects.toMatchObject(fixedError("processing_limit"));
    expect(short.copy).not.toHaveBeenCalled();
    await expect(
      freezePdfBlankCandidate(writer, short.document, settings),
    ).rejects.toMatchObject(fixedError("invalid_document"));
  });

  it("rejects page budget overflow and mismatches", async () => {
    const settings = budget(mode, 2);
    await expect(
      freezePdfBlankCandidate(writer, await authoredDocument(2), {
        ...settings,
        remainingSetPages: 1,
      }),
    ).rejects.toMatchObject(fixedError("processing_limit"));
    await expect(
      freezePdfBlankCandidate(writer, await authoredDocument(3), settings),
    ).rejects.toMatchObject(fixedError("invalid_document"));
    const tooMany = pdfProcessingLimits.pagesPerDocument + 1;
    await expect(
      freezePdfBlankCandidate(
        writer,
        await authoredDocument(tooMany),
        budget(mode, tooMany),
      ),
    ).rejects.toMatchObject(fixedError("processing_limit"));
  });
});

describe("candidate authoring admission and structure", () => {
  it("enforces distinct standard and sealed artifact caps", async () => {
    const sealedLimit = pdfProcessingLimits.sealedBytesPerArtifact;
    const standardLimit = pdfProcessingLimits.standardBytesPerArtifact;
    const sealedSized = new Uint8Array(sealedLimit);
    const standard = await authoredDocument();
    attachStream(standard, sealedSized);
    const result = await freezePdfBlankCandidate(
      writer,
      standard,
      budget("standard", 1),
    );
    expect(result.pdf.size).toBeGreaterThan(sealedLimit);

    for (const [mode, size] of [
      ["sealed", sealedLimit],
      ["standard", standardLimit],
    ] as const) {
      const document = await authoredDocument();
      const { stream } = attachStream(document, new Uint8Array(size));
      const copy = vi.spyOn(stream, "copyBytesInto");
      await expect(
        freezePdfBlankCandidate(writer, document, budget(mode, 1)),
      ).rejects.toMatchObject(fixedError("processing_limit"));
      expect(copy).not.toHaveBeenCalled();
    }
  });

  it("claims a writer before a different slot can use it", async () => {
    const document = await authoredDocument();
    const first = freezePdfBlankCandidate(
      writer,
      document,
      budget("standard", 1),
    );
    const other = {
      ...budget("sealed", 1),
      documentVersionId: "00000000-0000-4000-8000-000000000003",
    };
    await expect(
      freezePdfBlankCandidate(writer, document, other),
    ).rejects.toMatchObject(fixedError("invalid_document"));
    await expect(first).resolves.toMatchObject({ pageCount: 1 });
    await expect(
      freezePdfBlankCandidate(writer, document, other),
    ).rejects.toMatchObject(fixedError("invalid_document"));
  });

  it.each(["AcroForm", "null AcroForm", "loaded"])(
    "rejects a writer with %s before writing",
    async (kind) => {
      const document = await authoredDocument();
      if (kind === "loaded") {
        document.context.pdfFileDetails.originalBytes = Uint8Array.of(0);
      } else {
        document.catalog.set(
          writer.PDFName.of("AcroForm"),
          kind === "AcroForm"
            ? document.context.obj({ Fields: [] })
            : writer.PDFNull,
        );
      }
      const { stream } = attachStream(document, "q Q");
      const copy = vi.spyOn(stream, "copyBytesInto");
      await expect(
        freezePdfBlankCandidate(writer, document, budget("standard", 1)),
      ).rejects.toMatchObject(fixedError("invalid_document"));
      expect(copy).not.toHaveBeenCalled();
    },
  );

  const extraRoles = [
    "<< /Type /Sig >>",
    "<< /FT /Tx >>",
    "<< /FT /Tx /F#54 /Sig >>",
  ];
  it.each(extraRoles)("rejects extra or ambiguous roles", async (syntax) => {
    const document = await authoredDocument();
    const extra = writer.PDFInvalidObject.of(encoder.encode(syntax));
    document.context.register(extra);
    await expect(
      freezePdfBlankCandidate(writer, document, budget("standard", 1)),
    ).rejects.toMatchObject(fixedError("verification_failed"));
  });

  it("rejects a malformed page count in the serialized tree", async () => {
    const document = await authoredDocument();
    const tree = document.catalog.Pages();
    tree.set(writer.PDFName.of("Count"), writer.PDFNumber.of(2));
    await expect(
      freezePdfBlankCandidate(writer, document, budget("standard", 1)),
    ).rejects.toMatchObject(fixedError("verification_failed"));
  });

  it("rejects a serialized page tree root with itself as parent", async () => {
    const document = await authoredDocument();
    const rootRef = document.catalog.get(writer.PDFName.of("Pages"));
    assert(rootRef instanceof writer.PDFRef);
    document.catalog.Pages().set(writer.PDFName.of("Parent"), rootRef);
    await expect(
      freezePdfBlankCandidate(writer, document, budget("standard", 1)),
    ).rejects.toMatchObject(fixedError("verification_failed"));
  });

  it("rejects a reference that would alias the new signature", async () => {
    const document = await authoredDocument();
    const future = writer.PDFRef.of(document.context.largestObjectNumber + 2);
    document.context.register(document.context.obj({ Other: future }));
    await expect(
      freezePdfBlankCandidate(writer, document, budget("standard", 1)),
    ).rejects.toMatchObject(fixedError("verification_failed"));
  });

  it.each([-1, 1])("rejects length changes of %i", async (difference) => {
    class ChangedLengthWriter extends writer.PDFWriter {
      override async serializeToBuffer() {
        const bytes = await super.serializeToBuffer();
        const changed = new Uint8Array(bytes.length + difference);
        changed.set(bytes.subarray(0, changed.length));
        return changed;
      }
    }

    const document = await authoredDocument();
    await expect(
      freezePdfBlankCandidate(
        { ...writer, PDFWriter: ChangedLengthWriter },
        document,
        budget("sealed", 1),
      ),
    ).rejects.toMatchObject(fixedError("verification_failed"));
  });

  it("uses a fixed failure for a writer exception", async () => {
    const document = await authoredDocument();
    vi.spyOn(document, "flush").mockRejectedValueOnce(
      new Error("synthetic downstream details"),
    );
    await expect(
      freezePdfBlankCandidate(writer, document, budget("standard", 1)),
    ).rejects.toMatchObject(fixedError("processing_unavailable"));
  });
});
