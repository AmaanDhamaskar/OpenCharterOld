// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { types } from "node:util";
import { z } from "zod";
import { envelopePlanLimits } from "../envelope-plan.ts";
import { canonicalOrigin, closed, time } from "../guest-browser/contracts.ts";
import { loadGuestLandingProofs } from "../guest-browser/landing-proof.ts";
import { maxGuestMetadataBytes } from "../guest-browser/request-admission.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import {
  documentPreviewBytes,
  documentPreviewType,
} from "../guest-browser/document-preview-frame.ts";

const client = readFileSync(new URL("./client.js", import.meta.url), "utf8");
const notice = readFileSync(new URL("./notice.js", import.meta.url), "utf8");
const documents = readFileSync(
  new URL("./document.js", import.meta.url),
  "utf8",
);
const editor = readFileSync(
  new URL("./field-editor.js", import.meta.url),
  "utf8",
);
const styles = readFileSync(new URL("./shell.css", import.meta.url), "utf8");
const shellLifetime = 5 * 60 * 1000;
const unavailable =
  "We couldn't continue. Check your message or ask the sender for a new link.";
const privacy = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
const deny =
  "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'";
const observation = closed({
  method: z.enum(["GET", "HEAD"]),
  origin: canonicalOrigin,
  authority: z.string().max(512),
  target: z.enum(["/s", "/v"]),
  redirected: z.literal(false),
});

/** Render only after authenticating the ingress hop and preserving the raw target. */
export function loadGuestShell(config: unknown, draftAsset?: string) {
  const proofs = loadGuestLandingProofs(config);
  // A trusted, packaged expression that uses createGuestDraftReview with the
  // qualified local adapter. It is selected by the broker at startup.
  if (draftAsset && /<\/script/i.test(draftAsset)) {
    throw new Error("Invalid guest draft asset.");
  }

  return function render(input: unknown, now: number) {
    // Preserve HEAD semantics even when other observation fields are rejected.
    const head =
      input !== null &&
      typeof input === "object" &&
      !types.isProxy(input) &&
      Object.getOwnPropertyDescriptor(input, "method")?.value === "HEAD";
    const request = observation.safeParse(input);
    const expiresAt = now + shellLifetime;
    if (
      !request.success ||
      request.data.origin !== proofs.origin ||
      request.data.authority !== proofs.authority ||
      !time.safeParse(now).success ||
      !time.safeParse(expiresAt).success
    ) {
      return new Response(head ? null : unavailable, {
        status: 400,
        headers: {
          ...privacy,
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Security-Policy": deny,
        },
      });
    }

    const { target } = request.data;
    const nonce = randomBytes(32).toString("base64");
    const headers = {
      ...privacy,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": [
        deny,
        `script-src 'nonce-${nonce}'`,
        `style-src 'nonce-${nonce}'`,
        "connect-src 'self'",
        "img-src data:",
        "frame-src 'none'",
        "worker-src 'none'",
        "form-action 'none'",
      ].join("; "),
    };
    if (head) return new Response(null, { headers });

    const family = target === "/s" ? "signer" : "viewer";
    const proof = proofs.issue({ family, expiresAt, now });
    const args = JSON.stringify([
      target,
      family,
      proof,
      expiresAt,
      now,
      {
        documents: pdfProcessingLimits.documents,
        standardBytesPerArtifact: pdfProcessingLimits.standardBytesPerArtifact,
        pagesPerDocument: pdfProcessingLimits.pagesPerDocument,
        pagesPerSet: pdfProcessingLimits.pagesPerSet,
        renderSide: pdfProcessingLimits.renderSide,
        renderPixels: pdfProcessingLimits.renderPixels,
        previewBytes: documentPreviewBytes,
        previewType: documentPreviewType,
        fields: envelopePlanLimits.fields,
        pageUnits: envelopePlanLimits.pageUnits,
        metadataBytes: maxGuestMetadataBytes,
      },
    ]);

    const draftLoader =
      family === "signer" && draftAsset ? `() => (${draftAsset})` : "undefined";
    // The script combines a fixed local asset with closed T154 output.
    return new Response(
      `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<script nonce="${nonce}">(() => { const launch = ${client}const createNotice = ${notice}const createDocuments = ${documents}const createFieldEditor = ${editor}launch(...${args}, createNotice, createDocuments, createFieldEditor, ${draftLoader}); })();</script>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Guest access</title>
<link rel="icon" href="data:,">
<style nonce="${nonce}">${styles}</style>
</head>
<body>
<main>
  <p class="wordmark">OpenCharter</p>
  <section aria-labelledby="title">
    <h1 id="title" tabindex="-1">Verify your access</h1>
    <p id="request-instructions">Request a verification code using the link from your message.</p>
    <div id="code-entry" hidden>
      <label for="verification-code">Verification code</label>
      <input id="verification-code" type="text" inputmode="numeric" autocomplete="off"
        autocapitalize="off" spellcheck="false" aria-describedby="code-hint" disabled>
      <p id="code-hint">Enter the eight digits from your message.</p>
    </div>
    <div id="access-notice" hidden></div>
    <button type="button" disabled>Send verification code</button>
    <p id="status" role="status" aria-atomic="true" tabindex="-1"></p>
    <button id="exit-action" type="button" hidden disabled>Exit guest access</button>
    <div id="document-view" hidden></div>
    <div id="field-editor" hidden></div>
    <div id="draft-review" hidden></div>
    <noscript><p>${unavailable}</p></noscript>
  </section>
</main>
</body>
</html>`,
      { headers },
    );
  };
}
