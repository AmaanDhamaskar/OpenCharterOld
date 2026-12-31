// SPDX-License-Identifier: AGPL-3.0-or-later

import type * as CantooPdfLib from "@cantoo/pdf-lib";
import { z } from "zod";
import { recordData } from "../sealed/browser-data.ts";
import { addPdfBlankSeal, PDF_BLANK_SEAL_OBJECTS } from "./blank-candidate.ts";
import type { readPdfFieldSetForReview } from "./field-coordinates.ts";
import { PDF_LAYOUT_MAX_XREF_ENTRIES } from "./layout.ts";
import { pdfProcessingLimits } from "./limits.ts";
import { PDF_SEAL_TOKEN_LENGTH } from "./seal-reservation.ts";
import type { readSigningFieldBackgrounds } from "./signing-field-clearance.ts";
import type {
  createSigningMarkDrawingJob,
  SigningMarkDrawingUsage,
} from "./signing-mark-drawing.ts";
import { pdfSourceOperatorLimits } from "./source-operators.ts";
import { pdfStreamLimits } from "./streams.ts";

export type SigningMarkWriter = Pick<
  typeof CantooPdfLib,
  | "PDFContext"
  | "PDFCrossRefSection"
  | "PDFDocument"
  | "PDFName"
  | "PDFTrailer"
  | "PDFTrailerDict"
  | "PDFWriter"
  | "defaultDocumentSnapshot"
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

type CandidateSizing = Readonly<{
  writer: Parameters<typeof addPdfBlankSeal>[0];
  originalSetBytes: number;
}>;

type WriterSizing = {
  measured: Document;
  objects: number;
  exactBytes: number;
  streams: number;
  streamBytes: number;
  operators: number;
};

export function prepareMarkWriter(
  writer: SigningMarkWriter,
  set: Set,
  background: Background,
  documentSlot: number,
  budget: Budget,
  candidate?: CandidateSizing,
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
    const sealObjects = candidate ? PDF_BLANK_SEAL_OBJECTS : 0;
    const objects = 2 + measured.pageCount + streams + sealObjects;
    const operators = 7 * measured.pageCount + (marks?.operators ?? 0);
    const streamBytes = backgroundBytes + (marks?.streamBytes ?? 0);
    // Background slices share their reopened PDF storage. Reserve scratch for
    // the writer token, the reader's token copy, the canonical blank token,
    // the native token digest input and one read chunk.
    const coverageScratch = candidate
      ? candidate.originalSetBytes + 5 * PDF_SEAL_TOKEN_LENGTH
      : 0;
    const workingBytes =
      stagedBytes +
      backgroundBytes +
      (marks?.operationBytes ?? 0) +
      coverageScratch;
    // Reserve the serialized PDF, both reader snapshots, the digest input,
    // both native digest input copies, and the immutable Blob. Promise
    // continuations can run before the native digest jobs release their inputs.
    // The first layout can also retain its cleared reader's backing allocation.
    const outputCopies = candidate ? 7 : 2;
    const outputLimit = Math.min(
      artifactBytes,
      budget.remainingSetBytes,
      Math.floor((budget.remainingWorkingBytes - workingBytes) / outputCopies),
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
      streamBytes >= outputLimit
    ) {
      return undefined;
    }

    const exactBytes = measureClassicPdf(
      writer,
      measured,
      background,
      marks,
      candidate,
    );
    return exactBytes <= outputLimit
      ? { measured, objects, exactBytes, streams, streamBytes, operators }
      : undefined;
  };
}

type StreamDictionary = Parameters<CantooPdfLib.PDFContext["stream"]>[1];
type PageStreams<Payload> = {
  image: Payload;
  background: Payload;
  masks: readonly {
    name: string;
    dictionary: DocumentPage["masks"][number]["dictionary"];
    payload: Payload;
  }[];
  operations?: Payload;
};

function pageBox(page: Document["pages"][number]): [number, number] {
  return [page.widthMillionths / 1_000_000, page.heightMillionths / 1_000_000];
}

function setPageStreams<Payload>(
  writer: SigningMarkWriter,
  context: CantooPdfLib.PDFContext,
  node: CantooPdfLib.PDFDict,
  page: Document["pages"][number],
  { image, background, masks, operations }: PageStreams<Payload>,
  register: (
    payload: Payload,
    dictionary?: StreamDictionary,
  ) => CantooPdfLib.PDFRef,
) {
  const imageRef = register(image, {
    Type: "XObject",
    Subtype: "Image",
    Width: page.pixelWidth,
    Height: page.pixelHeight,
    ColorSpace: "DeviceRGB",
    BitsPerComponent: 8,
    Interpolate: false,
    Filter: "FlateDecode",
  });
  const xObjects = context.obj({ Bg: imageRef });
  const backgroundRef = register(background);
  for (const { name, dictionary, payload } of masks) {
    const { Type, Subtype, Decode, ...data } = dictionary;
    const mask = register(payload, {
      ...data,
      Type: Type.slice(1),
      Subtype: Subtype.slice(1),
      Decode: [...Decode],
    });
    xObjects.set(writer.PDFName.of(name.slice(1)), mask);
  }
  const contents =
    operations === undefined
      ? backgroundRef
      : context.obj([backgroundRef, register(operations)]);
  node.set(writer.PDFName.of("Resources"), context.obj({ XObject: xObjects }));
  node.set(writer.PDFName.of("Contents"), contents);
}

function measureClassicPdf(
  writer: SigningMarkWriter,
  measured: Document,
  background: Background,
  marks: SigningMarkDrawingUsage | undefined,
  candidate: CandidateSizing | undefined,
) {
  // Reproduce the pinned classic writer's fresh object layout with dictionary
  // metadata only. Each stream reserves its real length without a payload.
  const context = writer.PDFContext.create();
  const kids = context.obj([]);
  const tree = context.register(
    context.obj({ Type: "Pages", Kids: kids, Count: measured.pageCount }),
  );
  const catalog = context.obj({ Type: "Catalog", Pages: tree });
  const root = context.register(catalog);
  const streamSizes = new Map<CantooPdfLib.PDFRef, number>();
  const register = (length: number, dictionary?: StreamDictionary) => {
    const ref = context.register(
      context.obj({ ...dictionary, Length: length }),
    );
    streamSizes.set(ref, length + "\nstream\n\nendstream".length);
    return ref;
  };
  for (const [index, page] of measured.pages.entries()) {
    const box = context.obj([0, 0, ...pageBox(page)]);
    const node = context.obj({
      Type: "Page",
      Parent: tree,
      MediaBox: box,
      CropBox: box,
    });
    kids.push(context.register(node));
    const additions = marks?.pages.get(index + 1);
    setPageStreams(
      writer,
      context,
      node,
      page,
      {
        image: background.images[index].size,
        background: background.drawings[index].size,
        masks:
          additions?.masks.map(({ name, dictionary }) => ({
            name,
            dictionary,
            payload: dictionary.Length,
          })) ?? [],
        operations: additions?.operationBytes,
      },
      register,
    );
  }

  if (candidate) {
    // Measure the complete seal dictionary with an empty token body and charge
    // the actual serialized token length without allocating the reservation.
    const { signature } = addPdfBlankSeal(
      candidate.writer,
      context,
      catalog,
      new Uint8Array(0),
    );
    streamSizes.set(signature, PDF_SEAL_TOKEN_LENGTH);
  }

  const xref = writer.PDFCrossRefSection.create();
  let offset = context.header.sizeInBytes() + 2;
  for (const [ref, body] of context.enumerateIndirectObjects()) {
    xref.addEntry(ref, offset);
    // Replace the reference's final R with obj and a newline.
    offset += ref.sizeInBytes() - 1 + "obj\n".length;
    offset +=
      body.sizeInBytes() + (streamSizes.get(ref) ?? 0) + "\nendobj\n\n".length;
  }
  const trailerDict = writer.PDFTrailerDict.of(
    context.obj({ Size: context.largestObjectNumber + 1, Root: root }),
  );
  const trailer = writer.PDFTrailer.forLastCrossRefSectionOffset(offset);
  return (
    offset +
    xref.sizeInBytes() +
    1 +
    trailerDict.sizeInBytes() +
    2 +
    trailer.sizeInBytes()
  );
}

const encoder = new TextEncoder();

export async function createMarkWriterDocument(
  writer: SigningMarkWriter,
  { measured }: WriterSizing,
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
    const [width, height] = pageBox(page);
    const output = document.addPage([width, height]);
    output.setCropBox(0, 0, width, height);
    setPageStreams(
      writer,
      context,
      output.node,
      page,
      {
        image,
        background: drawing,
        masks: additions.masks.map(({ name, dictionary, bytes }) => ({
          name,
          dictionary,
          payload: bytes,
        })),
        operations:
          additions.masks.length === 0
            ? undefined
            : own(encoder.encode(additions.operations)),
      },
      (payload, dictionary) =>
        context.register(context.stream(payload, dictionary)),
    );
  }

  return document;
}

export async function serializeMarkWriter(
  writer: SigningMarkWriter,
  sizing: WriterSizing,
  slot: DocumentDrawing,
  background: Background,
  guard: () => void,
  own: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>,
) {
  const document = await createMarkWriterDocument(
    writer,
    sizing,
    slot,
    background,
    guard,
    own,
  );
  const { context } = document;
  const { objects, exactBytes } = sizing;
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
        serialization.size !== exactBytes ||
        serialization.indirectObjects.length !== objects
      ) {
        throw new SigningMarkWriterError("verification_failed");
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
