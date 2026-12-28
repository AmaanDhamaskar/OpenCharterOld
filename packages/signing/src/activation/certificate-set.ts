// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { types } from "node:util";
import { snapshotBytes } from "./bytes.ts";

export const certificateSetProfile = Object.freeze({
  domain: "opencharter:document-seal:certificate-set:v1\0",
  maxCertificates: 8,
  maxDerBytes: 64 * 1024,
});

/** Commit to the exact DER bytes of the complete, already ordered public path. */
export function certificateSetSha256(input: unknown): string {
  try {
    if (!Array.isArray(input) || types.isProxy(input)) {
      throw new TypeError();
    }
    const { domain, maxCertificates, maxDerBytes } = certificateSetProfile;
    const count = input.length;
    if (
      count < 1 ||
      count > maxCertificates ||
      Reflect.ownKeys(input).length !== count + 1
    ) {
      throw new RangeError();
    }
    const certificates: Buffer[] = [];
    let remaining = maxDerBytes;
    for (let index = 0; index < count; index++) {
      const entry = Object.getOwnPropertyDescriptor(input, index);
      if (!entry?.enumerable) {
        throw new TypeError();
      }
      const certificate = snapshotBytes(entry.value, remaining);
      if (certificates.some((other) => other.equals(certificate))) {
        throw new TypeError();
      }
      certificates.push(certificate);
      remaining -= certificate.length;
    }

    const hash = createHash("sha256")
      .update(domain, "ascii")
      .update(Buffer.from([count]));
    const length = Buffer.alloc(4);
    for (const certificate of certificates) {
      length.writeUInt32BE(certificate.length);
      hash.update(length).update(certificate);
    }
    return hash.digest("hex");
  } catch {
    throw new Error("Invalid certificate set.");
  }
}
