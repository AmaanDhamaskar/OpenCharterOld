// SPDX-License-Identifier: AGPL-3.0-or-later

import { pdfProcessingLimits } from "../pdf/limits.ts";

export const documentPreviewType = "application/vnd.opencharter.guest-preview";
export const documentPreviewBytes = 25 * 1024 * 1024;

/** Check OCGP v1, a fixed-width framing of opaque RGB8 pages in review order. */
export function checkDocumentPreviewFrame(
  input: Uint8Array,
  expectedPages: number,
) {
  if (input.byteLength < 8 || input.byteLength > documentPreviewBytes) {
    return false;
  }
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const pages = view.getUint16(6);
  if (
    view.getUint32(0) !== 0x4f434750 ||
    view.getUint16(4) !== 0x0100 ||
    pages !== expectedPages ||
    pages < 1 ||
    pages > pdfProcessingLimits.pagesPerDocument
  ) {
    return false;
  }

  let offset = 8;
  for (let index = 0; index < pages; index += 1) {
    if (offset + 8 > view.byteLength) return false;
    const width = view.getUint16(offset);
    const height = view.getUint16(offset + 2);
    const bytes = view.getUint32(offset + 4);
    const pixels = width * height;
    if (
      pixels === 0 ||
      width > pdfProcessingLimits.renderSide ||
      height > pdfProcessingLimits.renderSide ||
      pixels > pdfProcessingLimits.renderPixels ||
      bytes !== 3 * pixels ||
      offset + 8 + bytes > view.byteLength
    ) {
      return false;
    }
    offset += 8 + bytes;
  }
  return offset === view.byteLength;
}
