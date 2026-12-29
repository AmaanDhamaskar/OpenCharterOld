// SPDX-License-Identifier: AGPL-3.0-or-later

export function freezeDrawingReview(value: unknown, editable?: object) {
  if (value !== null && typeof value === "object" && value !== editable) {
    for (const child of Object.values(value)) {
      freezeDrawingReview(child, editable);
    }
    Object.freeze(value);
  }
}

// The Node platform getter reads this own symbol on both supported CI versions.
export function observeNodeAbortSlot(signal: AbortSignal, onRead: () => void) {
  const slot = Object.getOwnPropertySymbols(signal).find(
    (key) => key.description === "kAborted",
  );
  const original = slot && Object.getOwnPropertyDescriptor(signal, slot);
  if (!slot || !original?.configurable || original.value !== false) {
    throw new Error("Expected a live Node platform signal");
  }
  Object.defineProperty(signal, slot, {
    configurable: true,
    get() {
      onRead();
      return false;
    },
  });
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    Object.defineProperty(signal, slot, original);
  };
}
