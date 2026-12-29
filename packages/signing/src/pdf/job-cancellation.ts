// SPDX-License-Identifier: AGPL-3.0-or-later

const readAborted = Object.getOwnPropertyDescriptor(
  AbortSignal.prototype,
  "aborted",
)?.get;

/** Read platform cancellation without invoking a caller's signal property. */
export function isPdfJobAborted(signal?: AbortSignal) {
  if (signal === undefined) return false;
  try {
    return readAborted?.call(signal) !== false;
  } catch {
    return true;
  }
}
