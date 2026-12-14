// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import { z } from "zod";

export const companyKeyBytes = 32;

export const fixedByteViewSchema = z
  .custom<Uint8Array>(types.isUint8Array)
  .transform((value) => {
    const prototype = Uint8Array.prototype;
    // The iterator method checks for detached and out-of-bounds views.
    prototype.values.call(value);

    const buffer = Reflect.get(prototype, "buffer", value) as ArrayBufferLike;
    const offset = Reflect.get(prototype, "byteOffset", value) as number;
    const length = Reflect.get(prototype, "byteLength", value) as number;

    // Capture the native span with an explicit length so backing-buffer growth
    // cannot expand the validated input passed to crypto.
    return new Uint8Array(buffer, offset, length);
  });

export const companyKeySchema = fixedByteViewSchema.refine(
  (value) => value.byteLength === companyKeyBytes,
);
