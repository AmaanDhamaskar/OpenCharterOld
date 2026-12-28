// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash, createPublicKey, verify } from "node:crypto";
import { types } from "node:util";
import { z } from "zod";
import { snapshotBytes } from "./bytes.ts";
import { readOwnerDecision } from "./owner-decision.ts";

const ed25519SpkiBytes = 44;
const ed25519SignatureBytes = 64;
const ed25519SpkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
const scopeId = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u)
  .refine((value) => value !== "00000000-0000-0000-0000-000000000000");
const provisioningSchema = z.strictObject({
  deploymentId: scopeId,
  companyId: scopeId,
  purpose: z.literal("document-seal"),
  ownerId: z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/u),
  approvalProfile: z.literal("ed25519-software-v1"),
  ownerPublicKeySpkiDer: z.unknown(),
});
const provisioningFields = Object.keys(provisioningSchema.shape);

declare const verifiedOwnerDecision: unique symbol;
const verifiedRecords = new WeakSet<VerifiedOwnerDecision>();
export type VerifiedOwnerDecision = ReturnType<typeof readOwnerDecision> & {
  readonly [verifiedOwnerDecision]: true;
};

/** Accept only immutable records returned by this private verifier. */
export function isVerifiedOwnerDecision(
  record: unknown,
): record is VerifiedOwnerDecision {
  return verifiedRecords.has(record as VerifiedOwnerDecision);
}

type OwnerDecisionVerifier = (
  decisionBytes: unknown,
  signatureBytes: unknown,
) => VerifiedOwnerDecision | null;

function snapshotProvisioning(input: unknown) {
  if (input === null || typeof input !== "object" || types.isProxy(input)) {
    throw new TypeError();
  }
  const prototype: unknown = Object.getPrototypeOf(input);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    Reflect.ownKeys(input).length !== provisioningFields.length
  ) {
    throw new TypeError();
  }

  const snapshot: Record<string, unknown> = Object.create(null);
  for (const field of provisioningFields) {
    const descriptor = Object.getOwnPropertyDescriptor(input, field);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError();
    }
    snapshot[field] = descriptor.value;
  }
  return provisioningSchema.parse(snapshot);
}

/** Bind a private verifier to independently provisioned identity and scope. */
export function createOwnerDecisionVerifier(
  provisioning: unknown,
): OwnerDecisionVerifier | null {
  try {
    const { ownerPublicKeySpkiDer, ...identity } =
      snapshotProvisioning(provisioning);
    const der = snapshotBytes(ownerPublicKeySpkiDer, ed25519SpkiBytes);
    if (
      der.length !== ed25519SpkiBytes ||
      !der.subarray(0, ed25519SpkiPrefix.length).equals(ed25519SpkiPrefix)
    ) {
      return null;
    }

    const key = createPublicKey({ key: der, format: "der", type: "spki" });
    if (
      key.asymmetricKeyType !== "ed25519" ||
      !key.export({ format: "der", type: "spki" }).equals(der)
    ) {
      return null;
    }
    const ownerKeySha256 = createHash("sha256").update(der).digest("hex");

    return (decisionBytes, signatureBytes) => {
      try {
        const record = readOwnerDecision(decisionBytes);
        const signature = snapshotBytes(signatureBytes, ed25519SignatureBytes);
        const { decision } = record;
        if (
          signature.length !== ed25519SignatureBytes ||
          decision.deploymentId !== identity.deploymentId ||
          decision.companyId !== identity.companyId ||
          decision.purpose !== identity.purpose ||
          decision.ownerId !== identity.ownerId ||
          decision.approvalProfile !== identity.approvalProfile ||
          decision.ownerKeySha256 !== ownerKeySha256
        ) {
          return null;
        }
        if (
          !verify(
            null,
            Buffer.from(record.canonicalText, "ascii"),
            key,
            signature,
          )
        ) {
          return null;
        }
        const verified = record as VerifiedOwnerDecision;
        verifiedRecords.add(verified);
        return verified;
      } catch {
        return null;
      }
    };
  } catch {
    return null;
  }
}
