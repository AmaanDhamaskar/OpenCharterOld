// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import { envelopePlanLimits } from "../envelope-plan.ts";
import { grantOcfIdMaxLength } from "../grant-signing-coverage.ts";
import { isRecord, readData } from "../review-commitment-projections.ts";
import { pdfProcessingLimits } from "./limits.ts";

const originIdKeys = [
  "transactionId",
  "securityId",
  "issuerId",
  "stakeholderId",
];
const coverageIdKeys = ["issuerId", "stakeholderId"];
const partyIdKeys = ["partyId"];
const { documents } = pdfProcessingLimits;
const { fields, recipients } = envelopePlanLimits;
const grants = documents * recipients;

function record(value: unknown) {
  if (!isRecord(value)) throw new Error("Invalid grant review record.");
  return value;
}

function boundedArray(source: object, key: string, max: number) {
  const value = readData(source, key);
  if (
    types.isProxy(value) ||
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    value.length > max
  ) {
    throw new Error("Invalid grant review collection.");
  }
  return value;
}

function identifierBytes(source: object, keys: readonly string[]) {
  let characters = 0;
  for (const key of keys) {
    const value = readData(source, key);
    if (
      typeof value !== "string" ||
      value.length === 0 ||
      value.length > grantOcfIdMaxLength
    ) {
      throw new Error("Invalid grant review identifier.");
    }
    characters += value.length;
  }
  // An identifier may expand to six characters per code unit in JSON.
  // Allow for UTF-16 strings, UTF-8 hashing and overlapping encodings.
  return 32 * characters;
}

/** Measure private v2 review scratch before T278 snapshots or encodes it. */
export function grantReviewWorkingBytes(
  input: unknown,
  selectedOrigin: unknown,
) {
  const review = record(input);
  const assignments = record(readData(review, "assignment"));
  const reviewed = record(readData(assignments, "review"));
  const plan = record(readData(reviewed, "plan"));
  const link = record(readData(review, "link"));
  const coverage = record(readData(link, "coverage"));

  // Reserve snapshots, parsed rows, indexes and encodings. Artifact frames
  // are borrowed by the commitment check and are hashed without copying.
  const rows =
    boundedArray(review, "artifacts", 2 * documents).length +
    boundedArray(assignments, "assignments", recipients).length +
    boundedArray(assignments, "documents", documents).length +
    boundedArray(assignments, "grants", grants).length +
    boundedArray(assignments, "fields", fields).length +
    boundedArray(reviewed, "reviewedDocuments", documents).length +
    boundedArray(reviewed, "grants", grants).length +
    boundedArray(plan, "documents", documents).length +
    boundedArray(plan, "recipients", recipients).length +
    boundedArray(plan, "fields", fields).length;

  let bytes =
    32_768 +
    4_096 * rows +
    identifierBytes(record(readData(link, "binding")), originIdKeys) +
    identifierBytes(
      record(readData(record(selectedOrigin), "binding")),
      originIdKeys,
    );
  for (const key of ["selected", "authoritative"]) {
    const projection = record(readData(coverage, key));
    const parties = boundedArray(projection, "parties", recipients);
    bytes +=
      identifierBytes(projection, coverageIdKeys) + 4_096 * parties.length;
    for (let index = 0; index < parties.length; index++) {
      bytes += identifierBytes(
        record(readData(parties, String(index))),
        partyIdKeys,
      );
    }
  }
  return bytes;
}
