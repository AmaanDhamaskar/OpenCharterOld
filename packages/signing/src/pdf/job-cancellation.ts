// SPDX-License-Identifier: AGPL-3.0-or-later

const readAborted = Object.getOwnPropertyDescriptor(
  AbortSignal.prototype,
  "aborted",
)?.get;
const abort = AbortController.prototype.abort;

type DrawingCancellation = Readonly<{
  signal: AbortSignal;
  workSignal: AbortSignal;
  renderSignal: AbortSignal;
  isRevoked: () => boolean;
  claim: (cleanup: () => void) => boolean;
  revoke: () => void;
}>;

const drawingJobs = new WeakMap<object, DrawingCancellation>();

/** Create the cancellation owner before normalizing or reopening the PDF set. */
export function createPdfDrawingCancellation() {
  const controller = new AbortController();
  const work = new AbortController();
  const renderer = new AbortController();
  const { signal } = controller;
  let revoked = false;
  let cleanup: (() => void) | undefined;

  function revoke() {
    if (revoked) return;
    revoked = true;
    cleanup?.();
    cleanup = undefined;
    abort.call(work);
    abort.call(renderer);
    try {
      abort.call(controller);
    } catch {
      // Public signal dispatch cannot prevent revocation or owned cleanup.
    }
  }

  drawingJobs.set(
    signal,
    Object.freeze({
      signal,
      workSignal: work.signal,
      renderSignal: renderer.signal,
      isRevoked: () => revoked,
      claim(clear: () => void) {
        if (revoked || cleanup) return false;
        cleanup = clear;
        return true;
      },
      revoke,
    }),
  );
  return Object.freeze({ signal, revoke });
}

export function readPdfDrawingCancellation(signal: unknown) {
  return signal !== null && typeof signal === "object"
    ? drawingJobs.get(signal)
    : undefined;
}

/** Owned jobs use only the owner's state. Unowned signals use the platform. */
export function isPdfJobAborted(signal?: AbortSignal) {
  if (signal === undefined) return false;
  const owner = drawingJobs.get(signal);
  if (owner) return owner.isRevoked();
  try {
    return readAborted?.call(signal) !== false;
  } catch {
    return true;
  }
}
