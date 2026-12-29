// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { types } from "node:util";
import { z } from "zod";

export const maxOriginLength = 512;
export const landingFamily = z.enum(["signer", "viewer"]);
export const time = z.int().nonnegative();

export function closed<Shape extends z.ZodRawShape>(shape: Shape) {
  return z.preprocess((input) => {
    if (input === null || typeof input !== "object" || types.isProxy(input)) {
      return undefined;
    }
    const prototype: unknown = Object.getPrototypeOf(input);
    if (prototype !== null && prototype !== Object.prototype) return undefined;

    const fields: Record<string, unknown> = Object.create(null);
    for (const key of Reflect.ownKeys(input)) {
      if (typeof key !== "string" || !Object.hasOwn(shape, key)) {
        return undefined;
      }
      const field = Object.getOwnPropertyDescriptor(input, key);
      if (
        !field?.enumerable ||
        !Object.hasOwn(field, "value") ||
        field.value === undefined
      ) {
        return undefined;
      }
      fields[key] = field.value;
    }
    return fields;
  }, z.strictObject(shape));
}

export const canonicalOrigin = z
  .string()
  .max(maxOriginLength)
  .refine((value) => {
    if (value.length > maxOriginLength || !value.startsWith("https://")) {
      return false;
    }
    try {
      return new URL(value).origin === value;
    } catch {
      return false;
    }
  });

export const secretBytes = 32;
export const encodedSecret = z
  .string()
  .length(43)
  .refine((value) => {
    if (value.length !== 43) return false;
    const bytes = Buffer.from(value, "base64url");
    return (
      bytes.length === secretBytes && bytes.toString("base64url") === value
    );
  });

export const uuid = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
export const flowId = uuid.regex(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-/,
);
