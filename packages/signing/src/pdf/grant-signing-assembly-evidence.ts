// SPDX-License-Identifier: AGPL-3.0-or-later

import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { grantSealApproval } from "../activation/grant-seal-authority.ts";
import { snapshot } from "../review-commitment-projections.ts";
import { PDF_SEAL_DER_CAPACITY } from "./seal-reservation.ts";
import {
  assemblyId,
  assemblyOperation,
  authorizeAssemblyReply,
  openAssemblyReply,
} from "./standard-signing-assembly-evidence.ts";

const grantOperation = assemblyOperation.extend({
  sendOperationId: assemblyId,
  sealApproval: grantSealApproval,
});

export type GrantAssemblyOperation = z.output<typeof grantOperation>;

const grantRelease = authorizeAssemblyReply.extend({
  operation: grantOperation,
});
const grantIssuance = openAssemblyReply.extend({
  operation: grantOperation,
  issuerOperationId: assemblyId,
});

function grantSnapshot(value: unknown) {
  return snapshot(value, 0, {
    remainingVisits: 512,
    maxRecordLength: Object.keys(grantSealApproval.shape).length,
    stringLimits: new Map([["cmsHex", 2 * PDF_SEAL_DER_CAPACITY]]),
  });
}

export function parseGrantAssemblyOperation(value: unknown) {
  return grantOperation.parse(grantSnapshot(value));
}

export function parseGrantAssemblyRelease(
  value: unknown,
  expected: GrantAssemblyOperation,
) {
  const { operation, ...reply } = grantRelease.parse(grantSnapshot(value));
  if (!isDeepStrictEqual(operation, expected)) throw new TypeError();
  return reply;
}

export function parseGrantAssemblyCommit(
  value: unknown,
  expected: GrantAssemblyOperation,
) {
  const committed = z
    .strictObject({ operation: grantOperation, reply: grantRelease })
    .parse(grantSnapshot(value));
  return {
    operation: committed.operation,
    reply: parseGrantAssemblyRelease(committed.reply, expected),
  };
}

export function parseGrantAssemblyIssuance(
  value: unknown,
  expected: GrantAssemblyOperation,
  issuer: string,
) {
  const { operation, issuerOperationId, ...issued } = grantIssuance.parse(
    grantSnapshot(value),
  );
  if (!isDeepStrictEqual(operation, expected) || issuerOperationId !== issuer) {
    throw new TypeError();
  }
  return issued;
}
