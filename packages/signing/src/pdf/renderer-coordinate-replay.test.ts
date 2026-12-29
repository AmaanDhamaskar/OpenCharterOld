// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { checkDocumentGrants } from "../document-grants.ts";
import { readPdfGeometrySet } from "./page-geometry.ts";
import {
  checkPdfRendererCoordinates,
  replayPdfDocumentCoordinates,
} from "./renderer-coordinate-replay.ts";
import { checkPdfRendererDraw } from "./renderer-draw-replay.ts";
import { checkPdfRendererFacts } from "./renderer-facts.ts";
import { admitPdfSourceSet } from "./source-admission.ts";
import { PdfValueReader } from "./values.ts";

const profile = "ad".repeat(32);
const failure = { success: false, code: "processing_unavailable" };

type BoxBits = readonly [bigint, bigint, bigint, bigint];

type Page = {
  objectNumber: number;
  media: BoxBits;
  crop: BoxBits;
  width: number;
  height: number;
  rotation?: number;
  draw?: {
    window: readonly number[];
    clip?: BoxBits;
    matrix: readonly number[];
    splash: readonly [number, number];
  };
};

type Fixture = {
  bytes: Buffer<ArrayBuffer>;
  pages: readonly Page[];
};

const negZero = 0x8000_0000_0000_0000n;
const four = 0x4010_0000_0000_0000n;
const ten = 0x4024_0000_0000_0000n;
const negMillionth = 0xbeb0_c6f7_a0b5_ed8fn;
const threeTenths = 0x3fd3_3333_3333_3334n;
const negLimit = 0xc0e0_0000_0000_0000n;
const limit = 0x40e0_0000_0000_0000n;
const belowLimit = 0x40df_ffff_fffb_ce42n;

function sourcePdf(objects: readonly string[], marker = "\x80\x81\x82\x83") {
  let text = "%PDF-1.7\n%" + marker + "\n";
  const offsets = ["0000000000 65535 f "];
  for (let index = objects.length - 1; index >= 0; index -= 1) {
    const id = index + 1;
    offsets[id] = String(text.length).padStart(10, "0") + " 00000 n ";
    text += id + " 0 obj\n" + objects[index] + "\nendobj\n";
  }
  const xref = text.length;
  return Buffer.from(
    text +
      [
        "xref",
        "0 " + offsets.length,
        ...offsets,
        "trailer",
        "<< /Size " + offsets.length + " /Root 1 0 R >>",
        "startxref",
        String(xref),
        "%%EOF",
      ].join("\n"),
    "latin1",
  );
}

function onePage(entries: string, extra: readonly string[] = []) {
  return sourcePdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R " + entries + " >>",
    ...extra,
  ]);
}

const nestedObjects = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Count 3 /Kids [4 0 R 3 0 R] /MediaBox 6 0 R >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [-0. -.000001 +.3" +
    "0".repeat(61) +
    " 10] /Rotate -270 >>",
  "<< /Type /Pages /Count 2 /Parent 2 0 R /Kids [5 0 R 8 0 R] /CropBox 7 0 R >>",
  "<< /Type /Page /Parent 4 0 R >>",
  "[-0 -0. 10 10]",
  "[4.0 +0. 12 10]",
  "<< /Type /Page /Parent 4 0 R /CropBox [2 -1 11 11] >>",
];

const control: readonly Fixture[] = [
  {
    bytes: sourcePdf(nestedObjects),
    pages: [
      {
        objectNumber: 5,
        media: [0n, negZero, ten, ten],
        crop: [four, 0n, ten, ten],
        width: 12,
        height: 20,
      },
      {
        objectNumber: 8,
        media: [0n, negZero, ten, ten],
        crop: [0x4000_0000_0000_0000n, negZero, ten, ten],
        width: 16,
        height: 20,
      },
      {
        objectNumber: 3,
        media: [negZero, negMillionth, threeTenths, ten],
        crop: [negZero, negMillionth, threeTenths, ten],
        rotation: 90,
        width: 21,
        height: 1,
      },
    ],
  },
  {
    bytes: onePage(
      "/MediaBox [-32768 -0 32768 10] /CropBox [32767.999999 -0. 32768 10]",
    ),
    pages: [
      {
        objectNumber: 3,
        media: [negLimit, 0n, limit, ten],
        crop: [belowLimit, negZero, limit, ten],
        width: 1,
        height: 20,
      },
    ],
  },
];

function fixtureId(index: number) {
  return "ad128000-0000-4000-8000-" + String(index).padStart(12, "0");
}

function input(fixtures: readonly Fixture[]) {
  const recipientId = fixtureId(30);
  const documents = fixtures.map(({ bytes, pages }, index) => ({
    documentId: fixtureId(index),
    documentVersionId: fixtureId(index + 10),
    byteLength: bytes.length,
    pageCount: pages.length,
  }));
  const projection = { mode: "standard", stage: "input", documents };
  const checked = checkDocumentGrants({
    mode: "standard",
    plan: {
      purpose: "secure-send",
      routing: { kind: "parallel" },
      documents: documents.map(({ documentId, pageCount }) => ({
        id: documentId,
        pageCount,
      })),
      recipients: [{ id: recipientId, role: "viewer" }],
      fields: [],
    },
    reviewedDocuments: documents.map(({ documentId, documentVersionId }) => ({
      documentId,
      documentVersionId,
      privileged: false,
    })),
    grants: documents.map(({ documentId, documentVersionId }) => ({
      documentId,
      documentVersionId,
      recipientId,
      access: "preview-and-download",
    })),
  });
  if (!checked.success) {
    throw new Error("Synthetic renderer review was not admitted");
  }
  const sources = documents.map(({ documentId, documentVersionId }, index) => ({
    documentId,
    documentVersionId,
    snapshot: new Blob([fixtures[index].bytes]),
  }));
  return { projection, review: checked.review, sources };
}

async function admit(fixtures = control, signal?: AbortSignal) {
  const { projection, review, sources } = input(fixtures);
  const admission = await admitPdfSourceSet(
    projection,
    review,
    sources,
    signal,
  );
  if (!admission.success) {
    throw new Error("Synthetic renderer source was not admitted");
  }
  const trusted = {
    profileSha256: profile,
    projection,
    documents: admission.documents.map((document, slot) => ({
      documentId: document.documentId,
      documentVersionId: document.documentVersionId,
      sourceSha256: digest(fixtures[slot].bytes),
      pages: document.geometry.pages,
    })),
  };
  return {
    admission,
    review,
    trusted,
    check: (frame: Buffer) =>
      checkPdfRendererCoordinates(frame, profile, admission, review, signal),
    checkDraw: (frame: Buffer) =>
      checkPdfRendererDraw(frame, profile, admission, review, signal),
  };
}

function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

// The coordinate-only cases need a T127-compatible frame. Draw replay cases
// supply independently specified windows, clips, matrices and Splash extents.
function frame(fixtures = control) {
  const parts: Buffer[] = [];
  function word(size: number, value: number) {
    const bytes = Buffer.alloc(size);
    bytes.writeUIntBE(value, 0, size);
    parts.push(bytes);
  }
  function bits(value: bigint) {
    const bytes = Buffer.alloc(8);
    bytes.writeBigUInt64BE(value);
    parts.push(bytes);
  }
  function real(value: number) {
    const bytes = Buffer.alloc(8);
    bytes.writeDoubleBE(value);
    parts.push(bytes);
  }

  parts.push(Buffer.from("4f435046414354000001" + profile, "hex"));
  word(1, fixtures.length);
  for (const [slot, { bytes, pages }] of fixtures.entries()) {
    word(1, slot);
    word(4, bytes.length);
    parts.push(Buffer.from(digest(bytes), "hex"));
    word(2, pages.length);
    for (const [index, page] of pages.entries()) {
      [index + 1, page.objectNumber, 0, page.rotation ?? 0].forEach((value) =>
        word(2, value),
      );
      page.media.forEach(bits);
      page.crop.forEach(bits);
      if (page.draw) {
        page.draw.window.forEach(real);
      } else {
        page.crop.forEach(bits);
      }
      (page.draw?.clip ?? [0n, 0n, 0n, 0n]).forEach(bits);
      (page.draw?.matrix ?? [2, 0, 0, -2, 0, 0]).forEach(real);
      (page.draw?.splash ?? [page.width, page.height]).forEach(real);
      [0, 0, page.width, page.height].forEach((value) => word(4, value));
      word(2, page.width);
      word(2, page.height);
      word(1, page.draw?.clip ? 7 : 3);
    }
  }
  return Buffer.concat(parts);
}

it("replays selected boxes across ordered admitted snapshots", async () => {
  const { check } = await admit();
  const bytes = frame();
  const reading = check(bytes);
  bytes.fill(0); // The original frame can change after the initial copy.
  const result = await reading;
  expect(result.success).toBe(true);
  if (!result.success) {
    throw new Error("Synthetic replay was rejected");
  }
  expect(
    result.documents.map(({ pages }) => pages.map((page) => page.objectNumber)),
  ).toEqual([[5, 8, 3], [3]]);
  for (const [slot, { pages }] of result.documents.entries()) {
    for (const [index, page] of pages.entries()) {
      expect(page.mediaBits).toEqual(control[slot].pages[index].media);
      expect(page.cropBits).toEqual(control[slot].pages[index].crop);
      expect(Object.isFrozen(page.cropBits)).toBe(true);
    }
    expect(Object.isFrozen(pages)).toBe(true);
  }
  expect(Object.isFrozen(result.documents)).toBe(true);
  expect(Object.isFrozen(result)).toBe(true);
});

it("rejects a decimal conversion in the same millionth", async () => {
  const { check, trusted } = await admit();
  const [first, second] = control;
  const [partial, overridden, defaults] = first.pages;
  const neighbor = [negZero, negMillionth, threeTenths - 1n, ten] as const;
  const altered = frame([
    {
      ...first,
      pages: [partial, overridden, { ...defaults, media: neighbor }],
    },
    second,
  ]);
  expect(checkPdfRendererFacts(altered, trusted).success).toBe(true);
  expect(await check(altered)).toEqual(failure);
});

it("rejects the whole set for a wrong zero sign in the last document", async () => {
  const { check, trusted } = await admit();
  const [first, last] = control;
  const [page] = last.pages;
  const wrong = { ...page, crop: [belowLimit, 0n, limit, ten] as const };
  const altered = frame([first, { ...last, pages: [wrong] }]);
  expect(checkPdfRendererFacts(altered, trusted).success).toBe(true);
  const result = await check(altered);
  expect(result).toEqual(failure);
  expect(Object.isFrozen(result)).toBe(true);
});

it.each([
  {
    media: "[0 0 10 10]",
    crop: "[1 0 12 10]",
    mediaBits: [0n, 0n, ten, ten] as const,
    visibleBits: [0x3ff0_0000_0000_0000n, 0n, ten, ten] as const,
    width: 18,
  },
  {
    media: "[0.2 0 0.5 10]",
    crop: "[0.1 0 0.4 10]",
    mediaBits: [
      0x3fc9_9999_9999_999an,
      0n,
      0x3fe0_0000_0000_0000n,
      ten,
    ] as const,
    visibleBits: [
      0x3fc9_9999_9999_999an,
      0n,
      0x3fd9_9999_9999_999an,
      ten,
    ] as const,
    width: 1,
  },
])("denies axis substitution for $media and $crop", async (testCase) => {
  const { media, crop, mediaBits, visibleBits, width } = testCase;
  const fixture = {
    bytes: onePage("/MediaBox " + media + " /CropBox " + crop),
    pages: [
      {
        objectNumber: 3,
        media: mediaBits,
        crop: visibleBits,
        width,
        height: 20,
      },
    ],
  };
  const { check, trusted } = await admit([fixture]);
  const forgedClip = frame([fixture]);
  const actual = frame([
    { ...fixture, pages: [{ ...fixture.pages[0], crop: mediaBits }] },
  ]);
  expect(checkPdfRendererFacts(forgedClip, trusted).success).toBe(true);
  expect(await check(forgedClip)).toEqual(failure);
  expect(await check(actual)).toEqual(failure);
});

it("binds the exact admitted source, order and signal", async () => {
  const signal = new AbortController().signal;
  const { admission, review, check } = await admit(control, signal);
  const [first, last] = control;
  expect(
    await check(
      frame([
        { ...first, bytes: sourcePdf(nestedObjects, "\x80\x81\x82\x84") },
        last,
      ]),
    ),
  ).toEqual(failure);
  expect(await check(frame([last, first]))).toEqual(failure);
  expect(
    await checkPdfRendererCoordinates(
      frame(),
      profile,
      { ...admission },
      review,
      signal,
    ),
  ).toEqual(failure);
  expect(
    await checkPdfRendererCoordinates(frame(), profile, admission, review),
  ).toEqual(failure);
});

it("discards the set when cancelled during the source read", async () => {
  const controller = new AbortController();
  const { check } = await admit(control, controller.signal);
  const reading = check(frame());
  controller.abort();
  expect(await reading).toEqual(failure);
});

it("replays one-hop indirect coordinates under T48", async () => {
  const bytes = onePage("/MediaBox [4 0 R 5 0 R 6 0 R 7 0 R]", [
    "-0.",
    "-.123456",
    "+.3",
    "10.",
  ]);
  const [geometry] = readPdfGeometrySet([new PdfValueReader(bytes)]).documents;
  const box = [negZero, 0xbfbf_9acf_fa7e_b6c0n, threeTenths, ten];
  expect(
    replayPdfDocumentCoordinates(new PdfValueReader(bytes), geometry),
  ).toEqual({
    success: true,
    pages: [{ mediaBits: box, cropBits: box }],
  });

  // T61 accepts indirect box arrays and currently requires direct items.
  const { projection, review, sources } = input([
    { bytes, pages: [control[1].pages[0]] },
  ]);
  expect(await admitPdfSourceSet(projection, review, sources)).toEqual({
    success: false,
    code: "invalid_document",
  });
});

it("requires the full T48 projection before returning bits", () => {
  const { bytes } = control[0];
  const [geometry] = readPdfGeometrySet([new PdfValueReader(bytes)]).documents;
  const [first, ...rest] = geometry.pages;
  const alternatives = [
    { ...first, widthPoints: first.widthPoints + 1 },
    { ...first, toUpright: [1, 0, 0, -1, -3, 10] as const },
    {
      ...first,
      boxesInMillionths: {
        ...first.boxesInMillionths,
        crop: [4_000_000, 0, 13_000_000, 10_000_000] as const,
      },
    },
  ];
  for (const page of alternatives) {
    expect(
      replayPdfDocumentCoordinates(new PdfValueReader(bytes), {
        ...geometry,
        pages: [page, ...rest],
      }),
    ).toEqual(failure);
  }
});

it.each(["32768.000001", "32767.9999991", "32768." + "0".repeat(59)])(
  "rejects a coordinate outside the numeric or token budget: %s",
  (endpoint) => {
    const [geometry] = readPdfGeometrySet([
      new PdfValueReader(control[1].bytes),
    ]).documents;
    const media = `[0 0 ${endpoint} 10]`;
    const bytes = onePage(
      `/MediaBox ${media} /CropBox [32767.999999 -0. 32768 10]`,
    );
    expect(
      replayPdfDocumentCoordinates(new PdfValueReader(bytes), geometry),
    ).toEqual(failure);
  },
);

const documentRecordBytes = 39;
const pageRecordBytes = 221;
const firstPageOffset = 43 + documentRecordBytes;
const clippedBox = [
  0xc002_0000_0000_0000n,
  0x3ff4_0000_0000_0000n,
  0x401f_8000_0000_0000n,
  0x4012_0000_0000_0000n,
] as const;

// From the T48 upright equations, the two source extents are 81/8 and 13/4
// points. They occupy 21 by 7 half-point pixels before the quarter-turn swap.
// Substituting those lengths at each source corner gives these dyadic vectors.
const rotationVectors = [
  {
    rotation: 0,
    window: [-2.25, 1, 8.25, 4.5],
    matrix: [2, 0, 0, -2, 4.5, 9],
    splash: [21, 7],
  },
  {
    rotation: 90,
    window: [-2.25, 1.25, 8.25, 4.75],
    matrix: [0, 2, 2, 0, -2.5, 4.5],
    splash: [7, 21],
  },
  {
    rotation: 180,
    window: [-2.625, 1.25, 7.875, 4.75],
    matrix: [-2, 0, 0, 2, 15.75, -2.5],
    splash: [21, 7],
  },
  {
    rotation: 270,
    window: [-2.625, 1, 7.875, 4.5],
    matrix: [0, -2, -2, 0, 9, 15.75],
    splash: [7, 21],
  },
] as const;

const rotations: Fixture = {
  bytes: sourcePdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 4 /Kids [3 0 R 4 0 R 5 0 R 6 0 R] " +
      "/MediaBox [-4 -3 7.875 14] /CropBox [-2.25 1.25 8 4.5] >>",
    ...rotationVectors.map(
      ({ rotation }) =>
        `<< /Type /Page /Parent 2 0 R /Rotate ${rotation} >>`,
    ),
  ]),
  pages: rotationVectors.map((draw, index) => ({
    objectNumber: index + 3,
    media: [
      0xc010_0000_0000_0000n,
      0xc008_0000_0000_0000n,
      0x401f_8000_0000_0000n,
      0x402c_0000_0000_0000n,
    ],
    crop: clippedBox,
    rotation: draw.rotation,
    width: draw.splash[0],
    height: draw.splash[1],
    draw: { ...draw, clip: clippedBox },
  })),
};

function onePixelAxis(
  lower: string,
  upper: string,
  endpoints: readonly [bigint, bigint],
  width: number,
  draw: Omit<NonNullable<Page["draw"]>, "clip">,
  clip = true,
): Fixture {
  const box = [
    endpoints[0],
    negZero,
    endpoints[1],
    0x3ff0_0000_0000_0000n,
  ] as const;
  return {
    bytes: onePage(`/MediaBox [${lower} -0. ${upper} 1]`),
    pages: [
      {
        objectNumber: 3,
        media: box,
        crop: box,
        width,
        height: 2,
        draw: { ...draw, clip: clip ? box : undefined },
      },
    ],
  };
}

const signedZeroDraw = {
  window: [0, 0, 0.5, 1],
  matrix: [2, 0, 0, -2, -0, 2],
  splash: [1, 2],
} as const;
const signedZeroPage = onePixelAxis(
  "-0.",
  "0.5",
  [negZero, 0x3fe0_0000_0000_0000n],
  1,
  signedZeroDraw,
  false,
);

it(
  "compares a complete frozen draw plan and snapshots the frame before reading",
  async () => {
    const fixtures = [rotations, signedZeroPage];
    const { checkDraw } = await admit(fixtures);
    const bytes = frame(fixtures);
    const pending = checkDraw(bytes);
    bytes.fill(0);
    const result = await pending;
    if (!result.success) {
      throw new Error("Synthetic draw replay was rejected");
    }
    expect(result.documents.map(({ pages }) => pages.length)).toEqual([4, 1]);
    expect(result.totalPixels).toBe(590);
    expect(result.totalRgbBytes).toBe(1770);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.documents)).toBe(true);
    for (const { pages } of result.documents) {
      expect(Object.isFrozen(pages)).toBe(true);
      for (const page of pages) {
        expect(Object.isFrozen(page)).toBe(true);
        expect(Object.isFrozen(page.windowBits)).toBe(true);
        expect(Object.isFrozen(page.clipBits)).toBe(true);
        expect(Object.isFrozen(page.matrixBits)).toBe(true);
        expect(Object.isFrozen(page.slice)).toBe(true);
      }
    }
  },
);

it.each([
  ["0.499999", 0x3fdf_fffb_ce42_17d3n, 1, 0.5],
  ["0.500001", 0x3fe0_0002_18de_f417n, 2, 1],
] as const)(
  "replays the slice next to the pixel boundary at %s",
  async (upper, bits, width, right) => {
    const fixtures = [
      onePixelAxis("-0.", upper, [negZero, bits], width, {
        ...signedZeroDraw,
        window: [0, 0, right, 1],
        splash: [width, 2],
      }),
    ];
    const { checkDraw } = await admit(fixtures);
    expect((await checkDraw(frame(fixtures))).success).toBe(true);
  },
);

// Round exact integer ratios to binary64 at each operation: 0.2 + 0.5
// produces 0x3fe6666666666666 and the Gfx width is a word below 1.0. The
// native 0.7 endpoint is one representable value outside the drawing window.
const nonIntegralSplash = {
  window: [0.2, 0, 0.7, 1],
  matrix: [2, 0, 0, -2, -0.4, 2],
  splash: [0.9999999999999999, 2],
} as const;
const twoTenths = 0x3fc9_9999_9999_999an;

it(
  "checks the pre-integer Splash word even when the allocation rounds correctly",
  async () => {
    const fixtures = [
      onePixelAxis(
        "0.2",
        "0.69",
        [twoTenths, 0x3fe6_147a_e147_ae16n],
        1,
        nonIntegralSplash,
      ),
    ];
    const { checkDraw, trusted } = await admit(fixtures);
    const bytes = frame(fixtures);
    expect((await checkDraw(bytes)).success).toBe(true);
    bytes.writeDoubleBE(1, firstPageOffset + 184);
    expect(checkPdfRendererFacts(bytes, trusted).success).toBe(true);
    expect(await checkDraw(bytes)).toEqual(failure);
  },
);

it(
  "rejects a replayed window that cuts the exact clip by one word",
  async () => {
    const fixtures = [
      onePixelAxis(
        "0.2",
        "0.7",
        [twoTenths, 0x3fe6_6666_6666_6667n],
        1,
        nonIntegralSplash,
      ),
    ];
    const { check, checkDraw } = await admit(fixtures);
    const bytes = frame(fixtures);
    expect((await check(bytes)).success).toBe(true);
    expect(await checkDraw(bytes)).toEqual(failure);
  },
);

it(
  "requires a clip when binary padding appears at an exact pixel boundary",
  async () => {
    const endpoints = [0x3fe6_6666_6666_6667n, 0x3ff3_3333_3333_3333n] as const;
    const draw = {
      window: [0.7000000000000001, 0, 1.2000000000000002, 1],
      matrix: [2, 0, 0, -2, -1.4000000000000001, 2],
      splash: [1.0000000000000002, 2],
    } as const;
    const fixtures = [onePixelAxis("0.7", "1.2", endpoints, 1, draw)];
    const { check, checkDraw } = await admit(fixtures);
    expect((await checkDraw(frame(fixtures))).success).toBe(true);
    const withoutClip = frame([
      onePixelAxis("0.7", "1.2", endpoints, 1, draw, false),
    ]);
    expect((await check(withoutClip)).success).toBe(true);
    expect(await checkDraw(withoutClip)).toEqual(failure);
  },
);

it(
  "rejects a binary CLI ceil that disagrees with the one-pixel T48 extent",
  async () => {
    const fixtures = [
      onePixelAxis(
        "0.1",
        "0.6",
        [0x3fb9_9999_9999_999an, 0x3fe3_3333_3333_3334n],
        2,
        {
          window: [0.1, 0, 1.1, 1],
          matrix: [2, 0, 0, -2, -0.2, 2],
          splash: [2, 2],
        },
      ),
    ];
    const { checkDraw } = await admit(fixtures);
    expect(await checkDraw(frame(fixtures))).toEqual(failure);
  },
);

it(
  "rejects missing or shifted clipping and unexpected windows or transforms",
  async () => {
    const fixtures = [rotations];
    const { check, checkDraw } = await admit(fixtures);
    const bytes = frame(fixtures);
    expect((await checkDraw(bytes)).success).toBe(true);
    for (const alter of [
      (record: Buffer) => {
        record.fill(0, 104, 136);
        record.writeUInt8(3, 220);
      },
      (record: Buffer) =>
        record.writeBigUInt64BE(record.readBigUInt64BE(104) + 1n, 104),
      (record: Buffer) => {
        record.writeDoubleBE(-2, 72);
        record.writeDoubleBE(8.5, 88);
        record.writeDoubleBE(4, 168);
      },
      (record: Buffer) =>
        record.writeBigUInt64BE(record.readBigUInt64BE(136) - 1n, 136),
    ]) {
      const altered = Buffer.from(bytes);
      alter(altered.subarray(firstPageOffset, firstPageOffset + pageRecordBytes));
      expect((await check(altered)).success).toBe(true);
      expect(await checkDraw(altered)).toEqual(failure);
    }
  },
);

it(
  "rejects reordered equal-size pages and a wrong zero sign in the final slot",
  async () => {
    const fixtures = [rotations, signedZeroPage];
    const { check, checkDraw } = await admit(fixtures);
    const bytes = frame(fixtures);
    const reordered = Buffer.from(bytes);
    const thirdPageOffset = firstPageOffset + 2 * pageRecordBytes;
    bytes
      .subarray(firstPageOffset, firstPageOffset + pageRecordBytes)
      .copy(reordered, thirdPageOffset);
    bytes
      .subarray(thirdPageOffset, thirdPageOffset + pageRecordBytes)
      .copy(reordered, firstPageOffset);
    reordered.writeUInt16BE(1, firstPageOffset);
    reordered.writeUInt16BE(3, thirdPageOffset);
    expect(await checkDraw(reordered)).toEqual(failure);

    const finalPage = firstPageOffset + 4 * pageRecordBytes + documentRecordBytes;
    const altered = Buffer.from(bytes);
    altered.writeDoubleBE(0, finalPage + 168);
    expect((await check(altered)).success).toBe(true);
    const denied = await checkDraw(altered);
    expect(denied).toEqual(failure);
    expect(Object.isFrozen(denied)).toBe(true);
    expect((await checkDraw(bytes)).success).toBe(true);
  },
);

it(
  "binds profile, original review and cancellation and discards partial facts",
  async () => {
    const fixtures = [rotations, signedZeroPage];
    const controller = new AbortController();
    const { admission, review, checkDraw } = await admit(
      fixtures,
      controller.signal,
    );
    const bytes = frame(fixtures);
    const profileChange = Buffer.from(bytes);
    profileChange[10] ^= 1;
    expect(await checkDraw(profileChange)).toEqual(failure);
    expect(await checkDraw(bytes.subarray(0, bytes.length - 1))).toEqual(failure);
    expect(
      await checkPdfRendererDraw(
        bytes,
        profile,
        admission,
        { ...review },
        controller.signal,
      ),
    ).toEqual(failure);
    const pending = checkDraw(bytes);
    controller.abort();
    expect(await pending).toEqual(failure);
    expect(await checkDraw(bytes)).toEqual(failure);
    expect(bytes).toEqual(frame(fixtures));
    expect(await admission.documents[1].copyBytes()).toEqual(
      new Uint8Array(signedZeroPage.bytes),
    );
  },
);
