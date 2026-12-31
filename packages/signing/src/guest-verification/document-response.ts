// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as same, types } from "node:util";
import { fixedByteViewSchema } from "../byte-views.ts";
import {
  checkDocumentPreviewFrame,
  documentPreviewType,
} from "../guest-browser/document-preview-frame.ts";
import { observeAbort } from "../guest-redemption/contracts.ts";
import { frameOverhead } from "../review-commitment-projections.ts";
import { requireDocument } from "./document-authorization.ts";
import {
  documentArtifactScope,
  documentOutput,
  type DocumentArtifact,
  type DocumentArtifactAdapter,
  type DocumentArtifactLease,
  type DocumentArtifactScope,
  type DocumentGuard,
  type DocumentOutput,
} from "./document-contracts.ts";
import { privacyHeaders } from "./response.ts";

const chunkBytes = 64 * 1024;
const claimedLeases = new WeakSet<DocumentArtifactLease>();
const contentTypes = {
  "rendered-preview": documentPreviewType,
  "normalized-pdf": "application/pdf",
  "sealed-ciphertext": "application/octet-stream",
};

function fixedChunk(candidate: unknown) {
  const bytes = fixedByteViewSchema.parse(candidate);
  requireDocument(!types.isSharedArrayBuffer(bytes.buffer));
  return bytes;
}

export async function stageDocumentOutput(
  adapter: DocumentArtifactAdapter,
  scope: DocumentArtifactScope,
  rendition: DocumentArtifact,
  guard: DocumentGuard,
) {
  let lease: DocumentArtifactLease | undefined;
  let body: Uint8Array<ArrayBuffer> | undefined;
  let complete = false;

  function retire(held: DocumentArtifactLease) {
    return observeAbort(Promise.resolve(held.dispose()), guard.signal);
  }

  async function copyPart(target: Uint8Array, offset: number, bytes: number) {
    requireDocument(lease);
    guard.requireLive();
    const work = lease.read(bytes).then((part) => {
      if (part === undefined) return false;
      const chunk = fixedChunk(part);
      try {
        guard.requireLive();
        requireDocument(
          chunk.byteLength === bytes && offset + bytes <= target.length,
        );
        target.set(chunk, offset);
        return true;
      } finally {
        if (chunk.byteLength <= chunkBytes) chunk.fill(0);
      }
    });
    return observeAbort(work, guard.signal);
  }

  try {
    const scopeCopy = structuredClone(scope);
    const acquired = adapter(scopeCopy, guard).then(async (candidate) => {
      requireDocument(!claimedLeases.has(candidate));
      claimedLeases.add(candidate);
      if (guard.signal.aborted) {
        await retire(candidate);
        requireDocument(false);
      }
      lease = candidate;
      return candidate;
    });
    const held = await observeAbort(acquired, guard.signal);
    guard.requireLive();
    const output = documentOutput.parse(held.output);
    requireDocument(
      same(documentArtifactScope.parse(held.scope), scope) &&
        output.kind === scope.kind &&
        (output.kind !== "normalized-pdf" ||
          output.bytes === rendition.frameBytes - frameOverhead) &&
        (output.kind !== "sealed-ciphertext" ||
          (output.bytes === rendition.frameBytes &&
            output.sha256 === rendition.frameSha256)),
    );

    const bytes = new Uint8Array(output.bytes);
    body = bytes;
    const digest = createHash("sha256");
    for (let offset = 0; offset < output.bytes; offset += chunkBytes) {
      const length = Math.min(chunkBytes, output.bytes - offset);
      requireDocument(await copyPart(bytes, offset, length));
      guard.requireLive();
      digest.update(bytes.subarray(offset, offset + length));
    }
    requireDocument(!(await copyPart(bytes, output.bytes, 1)));
    guard.requireLive();
    requireDocument(digest.digest("hex") === output.sha256);
    if (output.kind === "rendered-preview") {
      requireDocument(checkDocumentPreviewFrame(bytes, rendition.pageCount));
    } else {
      const header =
        output.kind === "normalized-pdf" ? "255044462d" : "4f43534c02";
      requireDocument(
        Buffer.from(bytes.subarray(0, 5)).toString("hex") === header,
      );
    }

    const finished = lease;
    requireDocument(finished);
    lease = undefined;
    await retire(finished);
    guard.requireLive();
    complete = true;
    return { output, body: bytes };
  } finally {
    if (!complete) body?.fill(0);
    if (lease) await retire(lease);
  }
}

/** Hold one checked response until it is consumed, cancelled or revoked. */
export function sendDocumentOutput(
  body: Uint8Array<ArrayBuffer>,
  output: DocumentOutput,
  deadline: number,
  guard: DocumentGuard,
  dispose: () => void,
) {
  const headers = new Headers(privacyHeaders);
  headers.set("Content-Type", contentTypes[output.kind]);
  headers.set("Content-Length", String(output.bytes));
  headers.set(
    "Content-Digest",
    "sha-256=:" + Buffer.from(output.sha256, "hex").toString("base64") + ":",
  );
  headers.set("OpenCharter-Document-Expires", String(deadline));
  if (output.kind === "normalized-pdf") {
    headers.set("Content-Disposition", 'attachment; filename="document.pdf"');
  }

  let activeStream: ReadableStreamDefaultController<Uint8Array> | undefined;
  let offset = 0;
  function stop() {
    guard.signal.removeEventListener("abort", abort);
    activeStream = undefined;
    body.fill(0);
    dispose();
  }
  function abort() {
    activeStream?.error(new Error("Guest document unavailable."));
    stop();
  }

  guard.requireLive();
  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        activeStream = controller;
        guard.signal.addEventListener("abort", abort, { once: true });
      },
      pull(controller) {
        try {
          guard.requireLive();
          const end = Math.min(offset + chunkBytes, body.length);
          controller.enqueue(body.slice(offset, end));
          body.fill(0, offset, end);
          offset = end;
          if (offset === body.length) {
            controller.close();
            stop();
          }
        } catch {
          // requireLive may already have aborted the stream through the signal.
          if (activeStream) abort();
        }
      },
      cancel: stop,
    },
    { highWaterMark: 0 },
  );

  try {
    return new Response(stream, { status: 200, headers });
  } catch {
    stop();
    throw new Error("Guest document unavailable.");
  }
}
