// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { generateCompanyKey } from "./company-keys.ts";
import { selectSigningAddressEvidence } from "./signing-ingress.ts";
import {
  openSigningMetadata,
  sealSigningMetadata,
  type SigningMetadataContext,
} from "./signing-metadata.ts";

const ipv4 = "192.0.2.11";
const ipv6 = "2001:DB8::11";
const longestIp = "2001:0db8:0000:0000:0000:0000:192.168.100.100";
const forgedIp = "198.51.100.21";
const unavailable = {
  purpose: "signing-evidence",
  addressSource: "unavailable",
  ipAddress: null,
};

describe("signing address evidence", () => {
  it.each([
    { family: "IPv4", ipAddress: ipv4 },
    { family: "IPv6", ipAddress: ipv6 },
    { family: "maximum-length IPv6", ipAddress: longestIp },
  ])("keeps the exact $family address for either path", ({ ipAddress }) => {
    expect(selectSigningAddressEvidence("direct", ipAddress)).toEqual({
      purpose: "signing-evidence",
      addressSource: "direct",
      ipAddress,
    });
    expect(
      selectSigningAddressEvidence("authenticated-ingress", [ipAddress]),
    ).toEqual({
      purpose: "signing-evidence",
      addressSource: "trusted-proxy",
      ipAddress,
    });
  });

  it("does not infer transport authority from forwarding or request fields", () => {
    const requestClaims = {
      forwarded: `for=${forgedIp}`,
      "x-forwarded-for": forgedIp,
      addressSource: "trusted-proxy",
      ipAddress: forgedIp,
      ingressAuthenticated: true,
      guestAddress: forgedIp,
      modelAddress: forgedIp,
      analyticsAddress: forgedIp,
    };
    expect(selectSigningAddressEvidence("direct", requestClaims)).toEqual(
      unavailable,
    );
    expect(
      selectSigningAddressEvidence("authenticated-ingress", requestClaims),
    ).toEqual(unavailable);
    expect(selectSigningAddressEvidence("unavailable", [forgedIp])).toEqual(
      unavailable,
    );
    expect(selectSigningAddressEvidence("unavailable", forgedIp)).toEqual(
      unavailable,
    );
  });

  it("requires one distinct field from the ingress and a scalar direct peer", () => {
    for (const fields of [
      [],
      [ipv4, ipv4],
      [ipv4, ipv6],
      [`${ipv4}, ${ipv6}`],
      [`${ipv4},${ipv4}`],
      ipv4,
      { 0: ipv4, length: 1 },
      Array<unknown>(1),
    ]) {
      expect(
        selectSigningAddressEvidence("authenticated-ingress", fields),
      ).toEqual(unavailable);
    }
    expect(selectSigningAddressEvidence("direct", [ipv4])).toEqual(unavailable);
  });

  it("fails closed for missing, malformed and oversized address values", () => {
    expect(longestIp).toHaveLength(45);
    for (const value of [
      undefined,
      null,
      123,
      "",
      "192.000.2.11",
      ` ${ipv4}`,
      `${ipv4}\n`,
      `${ipv4}/24`,
      `${ipv4}:443`,
      `[${ipv6}]`,
      `[${ipv6}]:443`,
      `${ipv6}%device`,
      longestIp + "1",
      "0".repeat(4096),
    ]) {
      expect(selectSigningAddressEvidence("direct", value)).toEqual(
        unavailable,
      );
      expect(
        selectSigningAddressEvidence("authenticated-ingress", [value]),
      ).toEqual(unavailable);
    }
    expect(
      selectSigningAddressEvidence("authenticated-ingress", undefined),
    ).toEqual(unavailable);
  });

  it("ignores accessor and proxy observations without invoking them", () => {
    const read = vi.fn(() => {
      throw new Error("Unexpected property access.");
    });
    const getter = Object.defineProperty([ipv4], "0", { get: read });
    const proxy = new Proxy([ipv4], { get: read });
    const revoked = Proxy.revocable([ipv4], {});
    revoked.revoke();

    for (const fields of [getter, proxy, revoked.proxy]) {
      expect(
        selectSigningAddressEvidence("authenticated-ingress", fields),
      ).toEqual(unavailable);
    }
    expect(read).not.toHaveBeenCalled();
  });

  it.each(["standard", "sealed"] as const)(
    "round-trips selected provenance through private metadata in %s mode",
    (mode) => {
      const companyKey = generateCompanyKey();
      const evidence = [
        selectSigningAddressEvidence("direct", ipv4),
        selectSigningAddressEvidence("authenticated-ingress", [ipv6]),
        selectSigningAddressEvidence("unavailable", [forgedIp]),
      ];
      try {
        for (const metadata of evidence) {
          const context: SigningMetadataContext = {
            companyId: randomUUID(),
            envelopeId: randomUUID(),
            reviewRevisionId: randomUUID(),
            mode,
            assignmentId: randomUUID(),
            resourceId: randomUUID(),
            purpose: "signing-evidence",
          };
          const sealed = sealSigningMetadata(companyKey, context, metadata);
          const persisted: unknown = JSON.parse(JSON.stringify(sealed));
          expect(openSigningMetadata(companyKey, context, persisted)).toEqual(
            metadata,
          );
        }
      } finally {
        companyKey.fill(0);
      }
    },
  );
});
