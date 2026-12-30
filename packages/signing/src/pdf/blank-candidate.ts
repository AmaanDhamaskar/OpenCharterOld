// SPDX-License-Identifier: AGPL-3.0-or-later

import type * as CantooPdfLib from "@cantoo/pdf-lib";
import {
  PDF_LAYOUT_MAX_XREF_ENTRIES,
  readPdfLayout,
  type PdfLayout,
} from "./layout.ts";
import { PdfLayoutError } from "./layout-syntax.ts";
import { checkPdfSetProjection, pdfProcessingLimits } from "./limits.ts";
import {
  PdfSealCoverageError,
  verifyCandidatePdfSealCoverage,
  type PdfSealCoverage,
} from "./seal-coverage.ts";
import { readPdfSealStructure } from "./seal-location.ts";
import {
  createBlankSealReservation,
  PDF_SEAL_TOKEN_LENGTH,
} from "./seal-reservation.ts";
import { PdfValueError, PdfValueReader, type PdfValue } from "./values.ts";

type WriterModule = Pick<
  typeof CantooPdfLib,
  | "PDFDocument"
  | "PDFInvalidObject"
  | "PDFName"
  | "PDFString"
  | "PDFWriter"
  | "defaultDocumentSnapshot"
>;

type CandidateCustody = Readonly<{
  exactBytes: number;
  objects: number;
  reserveObjects?: (objects: number) => boolean;
  signal: AbortSignal;
  requireCurrent: () => void;
}>;

type CandidateBudget = Readonly<{
  mode: "standard" | "sealed";
  documentId: string;
  documentVersionId: string;
  reviewedPageCount: number;
  remainingSetBytes: number;
  remainingSetPages: number;
}>;

type FrozenPdfBlankCandidate = Readonly<{
  pdf: Blob;
  pageCount: number;
  coverage: PdfSealCoverage;
}>;

export class PdfBlankCandidateError extends Error {
  readonly code:
    | "invalid_document"
    | "processing_limit"
    | "processing_unavailable"
    | "verification_failed";

  constructor(code: PdfBlankCandidateError["code"]) {
    super(code);
    this.name = "PdfBlankCandidateError";
    this.code = code;
  }
}

export const PDF_BLANK_SEAL_OBJECTS = 3;

const consumedContexts = new WeakSet<CantooPdfLib.PDFContext>();
const encoder = new TextEncoder();
const integerWidth = String(
  pdfProcessingLimits.standardBytesPerArtifact,
).length;

function encodeRange(values: readonly number[]): Uint8Array<ArrayBuffer> {
  const integers = values.map((value) => String(value).padEnd(integerWidth));
  return encoder.encode(`[ ${integers.join(" ")} ]`);
}

const placeholderRange = encodeRange([0, 0, 0, 0]);

function requireObjectBudget(context: CantooPdfLib.PDFContext): void {
  // The xref also includes object zero and the three seal objects.
  if (
    context.largestObjectNumber + PDF_BLANK_SEAL_OBJECTS >=
    PDF_LAYOUT_MAX_XREF_ENTRIES
  ) {
    throw new PdfBlankCandidateError("processing_limit");
  }
}

function entry(value: PdfValue | undefined, key: string): PdfValue | undefined {
  return value?.kind === "dictionary"
    ? value.entries.get(key)?.value
    : undefined;
}

function countRoleReferences(value: PdfValue, counts: Map<number, number>) {
  if (value.kind === "reference") {
    const count = counts.get(value.objectNumber);
    if (count !== undefined) {
      counts.set(value.objectNumber, count + 1);
    }
  } else if (value.kind === "array") {
    for (const item of value.items) {
      countRoleReferences(item, counts);
    }
  } else if (value.kind === "dictionary") {
    for (const { value: child } of value.entries.values()) {
      countRoleReferences(child, counts);
    }
  }
}

/** Check the flat page tree emitted for newly authored pages. */
function requireWrittenPages(layout: PdfLayout, expected: readonly number[]) {
  const catalog = layout.objects.get(layout.root.objectNumber)?.value;
  const pagesRef = entry(catalog, "Pages");
  if (pagesRef?.kind !== "reference") {
    throw new PdfBlankCandidateError("verification_failed");
  }

  const tree = layout.objects.get(pagesRef.objectNumber);
  const pages = tree?.value;
  const type = entry(pages, "Type");
  const count = entry(pages, "Count");
  const kids = entry(pages, "Kids");
  if (
    tree?.stream ||
    type?.kind !== "name" ||
    type.name !== "Pages" ||
    entry(pages, "Parent") !== undefined ||
    count?.kind !== "integer" ||
    count.value !== expected.length ||
    kids?.kind !== "array" ||
    kids.items.length !== expected.length
  ) {
    throw new PdfBlankCandidateError("verification_failed");
  }

  const pageNumbers = new Set<number>();
  for (const object of layout.objects.values()) {
    const type = entry(object.value, "Type");
    if (type?.kind === "name" && type.name === "Page") {
      const parent = entry(object.value, "Parent");
      if (
        object.stream ||
        parent?.kind !== "reference" ||
        parent.objectNumber !== pagesRef.objectNumber
      ) {
        throw new PdfBlankCandidateError("verification_failed");
      }
      pageNumbers.add(object.objectNumber);
    }
  }
  if (
    pageNumbers.size !== expected.length ||
    new Set(expected).size !== expected.length ||
    kids.items.some(
      (item, index) =>
        item.kind !== "reference" ||
        item.objectNumber !== expected[index] ||
        !pageNumbers.has(item.objectNumber),
    )
  ) {
    throw new PdfBlankCandidateError("verification_failed");
  }
}

function finalizeRange(
  bytes: Uint8Array<ArrayBuffer>,
  layout: PdfLayout,
  reader: PdfValueReader,
  formNumber: number,
  fieldNumber: number,
  signatureNumber: number,
): void {
  const structure = readPdfSealStructure(layout);
  const catalog = layout.objects.get(structure.catalogObjectNumber)?.value;
  const formRef = entry(catalog, "AcroForm");
  const { range, reservation } = structure;
  if (
    formRef?.kind !== "reference" ||
    formRef.objectNumber !== formNumber ||
    structure.fieldObjectNumber !== fieldNumber ||
    structure.signatureObjectNumber !== signatureNumber ||
    range.end - range.start !== placeholderRange.length ||
    !reader
      .copyBytes(range.start, range.end)
      .every((byte, index) => byte === placeholderRange[index])
  ) {
    throw new PdfBlankCandidateError("verification_failed");
  }

  const counts = new Map<number, number>([
    [formNumber, 0],
    [fieldNumber, 0],
    [signatureNumber, 0],
  ]);
  countRoleReferences(layout.trailer, counts);
  for (const { value } of layout.objects.values()) {
    countRoleReferences(value, counts);
  }
  if ([...counts.values()].some((count) => count !== 1)) {
    throw new PdfBlankCandidateError("verification_failed");
  }

  const { start, end } = reservation;
  const replacement = encodeRange([0, start, end, bytes.length - end]);
  if (replacement.length !== placeholderRange.length) {
    throw new PdfBlankCandidateError("verification_failed");
  }
  bytes.set(replacement, range.start);
}

/** Append the same three objects to the sizing model and actual writer. */
export function addPdfBlankSeal(
  writer: Pick<WriterModule, "PDFInvalidObject" | "PDFName" | "PDFString">,
  context: CantooPdfLib.PDFContext,
  catalog: CantooPdfLib.PDFDict,
  token: Uint8Array<ArrayBuffer>,
) {
  const signature = context.register(
    context.obj({
      Type: "Sig",
      Filter: "Adobe.PPKLite",
      SubFilter: "ETSI.CAdES.detached",
      ByteRange: writer.PDFInvalidObject.of(placeholderRange.slice()),
      Contents: writer.PDFInvalidObject.of(token),
    }),
  );
  const field = context.register(
    context.obj({
      FT: "Sig",
      T: writer.PDFString.of("OpenCharterSeal"),
      V: signature,
    }),
  );
  const form = context.register(context.obj({ Fields: [field], SigFlags: 3 }));
  catalog.set(writer.PDFName.of("AcroForm"), form);
  return { signature, field, form };
}

/** Consume an exclusively owned, newly created writer context in an isolated job. */
export async function freezePdfBlankCandidate(
  writer: WriterModule,
  document: CantooPdfLib.PDFDocument,
  budget: CandidateBudget,
  custody?: CandidateCustody,
): Promise<FrozenPdfBlankCandidate> {
  let bytes: Uint8Array<ArrayBuffer> | undefined;
  let token: Uint8Array<ArrayBuffer> | undefined;
  let reader: PdfValueReader | undefined;
  const clear = () => {
    bytes?.fill(0);
    token?.fill(0);
    reader?.clearPdfBytes();
  };
  try {
    custody?.requireCurrent();
    custody?.signal.addEventListener("abort", clear, { once: true });
    if (!(document instanceof writer.PDFDocument)) {
      throw new PdfBlankCandidateError("invalid_document");
    }
    const { catalog, context } = document;
    if (consumedContexts.has(context)) {
      throw new PdfBlankCandidateError("invalid_document");
    }
    // Claim before the first await, including for attempts that later fail.
    consumedContexts.add(context);
    const formKey = writer.PDFName.of("AcroForm");
    if (
      context.pdfFileDetails.originalBytes ||
      context.snapshot ||
      context.security ||
      context.trailerInfo.Encrypt ||
      document.isEncrypted ||
      catalog.get(formKey, true) !== undefined
    ) {
      throw new PdfBlankCandidateError("invalid_document");
    }

    requireObjectBudget(context);
    const {
      mode,
      documentId,
      documentVersionId,
      reviewedPageCount,
      remainingSetBytes,
      remainingSetPages,
    } = budget;
    const pages = document.getPages().map(({ ref }) => ref.objectNumber);
    if (
      !Number.isSafeInteger(remainingSetBytes) ||
      remainingSetBytes < 0 ||
      remainingSetBytes > pdfProcessingLimits.bytesPerSet ||
      !Number.isSafeInteger(remainingSetPages) ||
      remainingSetPages < 0 ||
      remainingSetPages > pdfProcessingLimits.pagesPerSet ||
      pages.length === 0 ||
      pages.length !== reviewedPageCount
    ) {
      throw new PdfBlankCandidateError("invalid_document");
    }
    if (
      pages.length > pdfProcessingLimits.pagesPerDocument ||
      pages.length > remainingSetPages
    ) {
      throw new PdfBlankCandidateError("processing_limit");
    }

    await document.flush();
    custody?.requireCurrent();
    requireObjectBudget(context);
    token = createBlankSealReservation();
    const { signature, field, form } = addPdfBlankSeal(
      writer,
      context,
      catalog,
      token,
    );
    if (custody && context.largestObjectNumber !== custody.objects) {
      throw new PdfBlankCandidateError("verification_failed");
    }

    let checkedLength = 0;
    class CandidateWriter extends writer.PDFWriter {
      constructor() {
        super(context, Number.MAX_SAFE_INTEGER, writer.defaultDocumentSnapshot);
      }

      protected override async computeBufferSize(incremental: boolean) {
        custody?.requireCurrent();
        const serialization = await super.computeBufferSize(incremental);
        custody?.requireCurrent();
        if (
          custody &&
          (incremental ||
            serialization.size !== custody.exactBytes ||
            serialization.indirectObjects.length !== custody.objects)
        ) {
          throw new PdfBlankCandidateError("verification_failed");
        }
        const projection = checkPdfSetProjection({
          mode,
          stage: "candidate",
          documents: [
            {
              documentId,
              documentVersionId,
              pageCount: pages.length,
              byteLength: serialization.size - PDF_SEAL_TOKEN_LENGTH,
            },
          ],
        });
        if (!projection.success) {
          throw new PdfBlankCandidateError(
            projection.code === "processing_limit"
              ? "processing_limit"
              : "invalid_document",
          );
        }
        if (projection.totalBytes > remainingSetBytes) {
          throw new PdfBlankCandidateError("processing_limit");
        }
        checkedLength = projection.totalBytes;
        return serialization;
      }
    }

    // PDFWriter's classic serializer allocates only after computeBufferSize.
    bytes = await new CandidateWriter().serializeToBuffer();
    custody?.requireCurrent();
    if (bytes.length !== checkedLength) {
      throw new PdfBlankCandidateError("verification_failed");
    }

    const objects = custody?.objects;
    if (custody?.reserveObjects && !custody.reserveObjects(custody.objects)) {
      throw new PdfBlankCandidateError("processing_limit");
    }
    reader = new PdfValueReader(bytes);
    const layout = readPdfLayout(
      reader,
      objects === undefined ? undefined : objects + 1,
    );
    if (layout.objects.size !== context.largestObjectNumber) {
      throw new PdfBlankCandidateError("verification_failed");
    }
    requireWrittenPages(layout, pages);
    finalizeRange(
      bytes,
      layout,
      reader,
      form.objectNumber,
      field.objectNumber,
      signature.objectNumber,
    );

    reader.clearPdfBytes();
    if (custody?.reserveObjects && !custody.reserveObjects(custody.objects)) {
      throw new PdfBlankCandidateError("processing_limit");
    }
    reader = new PdfValueReader(bytes);
    bytes.fill(0);
    const coverage = await verifyCandidatePdfSealCoverage(
      reader,
      custody?.signal,
      custody?.requireCurrent,
      objects,
    );
    custody?.requireCurrent();
    const pdf = reader.copyPdfBlob();
    Object.freeze(coverage.signature);
    Object.freeze(coverage.reservation);
    Object.freeze(coverage.byteRange);
    return Object.freeze({
      pdf,
      pageCount: pages.length,
      coverage: Object.freeze(coverage),
    });
  } catch (error) {
    if (error instanceof PdfBlankCandidateError) {
      throw error;
    }
    if (error instanceof PdfSealCoverageError) {
      throw new PdfBlankCandidateError(error.code);
    }
    if (error instanceof PdfLayoutError || error instanceof PdfValueError) {
      throw new PdfBlankCandidateError(
        error.code === "pdf_layout_limit" || error.code === "pdf_value_limit"
          ? "processing_limit"
          : "verification_failed",
      );
    }
    throw new PdfBlankCandidateError("processing_unavailable");
  } finally {
    custody?.signal.removeEventListener("abort", clear);
    clear();
  }
}
