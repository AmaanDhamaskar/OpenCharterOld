// SPDX-License-Identifier: AGPL-3.0-or-later

export const sharedPdfVersion = 2;
export const sharedPdfPayloadLimits = Object.freeze({
  document: 8 * 1024 * 1024,
  "normalized-pdf": 16 * 1024 * 1024,
  "seal-candidate": 16 * 1024 * 1024,
  "final-output": 16 * 1024 * 1024,
});
