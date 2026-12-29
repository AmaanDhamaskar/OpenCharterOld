// SPDX-License-Identifier: AGPL-3.0-or-later

import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { z } from "zod";
import { recordData } from "../sealed/browser-data.ts";
import type { readPdfFieldSetForReview } from "./field-coordinates.ts";
import { PDF_LAYOUT_MAX_XREF_ENTRIES } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import type { readSigningFieldBackgrounds } from "./signing-field-clearance.ts";
import type {
  createSigningMarkDrawingJob,
  SigningMarkDrawingUsage,
} from "./signing-mark-drawing.ts";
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

type WriterSizing = {
  measured: Document;
  objects: number;
  streamBytes: number;
  outputBytes: number;
};

export function prepareMarkWriter(
  set: Set,
  background: Background,
  documentSlot: number,
  budget: Budget,
) {
  const measured = set.documents[documentSlot - 1];
  if (
    !measured ||
    measured.byteLength !== background.pdf.size ||
    background.images.length !== measured.pageCount ||
    background.drawings.length !== measured.pageCount
  ) {
    throw new SigningMarkWriterError("review_mismatch");
  }

  const { images, drawings } = background;
  const backgroundBytes = images.reduce(
    (size, image, index) => size + image.size + drawings[index].size,
    0,
  );
  const artifactBytes =
    set.mode === "sealed"
      ? pdfProcessingLimits.sealedBytesPerArtifact
      : pdfProcessingLimits.standardBytesPerArtifact;

  return function measure(
    marks: SigningMarkDrawingUsage | undefined,
    stagedBytes: number,
  ): WriterSizing | undefined {
    const streams = 2 * measured.pageCount + (marks?.streams ?? 0);
    const objects = 2 + measured.pageCount + streams;
    const operators = 7 * measured.pageCount + (marks?.operators ?? 0);
    const streamBytes = backgroundBytes + (marks?.streamBytes ?? 0);
    const workingBytes =
      stagedBytes + backgroundBytes + (marks?.operationBytes ?? 0);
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
      // Even the unframed streams must fit before allocating any payload.
      streamBytes >= outputBytes
    ) {
      return undefined;
    }

    return { measured, objects, streamBytes, outputBytes };
  };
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
  { measured, objects, streamBytes, outputBytes }: WriterSizing,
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
