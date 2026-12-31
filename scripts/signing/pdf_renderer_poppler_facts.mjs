// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Blob, Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import process from "node:process";
import { checkDocumentGrants } from "../../packages/signing/src/document-grants.ts";
import { createPdfInspectorHandoff } from "../../packages/signing/src/pdf/inspector-handoff.ts";
import { checkPdfRendererCoordinates } from "../../packages/signing/src/pdf/renderer-coordinate-replay.ts";
import { checkPdfRendererDraw } from "../../packages/signing/src/pdf/renderer-draw-replay.ts";
import { admitPdfSourceSet } from "../../packages/signing/src/pdf/source-admission.ts";
import {
  active,
  approvedFrame,
  grantFixtures,
  grantPageCounts,
  readGrantContext,
} from "./pdf_renderer_poppler_grant.mjs";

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
    if (chunk.length > length - offset) {
      return null;
    }
    chunk.copy(frame, offset);
    offset += chunk.length;
  }
  return offset === length ? frame : null;
}

async function inspectorFrames(
  admission,
  projection,
  review,
  signal,
  fixtures,
) {
  const handoff = createPdfInspectorHandoff(
    admission,
    projection,
    review,
    signal,
  );
  const records = [];
  let length = 0;
  for (const [slot, snapshot] of fixtures.entries()) {
    const frame = await handoff.nextFrame(slot);
    const descriptor = Buffer.alloc(40);
    descriptor.writeUInt32BE(frame.length);
    descriptor.writeUInt32BE(snapshot.length, 4);
    createHash("sha256").update(snapshot).digest().copy(descriptor, 8);
    length += descriptor.length + frame.length;
    assert(length <= 64 * 1024);
    records.push(descriptor, frame);
  }
  const size = Buffer.alloc(4);
  size.writeUInt32BE(length);
  return Buffer.concat([size, ...records]);
}

async function qualify(fixtures, profile, grant, control, inspected = false) {
  const recipientId = id(9);
  const documents = fixtures.map((bytes, slot) => ({
    documentId: id(slot + 1),
    documentVersionId: id(slot + 3),
    byteLength: bytes.length,
    pageCount: grant ? grantPageCounts[slot] : pagesPerDocument,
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
  const projection = { mode: "standard", stage: "input", documents };
  const admission = await admitPdfSourceSet(
    projection,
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
  if (inspected) {
    admittedBytes.push(
      await inspectorFrames(admission, projection, review, signal, fixtures),
    );
  }
  process.stdout.write(Buffer.concat(admittedBytes));
  const length =
    setBytes +
    admission.documents.length * documentBytes +
    admission.totalPages * pageBytes;
  const frame = await readFrame(length);
  if (grant) {
    const approved = async () => {
      if (!frame || !active(grant)) {
        return null;
      }
      if (control === "late") {
        frame.writeDoubleBE(1, frame.length - pageBytes + 136);
        const coordinates = await checkPdfRendererCoordinates(
          frame,
          profile,
          admission,
          review,
          signal,
        );
        assert(coordinates.success);
      }
      if (control === "cancelled") {
        job.abort();
      }
      const accepted = await checkPdfRendererDraw(
        frame,
        profile,
        admission,
        control === "wrong-review" ? { ...review } : review,
        control === "wrong-signal"
          ? new globalThis.AbortController().signal
          : signal,
      );
      if (!accepted.success || signal.aborted || !active(grant)) {
        return null;
      }
      assert.deepEqual(
        accepted.documents.map(({ pages }) =>
          pages.map(({ rotation, pixelWidth, pixelHeight, flags }) => [
            rotation,
            pixelWidth,
            pixelHeight,
            flags,
          ]),
        ),
        [
          [
            [90, 14, 16, 7],
            [0, 14, 13, 7],
            [0, 1, 1, 7],
          ],
          [
            [180, 24, 11, 7],
            [270, 8, 8, 3],
          ],
        ],
      );
      const exact = approvedFrame(accepted, length);
      assert(exact.equals(frame));
      return Buffer.concat([grant.bytes, exact]);
    };
    const approval = await approved();
    if (!approval) {
      process.exitCode = 2;
      return;
    }
    process.stdout.write(approval);
    return;
  }
  assert(frame);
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
  const [profile, encodedContext, control] = process.argv.slice(2);
  const fixtures = objects.map(fixturePdf);
  if (profile === "--grant-fixtures") {
    assert(process.argv.length === 3);
    process.stdout.write(Buffer.concat(grantFixtures));
  } else if (profile === "--grant" || profile === "--inspected-grant") {
    assert(process.argv.length === 5);
    assert(
      ["accept", "late", "cancelled", "wrong-review", "wrong-signal"].includes(
        control,
      ),
    );
    const context = readGrantContext(encodedContext);
    await qualify(
      grantFixtures,
      context.profile,
      context,
      control,
      profile === "--inspected-grant",
    );
  } else if (profile === "--fixtures") {
    assert(process.argv.length === 3);
    process.stdout.write(Buffer.concat(fixtures));
  } else {
    assert(process.argv.length === 3 && /^[0-9a-f]{64}$/.test(profile));
    await qualify(fixtures, profile);
    process.stdout.write(
      "Poppler ordered facts passed independent draw replay.\n",
    );
  }
} catch {
  process.stderr.write("Poppler synthetic facts verification failed.\n");
  process.exitCode = 1;
}
