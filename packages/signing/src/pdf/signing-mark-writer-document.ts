// SPDX-License-Identifier: AGPL-3.0-or-later

import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { z } from "zod";
import { recordData } from "../sealed/browser-data.ts";
import type { readPdfFieldSetForReview } from "./field-coordinates.ts";
import { PDF_LAYOUT_MAX_XREF_ENTRIES } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import type { readSigningFieldBackgrounds } from "./signing-field-clearance.ts";
import type { createSigningMarkDrawingJob } from "./signing-mark-drawing.ts";
import { pdfSourceOperatorLimits } from "./source-operators.ts";
import { pdfStreamLimits } from "./streams.ts";

export type SigningMarkWriter = Pick<
  typeof CantooPdfLib,
  "PDFDocument" | "PDFName" | "PDFWriter" | "defaultDocumentSnapshot"
>;

type DrawingJob = Extract<
  ReturnType<typeof createSigningMarkDrawingJob>,
  { success: true }
>;
type Handoff = Extract<
  Awaited<ReturnType<DrawingJob["build"]>>,
  { success: true }
>;
type Drawing = NonNullable<ReturnType<Handoff["read"]>>;
type DocumentDrawing = Drawing["documents"][number];
type DocumentPage = DocumentDrawing["pages"][number];
type Set = NonNullable<
  ReturnType<typeof readPdfFieldSetForReview>
>["normalized"];
type Document = Set["documents"][number];
type Background = NonNullable<
  ReturnType<typeof readSigningFieldBackgrounds>
>[number];

const { bytesPerSet, pagesPerSet, documents } = pdfProcessingLimits;
const maxSetObjects = documents * (PDF_LAYOUT_MAX_XREF_ENTRIES - 1);
const maxSetStreams = documents * pdfStreamLimits.streams;
const maxSetOperators = documents * pdfSourceOperatorLimits.operators;
const maxWorkingBytes = 5 * bytesPerSet;
const budgetSchema = z.strictObject({
  remainingSetBytes: z.int().min(0).max(bytesPerSet),
  remainingSetPages: z.int().min(0).max(pagesPerSet),
  remainingSetObjects: z.int().min(0).max(maxSetObjects),
  remainingSetStreams: z.int().min(0).max(maxSetStreams),
  remainingSetStreamBytes: z.int().min(0).max(bytesPerSet),
  remainingSetOperators: z.int().min(0).max(maxSetOperators),
  remainingWorkingBytes: z.int().min(0).max(maxWorkingBytes),
});

export function readMarkWriterBudget(input: unknown) {
  try {
    return budgetSchema.safeParse(recordData(input, 7));
  } catch {
    return undefined;
  }
}

type Budget = z.output<typeof budgetSchema>;

export class SigningMarkWriterError extends Error {
  readonly code:
    | "review_mismatch"
    | "processing_limit"
    | "processing_unavailable"
    | "verification_failed";

  constructor(code: SigningMarkWriterError["code"]) {
    super(code);
    this.code = code;
    this.name = "SigningMarkWriterError";
  }
}

function countMaskBytes(page: DocumentPage) {
  return page.masks.reduce((sum, { bytes }) => sum + bytes.byteLength, 0);
}

export function projectMarkWriter(
  set: Set,
  background: Background,
  drawing: Drawing,
  slot: DocumentDrawing,
  budget: Budget,
) {
  const measured = set.documents[slot.documentSlot - 1];
  if (
    !measured ||
    slot.documentId !== measured.documentId ||
    slot.documentVersionId !== measured.documentVersionId ||
    measured.byteLength !== background.pdf.size ||
    slot.pages.length !== measured.pageCount ||
    background.images.length !== measured.pageCount ||
    background.drawings.length !== measured.pageCount
  ) {
    throw new SigningMarkWriterError("review_mismatch");
  }

  let backgroundBytes = 0;
  let maskBytes = 0;
  let operationBytes = 0;
  let streams = 0;
  let operators = 0;
  for (const [index, page] of slot.pages.entries()) {
    if (
      page.pageNumber !== index + 1 ||
      page.pageObjectNumber !== measured.pages[index].objectNumber
    ) {
      throw new SigningMarkWriterError("review_mismatch");
    }
    const image = background.images[index];
    const commands = background.drawings[index];
    backgroundBytes += image.size + commands.size;
    maskBytes += countMaskBytes(page);
    operationBytes += page.operations.length;
    streams += 2 + page.masks.length + Number(page.masks.length > 0);
    operators += 7 + 8 * page.masks.length;
  }

  // Include the complete T188 projection held in custody while authoring
  // this slot. Charge two bytes per ASCII code unit for the staged strings.
  const stagedBytes = drawing.documents.reduce(
    (sum, document) =>
      sum +
      document.pages.reduce(
        (size, page) =>
          size + 2 * page.operations.length + countMaskBytes(page),
        0,
      ),
    0,
  );
  const objects = 2 + measured.pageCount + streams;
  const streamBytes = backgroundBytes + maskBytes + operationBytes;
  const workingBytes = stagedBytes + backgroundBytes + operationBytes;
  const artifactBytes =
    set.mode === "sealed"
      ? pdfProcessingLimits.sealedBytesPerArtifact
      : pdfProcessingLimits.standardBytesPerArtifact;
  const outputBytes = Math.min(
    artifactBytes,
    budget.remainingSetBytes,
    Math.floor((budget.remainingWorkingBytes - workingBytes) / 2),
  );

  if (
    measured.pageCount > budget.remainingSetPages ||
    objects > budget.remainingSetObjects ||
    objects + 1 > PDF_LAYOUT_MAX_XREF_ENTRIES ||
    streams > budget.remainingSetStreams ||
    streams > pdfStreamLimits.streams ||
    streamBytes > budget.remainingSetStreamBytes ||
    operators > budget.remainingSetOperators ||
    operators > pdfSourceOperatorLimits.operators ||
    // Even the unframed streams must fit before copying any background.
    streamBytes >= outputBytes
  ) {
    throw new SigningMarkWriterError("processing_limit");
  }

  return { measured, objects, streamBytes, outputBytes };
}

const encoder = new TextEncoder();

function appendPage(
  writer: SigningMarkWriter,
  document: CantooPdfLib.PDFDocument,
  page: Document["pages"][number],
  marks: DocumentPage,
  image: Uint8Array<ArrayBuffer>,
  background: Uint8Array<ArrayBuffer>,
  own: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>,
) {
  const { context } = document;
  const width = page.widthMillionths / 1_000_000;
  const height = page.heightMillionths / 1_000_000;
  const output = document.addPage([width, height]);
  output.setCropBox(0, 0, width, height);

  const imageRef = context.register(
    context.stream(image, {
      Type: "XObject",
      Subtype: "Image",
      Width: page.pixelWidth,
      Height: page.pixelHeight,
      ColorSpace: "DeviceRGB",
      BitsPerComponent: 8,
      Interpolate: false,
      Filter: "FlateDecode",
    }),
  );
  const xObjects = context.obj({ Bg: imageRef });
  const backgroundRef = context.register(context.stream(background));
  let contents: CantooPdfLib.PDFRef | CantooPdfLib.PDFArray = backgroundRef;
  for (const { name, dictionary, bytes } of marks.masks) {
    const { Type, Subtype, Decode, ...data } = dictionary;
    const mask = context.register(
      context.stream(bytes, {
        ...data,
        Type: Type.slice(1),
        Subtype: Subtype.slice(1),
        Decode: [...Decode],
      }),
    );
    xObjects.set(writer.PDFName.of(name.slice(1)), mask);
  }
  if (marks.masks.length !== 0) {
    const commands = own(encoder.encode(marks.operations));
    const markRef = context.register(context.stream(commands));
    contents = context.obj([backgroundRef, markRef]);
  }
  output.node.set(
    writer.PDFName.of("Resources"),
    context.obj({ XObject: xObjects }),
  );
  output.node.set(writer.PDFName.of("Contents"), contents);
}

export async function serializeMarkWriter(
  writer: SigningMarkWriter,
  {
    measured,
    objects,
    streamBytes,
    outputBytes,
  }: ReturnType<typeof projectMarkWriter>,
  slot: DocumentDrawing,
  background: Background,
  guard: () => void,
  own: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>,
) {
  const document = await writer.PDFDocument.create({ updateMetadata: false });
  guard();
  const { context } = document;
  if (
    context.largestObjectNumber !== 2 ||
    context.pdfFileDetails.originalBytes ||
    context.snapshot ||
    context.security ||
    context.trailerInfo.Encrypt ||
    document.isEncrypted
  ) {
    throw new SigningMarkWriterError("verification_failed");
  }

  for (const [index, page] of measured.pages.entries()) {
    const image = own(
      new Uint8Array(await background.images[index].arrayBuffer()),
    );
    guard();
    const drawing = own(
      new Uint8Array(await background.drawings[index].arrayBuffer()),
    );
    guard();
    const additions = slot.pages[index];
    appendPage(writer, document, page, additions, image, drawing, own);
  }

  let checkedLength = 0;
  class PreviewWriter extends writer.PDFWriter {
    constructor() {
      super(context, Number.MAX_SAFE_INTEGER, writer.defaultDocumentSnapshot);
    }

    protected override async computeBufferSize(incremental: boolean) {
      guard();
      if (incremental || context.largestObjectNumber !== objects) {
        throw new SigningMarkWriterError("verification_failed");
      }
      const serialization = await super.computeBufferSize(incremental);
      guard();
      if (
        !Number.isSafeInteger(serialization.size) ||
        serialization.size <= streamBytes ||
        serialization.indirectObjects.length !== objects
      ) {
        throw new SigningMarkWriterError("verification_failed");
      }
      if (serialization.size > outputBytes) {
        throw new SigningMarkWriterError("processing_limit");
      }
      checkedLength = serialization.size;
      return serialization;
    }
  }

  guard();
  const bytes = own(await new PreviewWriter().serializeToBuffer());
  guard();
  if (checkedLength === 0 || bytes.byteLength !== checkedLength) {
    throw new SigningMarkWriterError("verification_failed");
  }
  return Object.freeze(new Blob([bytes], { type: "application/pdf" }));
}
