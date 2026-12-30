// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import {
  signingAddressSchema,
  type SigningMetadata,
} from "./signing-metadata.ts";

type SigningTransport = "direct" | "authenticated-ingress" | "unavailable";
type SigningAddressEvidence = Extract<
  SigningMetadata,
  { purpose: "signing-evidence" }
>;

function singleIngressAddress(fieldValues: unknown): unknown {
  if (
    types.isProxy(fieldValues) ||
    !Array.isArray(fieldValues) ||
    fieldValues.length !== 1
  ) {
    return undefined;
  }

  // Read only the one own data value without invoking a getter or iterator.
  const field = Object.getOwnPropertyDescriptor(fieldValues, "0");
  return field?.enumerable && Object.hasOwn(field, "value")
    ? field.value
    : undefined;
}

/**
 * The server transport adapter selects the path from independently verified
 * connection state. Supply the socket address for a direct client or the raw
 * field occurrences from the authenticated ingress. A failed or unsupported
 * transport observation uses the unavailable path.
 */
export function selectSigningAddressEvidence(
  transport: SigningTransport,
  observation: unknown,
): SigningAddressEvidence {
  let candidate: unknown;
  if (transport === "direct") {
    candidate = observation;
  } else if (transport === "authenticated-ingress") {
    candidate = singleIngressAddress(observation);
  }

  if (typeof candidate === "string") {
    const address = signingAddressSchema.safeParse(candidate);
    if (address.success) {
      return {
        purpose: "signing-evidence",
        addressSource: transport === "direct" ? "direct" : "trusted-proxy",
        ipAddress: address.data,
      };
    }
  }

  return {
    purpose: "signing-evidence",
    addressSource: "unavailable",
    ipAddress: null,
  };
}
