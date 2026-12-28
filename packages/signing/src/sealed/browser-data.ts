// SPDX-License-Identifier: AGPL-3.0-or-later

// Validate only own data properties. Snapshot them before invoking Zod.
export function recordData(
  input: unknown,
  minimum: number,
  maximum = minimum,
): Record<string, unknown> {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    ArrayBuffer.isView(input)
  ) {
    throw new Error("Invalid sealed data.");
  }
  const keys = Reflect.ownKeys(input);
  if (keys.length < minimum || keys.length > maximum) {
    throw new Error("Invalid sealed data.");
  }
  return Object.fromEntries(
    keys.map((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (
        typeof key !== "string" ||
        !descriptor?.enumerable ||
        !Object.hasOwn(descriptor, "value")
      ) {
        throw new Error("Invalid sealed data.");
      }
      return [key, descriptor.value];
    }),
  );
}

export function boundedBytes(
  value: unknown,
  minimum: number,
  maximum: number,
): Uint8Array<ArrayBuffer> {
  const prototype = Uint8Array.prototype;
  if (Reflect.get(prototype, Symbol.toStringTag, value) !== "Uint8Array") {
    throw new Error("Invalid sealed byte view.");
  }
  // Native accessors ignore shadowed properties. The iterator method checks
  // detached and out-of-bounds views before they can be mistaken for empty ones.
  prototype.values.call(value);
  const buffer = Reflect.get(prototype, "buffer", value) as ArrayBuffer;
  Reflect.get(ArrayBuffer.prototype, "byteLength", buffer);
  const offset = Reflect.get(prototype, "byteOffset", value) as number;
  const length = Reflect.get(prototype, "byteLength", value) as number;
  if (length < minimum || length > maximum) {
    throw new Error("Invalid sealed byte view.");
  }
  return new Uint8Array(buffer, offset, length);
}
