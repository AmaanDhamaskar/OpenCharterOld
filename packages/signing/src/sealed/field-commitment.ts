// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import type { EnvelopePlan } from "../envelope-plan.ts";
import { validateFieldSubmission } from "../field-submissions.ts";
import { checkFieldPlacements } from "../placement-checks.ts";
import { boundedBytes, recordData } from "./browser-data.ts";
import {
  generatePrivateCommitmentOpening,
  openPrivateCommitmentOpening,
  openPrivateFieldSubmission,
  sealPrivateCommitmentOpening,
  sealPrivateFieldSubmission,
} from "./private-submissions.ts";

const version = 1;
const digestBytes = 32;
const openingBytes = 32;
const secretBytes = 32;
const maxCommitmentBytes = 4 * 1024 * 1024;
const encoder = new TextEncoder();
const domain = encoder.encode(
  "opencharter.signing.sealed-field-submission:1\0",
);

const id = z.string().length(36).pipe(z.guid().toLowerCase());
const scopeSchema = z.strictObject({
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  reviewRevisionNumber: z.int().min(1).max(2_147_483_647),
  recipientId: id,
  assemblerId: id,
});
const resourcesSchema = z.strictObject({
  submissionId: id,
  submissionResourceId: id,
  openingId: id,
  openingResourceId: id,
});
const reviewSchema = scopeSchema.extend({
  mode: z.literal("sealed"),
  reviewCommitment: z.unknown(),
  plan: z.unknown(),
});
const receiptSchema = scopeSchema.extend({
  ...resourcesSchema.shape,
  version: z.literal(version),
  reviewCommitment: z.unknown(),
  digest: z.unknown(),
});
const pairSchema = z.strictObject({
  submission: z.unknown(),
  opening: z.unknown(),
});
const scopeKeys = scopeSchema.keyof().options;
const resourceKeys = resourcesSchema.keyof().options;

type Bytes = Uint8Array<ArrayBuffer>;
type PrivateDraft = Awaited<ReturnType<typeof openPrivateFieldSubmission>>;

function readRecord(input: unknown, keys: number) {
  const snapshot = recordData(input, keys);
  const prototype: unknown = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error("Invalid field commitment data.");
  }
  return snapshot;
}

function readBinding(expectedReview: unknown, expectedResources: unknown) {
  const { mode, reviewCommitment, plan, ...scope } = reviewSchema.parse(
    readRecord(expectedReview, 9),
  );
  const resources = resourcesSchema.parse(readRecord(expectedResources, 4));
  const checked = checkFieldPlacements(plan);
  if (
    !checked.success ||
    checked.plan.purpose !== "signing" ||
    !checked.plan.recipients.some(
      ({ id, role }) => id === scope.recipientId && role === "signer",
    ) ||
    new Set(Object.values(resources)).size !== resourceKeys.length
  ) {
    throw new Error("Invalid field commitment binding.");
  }

  const { companyId, envelopeId, reviewRevisionId, recipientId, assemblerId } =
    scope;
  const common = {
    companyId,
    envelopeId,
    reviewRevisionId,
    revision: scope.reviewRevisionNumber,
    recipientId,
    assemblerId,
    submissionId: resources.submissionId,
  };
  return {
    scope,
    resources,
    plan: checked.plan,
    reviewCommitment: boundedBytes(
      reviewCommitment,
      digestBytes,
      digestBytes,
    ).slice(),
    submissionContext: {
      ...common,
      resourceId: resources.submissionResourceId,
    },
    openingContext: {
      ...common,
      resourceId: resources.openingResourceId,
      openingId: resources.openingId,
    },
    mode,
  };
}

type Binding = ReturnType<typeof readBinding>;

function sameDigest(first: Bytes, second: Bytes) {
  let mismatch = 0;
  for (let index = 0; index < digestBytes; index++) {
    mismatch |= first[index] ^ second[index];
  }
  return mismatch === 0;
}

function readReceipt(input: unknown, binding: Binding): Bytes {
  const receipt = receiptSchema.parse(readRecord(input, 13));
  if (
    scopeKeys.some((key) => receipt[key] !== binding.scope[key]) ||
    resourceKeys.some((key) => receipt[key] !== binding.resources[key]) ||
    !sameDigest(
      boundedBytes(receipt.reviewCommitment, digestBytes, digestBytes),
      binding.reviewCommitment,
    )
  ) {
    throw new Error("Invalid field commitment receipt.");
  }
  return boundedBytes(receipt.digest, digestBytes, digestBytes).slice();
}

function planTuple(plan: EnvelopePlan) {
  const recipients = plan.recipients.map(({ id }) => id).sort();
  const routing =
    plan.routing.kind === "parallel"
      ? ["parallel"]
      : ["serial", plan.routing.recipientIds];
  return [
    plan.documents.map(({ id, pageCount }) => [id, pageCount]),
    recipients,
    routing,
    plan.fields.map(
      ({
        id,
        kind,
        recipientId,
        documentId,
        page,
        rect: { x, y, width, height },
      }) => [id, kind, recipientId, documentId, page, x, y, width, height],
    ),
  ];
}

async function commit(
  binding: Binding,
  draft: PrivateDraft,
  opening: Bytes,
): Promise<Bytes> {
  const { scope, resources, plan, reviewCommitment, mode } = binding;
  const reviewHex = Array.from(reviewCommitment, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const json = JSON.stringify([
    [
      scope.companyId,
      scope.envelopeId,
      scope.reviewRevisionId,
      scope.reviewRevisionNumber,
      mode,
      scope.recipientId,
      scope.assemblerId,
      reviewHex,
      resources.submissionId,
      resources.submissionResourceId,
      resources.openingId,
      resources.openingResourceId,
    ],
    planTuple(plan),
    draft.entries.map(({ fieldId, kind, value }) => [fieldId, kind, value]),
  ]);
  const prefixLength = domain.byteLength + openingBytes;
  const jsonCapacity = maxCommitmentBytes - prefixLength;
  if (json.length > jsonCapacity || opening.byteLength !== openingBytes) {
    throw new Error("Invalid field commitment length.");
  }

  const bytes = new Uint8Array(
    prefixLength + Math.min(json.length * 3, jsonCapacity),
  );
  try {
    bytes.set(domain);
    bytes.set(opening, domain.byteLength);
    const { read, written } = encoder.encodeInto(
      json,
      bytes.subarray(prefixLength),
    );
    if (read !== json.length) {
      throw new Error("Invalid field commitment length.");
    }
    return new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        bytes.subarray(0, prefixLength + written),
      ),
    );
  } finally {
    bytes.fill(0);
  }
}

/** Create a new pair for freshly allocated, immutable resource identities. */
export async function sealFieldCommitment(
  secret: unknown,
  expectedReview: unknown,
  expectedResources: unknown,
  input: unknown,
) {
  let signerSecret: Bytes | undefined;
  let opening: Bytes | undefined;
  try {
    const binding = readBinding(expectedReview, expectedResources);
    const { companyId, envelopeId, reviewRevisionId, recipientId } =
      binding.scope;
    const review = { companyId, envelopeId, reviewRevisionId };
    const checked = validateFieldSubmission(
      { ...review, plan: binding.plan },
      { ...review, recipientId },
      input,
    );
    if (!checked.success) {
      throw new Error("Invalid private field submission.");
    }

    signerSecret = boundedBytes(secret, secretBytes, secretBytes).slice();
    opening = generatePrivateCommitmentOpening();
    const digest = await commit(binding, checked.draft, opening);
    const submission = await sealPrivateFieldSubmission(
      signerSecret,
      binding.submissionContext,
      binding.plan,
      checked.draft,
    );
    const sealedOpening = await sealPrivateCommitmentOpening(
      signerSecret,
      binding.openingContext,
      opening,
    );
    return { version, digest, submission, opening: sealedOpening } as const;
  } catch {
    throw new Error("Unable to protect sealed field commitment.");
  } finally {
    signerSecret?.fill(0);
    opening?.fill(0);
  }
}

/** Verify only against a separately authorized review and authenticated receipt. */
export async function openFieldCommitment(
  secret: unknown,
  expectedReview: unknown,
  expectedResources: unknown,
  receipt: unknown,
  records: unknown,
): Promise<PrivateDraft> {
  let signerSecret: Bytes | undefined;
  let opening: Bytes | undefined;
  try {
    const binding = readBinding(expectedReview, expectedResources);
    const expectedDigest = readReceipt(receipt, binding);
    const pair = pairSchema.parse(readRecord(records, 2));
    signerSecret = boundedBytes(secret, secretBytes, secretBytes).slice();

    // Both T30 calls snapshot caller bytes before yielding. Wait for both so
    // a successful opening is cleared even if the draft failed to open.
    const [submission, opened] = await Promise.allSettled([
      openPrivateFieldSubmission(
        signerSecret,
        binding.submissionContext,
        binding.plan,
        pair.submission,
      ),
      openPrivateCommitmentOpening(
        signerSecret,
        binding.openingContext,
        pair.opening,
      ),
    ]);
    if (opened.status === "fulfilled") {
      opening = opened.value;
    }
    if (
      submission.status !== "fulfilled" ||
      !opening ||
      !sameDigest(
        await commit(binding, submission.value, opening),
        expectedDigest,
      )
    ) {
      throw new Error("Invalid field commitment.");
    }
    return submission.value;
  } catch {
    throw new Error("Unable to verify sealed field commitment.");
  } finally {
    signerSecret?.fill(0);
    opening?.fill(0);
  }
}
