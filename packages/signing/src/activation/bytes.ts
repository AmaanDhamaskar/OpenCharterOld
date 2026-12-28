// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { types } from "node:util";

const typedArrayPrototype: object = Object.getPrototypeOf(Uint8Array.prototype);

export function snapshotBytes(input: unknown, limit: number): Buffer {
  if (!types.isUint8Array(input)) {
    throw new TypeError();
  }

  // Use native slots, ignoring view properties, overrides and species.
  const buffer: unknown = Reflect.get(typedArrayPrototype, "buffer", input);
  const length: number = Reflect.get(typedArrayPrototype, "byteLength", input);
  if (types.isSharedArrayBuffer(buffer) || length === 0 || length > limit) {
    throw new RangeError();
  }
  const snapshot = Buffer.alloc(length);
  snapshot.set(input);
  return snapshot;
}
