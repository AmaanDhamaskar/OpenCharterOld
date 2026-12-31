// SPDX-License-Identifier: AGPL-3.0-or-later
/* global window, document, crypto, Blob, URL, btoa */

// Runs only in the original nonce-bearing guest document.
(limits) => {
  const {
    previewBytes,
    previewType,
    standardBytesPerArtifact,
    pagesPerDocument,
    renderSide,
    renderPixels,
  } = limits;
  const pdfType = "application/pdf";
  const attachment = 'attachment; filename="document.pdf"';
  const deny =
    "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'";

  function positiveDecimal(value) {
    const number = Number(value);
    const valid = Number.isSafeInteger(number) && number > 0;
    return valid && String(number) === value ? number : 0;
  }

  function previewPages(bytes) {
    const view = new DataView(bytes.buffer);
    if (
      bytes.length < 8 ||
      view.getUint32(0) !== 0x4f434750 ||
      view.getUint16(4) !== 0x0100
    ) {
      return;
    }

    const count = view.getUint16(6);
    if (count < 1 || count > pagesPerDocument) return;
    const pages = [];
    let offset = 8;
    for (let index = 0; index < count; index++) {
      if (offset + 8 > bytes.length) return;
      const width = view.getUint16(offset);
      const height = view.getUint16(offset + 2);
      const length = view.getUint32(offset + 4);
      offset += 8;
      const pixels = width * height;
      if (
        pixels === 0 ||
        width > renderSide ||
        height > renderSide ||
        pixels > renderPixels ||
        length !== 3 * pixels ||
        offset + length > bytes.length
      ) {
        return;
      }
      pages.push({ width, height, offset });
      offset += length;
    }
    if (offset === bytes.length) return pages;
  }

  async function read(response, target, signal, live, bindExpiry) {
    const preview = target === "/signing/guest/preview";
    const { body, headers } = response;
    const length = positiveDecimal(headers.get("content-length"));
    const expiresAt = positiveDecimal(
      headers.get("opencharter-document-expires"),
    );
    const digest = headers.get("content-digest");
    if (
      !live() ||
      response.status !== 200 ||
      response.redirected ||
      response.url !== window.location.origin + target ||
      headers.get("content-type") !== (preview ? previewType : pdfType) ||
      headers.get("content-disposition") !== (preview ? null : attachment) ||
      headers.get("cache-control") !== "private, no-store" ||
      headers.get("referrer-policy") !== "no-referrer" ||
      headers.get("content-security-policy") !== deny ||
      headers.get("x-content-type-options") !== "nosniff" ||
      headers.has("content-encoding") ||
      headers.has("content-range") ||
      !body ||
      length < (preview ? 19 : 5) ||
      length > (preview ? previewBytes : standardBytesPerArtifact) ||
      !digest ||
      !/^sha-256=:[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=:$/.test(digest) ||
      !expiresAt ||
      !bindExpiry(expiresAt)
    ) {
      void body?.cancel().catch(() => {});
      return;
    }

    const bytes = new Uint8Array(length);
    const reader = body.getReader();
    const cancel = () => {
      bytes.fill(0);
      void reader.cancel().catch(() => {});
    };
    let offset = 0;
    let end = false;
    let accepted = false;
    signal.addEventListener("abort", cancel, { once: true });
    try {
      while (live()) {
        const { done, value } = await reader.read();
        end = done;
        if (done) break;
        try {
          if (!live() || offset + value.length > length) return;
          bytes.set(value, offset);
          offset += value.length;
        } finally {
          value.fill(0);
        }
      }
      if (!end || offset !== length || !live()) return;
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const measured = "sha-256=:" + btoa(String.fromCharCode(...hash)) + ":";
      if (!live() || measured !== digest) return;

      const pages = preview ? previewPages(bytes) : null;
      if (
        preview
          ? !pages
          : String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-"
      ) {
        return;
      }
      if (!live()) return;
      accepted = true;
      return { bytes, pages };
    } finally {
      signal.removeEventListener("abort", cancel);
      if (!accepted) bytes.fill(0);
      if (!end) void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  function paint(canvas, bytes, { width, height, offset }) {
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: false });
    const image = context.createImageData(width, height);
    for (let index = 0; index < image.data.length; index += 4) {
      image.data[index] = bytes[offset++];
      image.data[index + 1] = bytes[offset++];
      image.data[index + 2] = bytes[offset++];
      image.data[index + 3] = 255;
    }
    try {
      context.putImageData(image, 0, 0);
    } finally {
      image.data.fill(0);
    }
  }

  function prepareSave(bytes) {
    const link = document.createElement("a");
    let url = URL.createObjectURL(new Blob([bytes], { type: pdfType }));
    const revoke = () => {
      if (!url) return;
      link.removeAttribute("href");
      URL.revokeObjectURL(url);
      url = undefined;
    };
    try {
      link.href = url;
      link.download = "document.pdf";
      link.referrerPolicy = "no-referrer";
    } catch (error) {
      revoke();
      throw error;
    }
    return {
      dispatch() {
        link.click();
        // Let the browser take the download in this task, then retire the URL.
        link.removeAttribute("href");
        window.setTimeout(revoke, 0);
      },
      revoke,
    };
  }

  return { read, paint, prepareSave };
};
