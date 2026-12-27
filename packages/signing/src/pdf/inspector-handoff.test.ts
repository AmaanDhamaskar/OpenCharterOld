// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { inspectorControlSet } from "./inspector-handoff-fixtures.ts";
import { createPdfInspectorHandoff } from "./inspector-handoff.ts";
import { admitPdfSourceSet } from "./source-admission.ts";

const invalid = "invalid_pdf_inspector_handoff";
const unavailable = "processing_unavailable";

function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

// Independent wire control. Imports no encoder constants or parsing helpers.
function decodeControl(frame: Buffer) {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  let cursor = 0;
  let end = frame.length;
  function take(length: number) {
    if (length > end - cursor) {
      throw new Error("invalid_fixture_frame");
    }
    const start = cursor;
    cursor += length;
    return start;
  }
  const u8 = () => view.getUint8(take(1));
  const u16 = () => view.getUint16(take(2));
  const u32 = () => view.getUint32(take(4));
  const i64 = () => Number(view.getBigInt64(take(8)));
  const id = () => [u16(), u16()];
  const slice = (length: number) => {
    const start = take(length);
    return frame.subarray(start, cursor);
  };
  if (
    slice(8).toString("hex") !== "4f43504446494e00" ||
    u16() !== 1 ||
    u16() !== 0
  ) {
    throw new Error("invalid_fixture_frame");
  }
  const factsLength = u32();
  const sourceLength = u32();
  if (
    sourceLength === 0 ||
    sourceLength > 8_388_608 ||
    factsLength < 48 ||
    factsLength > sourceLength + 507_948 ||
    factsLength + sourceLength !== end - cursor
  ) {
    throw new Error("invalid_fixture_frame");
  }
  end = cursor + factsLength;
  const ordinal = u16();
  const documentCount = u16();
  const sourceDigest = slice(32).toString("hex");
  const root = id();
  const objectCount = u16();
  const nameCount = u16();
  const streamCount = u16();
  const pageCount = u16();
  if (
    ordinal >= documentCount ||
    documentCount > 8 ||
    objectCount === 0 ||
    objectCount > 16_383 ||
    nameCount > 32_768 ||
    streamCount > 2_048 ||
    pageCount === 0 ||
    pageCount > 128
  ) {
    throw new Error("invalid_fixture_frame");
  }
  const objects = Array.from({ length: objectCount }, id);
  const names = Array.from({ length: nameCount }, () => {
    const size = u16();
    if (size === 0 || size > 1024) {
      throw new Error("invalid_fixture_frame");
    }
    return slice(size).toString("latin1");
  });
  const streams = Array.from({ length: streamCount }, () => ({
    id: id(),
    kind: u8(),
    rawLength: u32(),
    decodedLength: u32(),
    width: u16(),
    height: u16(),
    digest: slice(32).toString("hex"),
  }));
  const pages = Array.from({ length: pageCount }, () => {
    const object = id();
    const boxes = Array.from({ length: 3 }, () =>
      Array.from({ length: 4 }, i64),
    );
    const rotation = u16();
    const pixels = [u16(), u16()];
    const contentCount = u16();
    const fontCount = u16();
    const imageCount = u16();
    if (contentCount > 8192 || fontCount + imageCount > 32_768) {
      throw new Error("invalid_fixture_frame");
    }
    return {
      object,
      boxes,
      rotation,
      pixels,
      contents: Array.from({ length: contentCount }, id),
      fonts: Array.from({ length: fontCount }, () => [u16(), id(), u8()]),
      images: Array.from({ length: imageCount }, () => [u16(), id()]),
    };
  });
  if (cursor !== end) {
    throw new Error("invalid_fixture_frame");
  }
  end = frame.length;
  const source = slice(sourceLength);
  if (digest(source) !== sourceDigest) {
    throw new Error("invalid_fixture_frame");
  }
  return {
    ordinal,
    documentCount,
    root,
    objects,
    names,
    streams,
    pages,
    source,
  };
}

async function admitControl(
  input: ReturnType<typeof inspectorControlSet>,
  signal?: AbortSignal,
) {
  const { projection, review, sources } = input;
  return admitPdfSourceSet(projection, review, sources, signal);
}

async function openControl(signal?: AbortSignal) {
  const input = inspectorControlSet();
  const admission = await admitControl(input, signal);
  return {
    input,
    admission,
    handoff: createPdfInspectorHandoff(
      admission,
      input.projection,
      input.review,
      signal,
    ),
  };
}

it("encodes the exact admitted source and ordered page facts", async () => {
  const { input, handoff } = await openControl();
  const first = decodeControl(await handoff.nextFrame(0));
  expect(first).toMatchObject({
    ordinal: 0,
    documentCount: 2,
    root: [1, 0],
    objects: Array.from({ length: 10 }, (_, index) => [index + 1, 0]),
    names: ["Alias", "F1", "Im", "\xff"],
    source: input.bytes[0],
  });
  const media = [-1, -5_000_000, 400_000_000, 300_000_000];
  const crop = [-1_000_000, 10_000_001, 300_500_000, 260_000_000];
  const view = [-1, 10_000_001, 300_500_000, 260_000_000];
  const fonts = [
    [1, [4, 0], 2],
    [3, [0, 0], 1],
  ];
  const images = [
    [0, [5, 0]],
    [2, [5, 0]],
  ];
  expect(first.pages).toEqual([
    {
      object: [8, 0],
      boxes: [media, crop, view],
      rotation: 90,
      pixels: [500, 602],
      contents: [
        [7, 0],
        [6, 0],
        [7, 0],
      ],
      fonts,
      images,
    },
    {
      object: [3, 0],
      boxes: [media, media, media],
      rotation: 0,
      pixels: [801, 610],
      contents: [[6, 0]],
      fonts,
      images,
    },
  ]);
  const { textContent, sharedImage, drawing } = input.decoded;
  const image = {
    id: [5, 0],
    kind: 1,
    rawLength: 3,
    decodedLength: 3,
    width: 1,
    height: 1,
    digest: digest(sharedImage),
  };
  expect(first.streams).toEqual([
    image,
    {
      id: [6, 0],
      kind: 0,
      rawLength: input.compressedLength,
      decodedLength: textContent.length,
      width: 0,
      height: 0,
      digest: digest(textContent),
    },
    {
      id: [7, 0],
      kind: 0,
      rawLength: drawing.length,
      decodedLength: drawing.length,
      width: 0,
      height: 0,
      digest: digest(drawing),
    },
  ]);

  const second = decodeControl(await handoff.nextFrame(1));
  expect(second.ordinal).toBe(1);
  expect(second.source).toEqual(input.bytes[1]);
  expect(second.names).toEqual([]);
  expect(second.pages[0].images).toEqual([]);
  expect(second.streams).toEqual([{ ...image, id: [4, 0] }]);
  await expect(handoff.nextFrame(1)).rejects.toMatchObject({ code: invalid });
});

it("rejects forged, changed, reordered and unsupported admissions", async () => {
  const { input, admission } = await openControl();
  const { projection, review } = input;
  const cleanAdmission = await admitControl(input);
  const { documents } = projection;
  for (const changed of [
    { ...projection, stage: "normalized" },
    { ...projection, documents: [...documents].reverse() },
    {
      ...projection,
      documents: [
        { ...documents[0], byteLength: documents[0].byteLength + 1 },
        documents[1],
      ],
    },
    {
      ...projection,
      documents: [
        { ...documents[0], documentVersionId: documents[1].documentVersionId },
        documents[1],
      ],
    },
  ]) {
    expect(() =>
      createPdfInspectorHandoff(cleanAdmission, changed, review),
    ).toThrow(invalid);
  }
  for (const forged of [
    { ...cleanAdmission },
    { success: true, mode: "standard", documents: [] },
    admission,
  ]) {
    const open = () => createPdfInspectorHandoff(forged, projection, review);
    expect(open).toThrow(invalid);
  }
  const copiedReview = { ...review };
  expect(() =>
    createPdfInspectorHandoff(cleanAdmission, projection, copiedReview),
  ).toThrow(invalid);

  for (const unsupported of [
    inspectorControlSet({ mode: "sealed" }),
    inspectorControlSet({ lastInvalid: true }),
  ]) {
    const result = await admitControl(unsupported);
    expect(result.success).toBe(unsupported.projection.mode === "sealed");
    expect(() =>
      createPdfInspectorHandoff(
        result,
        unsupported.projection,
        unsupported.review,
      ),
    ).toThrow(invalid);
  }
});

it("binds immutable admitted bytes and emits a reproducible generator frame", async () => {
  const input = inspectorControlSet();
  const expected = Buffer.from(input.bytes[0]);
  const pending = admitControl(input);
  input.bytes[0].fill(0);
  input.sources.reverse();
  const admission = await pending;
  const frame = await createPdfInspectorHandoff(
    admission,
    input.projection,
    input.review,
  ).nextFrame(0);
  expect(decodeControl(frame).source).toEqual(expected);

  const script = fileURLToPath(
    new URL(
      "../../../../scripts/signing/pdf-inspector-fixtures.mjs",
      import.meta.url,
    ),
  );
  expect(execFileSync(process.execPath, [script])).toEqual(frame);

  const changed = inspectorControlSet({ text: "Different" });
  const changedAdmission = await admitControl(changed);
  const changedFrame = await createPdfInspectorHandoff(
    changedAdmission,
    changed.projection,
    changed.review,
  ).nextFrame(0);
  const observed = decodeControl(changedFrame);
  expect(observed.source).toEqual(changed.bytes[0]);
  expect(observed.streams[1].digest).not.toBe(
    decodeControl(frame).streams[1].digest,
  );
});

it("rejects malformed lengths, trailing data and a source digest mismatch", async () => {
  const { handoff } = await openControl();
  const frame = await handoff.nextFrame(0);
  const hugeFacts = Buffer.from(frame);
  hugeFacts.writeUInt32BE(0xffffffff, 12);
  const hugeSource = Buffer.from(frame);
  hugeSource.writeUInt32BE(8_388_609, 16);
  const invalidPageCount = Buffer.from(frame);
  invalidPageCount.writeUInt16BE(129, 66);
  const changedSource = Buffer.from(frame);
  changedSource[changedSource.length - 1] ^= 1;
  for (const malformed of [
    hugeFacts,
    hugeSource,
    invalidPageCount,
    changedSource,
    frame.subarray(0, 19),
    frame.subarray(0, -1),
    Buffer.concat([frame, Buffer.from([0])]),
  ]) {
    expect(() => decodeControl(malformed)).toThrow("invalid_fixture_frame");
  }

  const oversized = inspectorControlSet();
  const snapshot = new Blob([new Uint8Array(8_388_609)]);
  oversized.sources[0].snapshot = snapshot;
  oversized.projection.documents[0].byteLength = snapshot.size;
  const denied = await admitControl(oversized);
  expect(denied).toEqual({ success: false, code: "processing_limit" });
  expect(() =>
    createPdfInspectorHandoff(denied, oversized.projection, oversized.review),
  ).toThrow(invalid);
});

it("closes on wrong order, concurrent selection or cancellation", async () => {
  const wrongOrder = await openControl();
  await expect(wrongOrder.handoff.nextFrame(1)).rejects.toMatchObject({
    code: invalid,
  });
  await expect(wrongOrder.handoff.nextFrame(0)).rejects.toMatchObject({
    code: invalid,
  });

  const concurrent = await openControl();
  const pending = concurrent.handoff.nextFrame(0);
  const competing = concurrent.handoff.nextFrame(0);
  const results = await Promise.allSettled([pending, competing]);
  expect(results).toMatchObject([
    { status: "rejected", reason: { code: invalid } },
    { status: "rejected", reason: { code: invalid } },
  ]);

  const controller = new AbortController();
  const canceled = await openControl(controller.signal);
  const canceledFrame = canceled.handoff.nextFrame(0);
  controller.abort("private synthetic diagnostic");
  await expect(canceledFrame).rejects.toMatchObject({
    code: unavailable,
    message: unavailable,
  });
  await expect(canceled.handoff.nextFrame(1)).rejects.toMatchObject({
    code: unavailable,
    message: unavailable,
  });
});
