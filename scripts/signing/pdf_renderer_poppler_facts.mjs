// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Blob, Buffer } from "node:buffer";
import process from "node:process";
import { checkDocumentGrants } from "../../packages/signing/src/document-grants.ts";
import { checkPdfRendererCoordinates } from "../../packages/signing/src/pdf/renderer-coordinate-replay.ts";
import { checkPdfRendererDraw } from "../../packages/signing/src/pdf/renderer-draw-replay.ts";
import { admitPdfSourceSet } from "../../packages/signing/src/pdf/source-admission.ts";

const objects = [
  [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R 3 0 R] /Count 2 /MediaBox [-.000001 0 12 10] /CropBox [4.25 .25 13 7.25] /Rotate 90 /Resources << >> >>",
    "<< /Type /Page /Parent 2 0 R /CropBox [1.125 2.125 1.5 2.5] /Rotate 0 /Contents 5 0 R >>",
    "<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>",
  ],
  [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R 3 0 R] /Count 2 /MediaBox [-6 -3 18 22] /CropBox [-4.25 -2.125 7.625 3.25] /Rotate 180 /Resources << >> >>",
    "<< /Type /Page /Parent 2 0 R /CropBox [1 -1 5 3] /Rotate 270 /Contents 5 0 R >>",
    "<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>",
  ],
];

function fixturePdf(pages) {
  const content = "q\nQ\n";
  const bodies = [
    ...pages,
    "<< /Length " + content.length + " >>\nstream\n" + content + "\nendstream",
  ];
  let text = "%PDF-1.7\n%\x80\x81\x82\x83\n";
  const offsets = ["0000000000 65535 f "];
  for (const [index, body] of bodies.entries()) {
    offsets.push(String(text.length).padStart(10, "0") + " 00000 n ");
    text += index + 1 + " 0 obj\n" + body + "\nendobj\n";
  }
  return Buffer.from(
    text +
      [
        "xref",
        "0 " + offsets.length,
        ...offsets,
        "trailer",
        "<< /Size " + offsets.length + " /Root 1 0 R >>",
        "startxref",
        String(text.length),
        "%%EOF",
      ].join("\n"),
    "latin1",
  );
}

const setBytes = 43;
const documentBytes = 39;
const pageBytes = 221;
const pagesPerDocument = 2;
const unavailable = { success: false, code: "processing_unavailable" };

function id(index) {
  return "ad209000-0000-4000-8000-" + String(index).padStart(12, "0");
}

async function readFrame(length) {
  const frame = Buffer.alloc(length);
  let offset = 0;
  for await (const chunk of process.stdin) {
    assert(chunk.length <= length - offset);
    chunk.copy(frame, offset);
    offset += chunk.length;
  }
  assert.equal(offset, length);
  return frame;
}

async function qualify(fixtures, profile) {
  const recipientId = id(9);
  const documents = fixtures.map((bytes, slot) => ({
    documentId: id(slot + 1),
    documentVersionId: id(slot + 3),
    byteLength: bytes.length,
    pageCount: pagesPerDocument,
  }));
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
  assert(checked.success);

  const { review } = checked;
  const job = new globalThis.AbortController();
  const { signal } = job;
  const admission = await admitPdfSourceSet(
    { mode: "standard", stage: "input", documents },
    review,
    documents.map(({ documentId, documentVersionId }, slot) => ({
      documentId,
      documentVersionId,
      snapshot: new Blob([fixtures[slot]]),
    })),
    signal,
  );
  assert(admission.success);

  const admittedBytes = [];
  for (const document of admission.documents) {
    admittedBytes.push(Buffer.from(await document.copyBytes()));
  }
  process.stdout.write(Buffer.concat(admittedBytes));
  const frame = await readFrame(
    setBytes +
      admission.documents.length * documentBytes +
      admission.totalPages * pageBytes,
  );
  const compare = (bytes) =>
    checkPdfRendererDraw(bytes, profile, admission, review, signal);
  const accepted = await compare(frame);
  assert(accepted.success);
  assert.deepEqual(
    accepted.documents.map(({ slot, pages }) => [
      slot,
      ...pages.map(
        ({ objectNumber, rotation, pixelWidth, pixelHeight, flags }) => [
          objectNumber,
          rotation,
          pixelWidth,
          pixelHeight,
          flags,
        ],
      ),
    ]),
    [
      [0, [4, 90, 14, 16, 7], [3, 0, 1, 1, 7]],
      [1, [4, 180, 24, 11, 7], [3, 270, 8, 8, 3]],
    ],
  );

  const lateDraw = Buffer.from(frame);
  lateDraw.writeDoubleBE(1, frame.length - pageBytes + 136);
  const coordinates = await checkPdfRendererCoordinates(
    lateDraw,
    profile,
    admission,
    review,
    signal,
  );
  assert(coordinates.success);
  assert.deepEqual(await compare(lateDraw), unavailable);

  const firstPage = setBytes + documentBytes;
  const unclipped = Buffer.from(frame);
  unclipped.fill(0, firstPage + 104, firstPage + 136);
  unclipped[firstPage + 220] = 3;
  assert.deepEqual(await compare(unclipped), unavailable);

  const changed = Buffer.from(frame);
  const secondSlot = firstPage + pagesPerDocument * pageBytes;
  changed[secondSlot + 5] ^= 1;
  assert.deepEqual(await compare(changed), unavailable);
  const crossedProfile = Buffer.from(frame);
  crossedProfile[10] ^= 1;
  assert.deepEqual(await compare(crossedProfile), unavailable);
  assert.deepEqual(await compare(frame.subarray(0, -pageBytes)), unavailable);
  assert.deepEqual(
    await compare(Buffer.concat([frame, frame.subarray(-pageBytes)])),
    unavailable,
  );
  assert.deepEqual(
    await checkPdfRendererDraw(
      frame,
      profile,
      admission,
      { ...review },
      signal,
    ),
    unavailable,
  );
  job.abort();
  assert.deepEqual(await compare(frame), unavailable);
}

try {
  const [profile] = process.argv.slice(2);
  const fixtures = objects.map(fixturePdf);
  assert(process.argv.length === 3);
  if (profile === "--fixtures") {
    process.stdout.write(Buffer.concat(fixtures));
  } else {
    assert(/^[0-9a-f]{64}$/.test(profile));
    await qualify(fixtures, profile);
    process.stdout.write(
      "Poppler ordered facts passed independent draw replay.\n",
    );
  }
} catch {
  process.stderr.write("Poppler synthetic facts verification failed.\n");
  process.exitCode = 1;
}
