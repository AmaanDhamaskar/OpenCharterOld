// SPDX-License-Identifier: AGPL-3.0-or-later

const viewPrototype = Uint8Array.prototype;

export function pdfByteLength(input: unknown): number | undefined {
  if (
    !ArrayBuffer.isView(input) ||
    Reflect.get(viewPrototype, Symbol.toStringTag, input) !== "Uint8Array"
  ) {
    return undefined;
  }

  // The intrinsic accessors ignore shadowed properties. Detached and out-of-bounds
  // views report zero length, which is below the minimum allowed length.
  return Reflect.get(viewPrototype, "byteLength", input) as number;
}

export function snapshotPdfBytes(
  input: unknown,
  minimumLength: number,
  maximumLength: number,
): Uint8Array<ArrayBuffer> | undefined {
  const length = pdfByteLength(input);
  if (
    length === undefined ||
    length < minimumLength ||
    length > maximumLength
  ) {
    return undefined;
  }
  const buffer = Reflect.get(viewPrototype, "buffer", input) as ArrayBuffer;
  try {
    // Only ordinary ArrayBuffer storage admits a stable copy. The typed-array
    // constructor copies the exact view without invoking a user-supplied iterator.
    Reflect.get(ArrayBuffer.prototype, "byteLength", buffer);
    return new Uint8Array(input as Uint8Array);
  } catch {
    return undefined;
  }
}
