// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment node

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EnvelopePlan } from "../envelope-plan.ts";
import {
  openFieldCommitment,
  sealFieldCommitment,
} from "./field-commitment.ts";
import { generateSealedSignerSecret } from "./private-submissions.ts";
import {
  encodeSealedSubmissionFrame,
  verifySealedSubmissionFrames,
} from "./submission-storage-frame.ts";

const submissionKind = "private-field-submission";
const openingKind = "private-commitment-opening";
const invalidFrame = /^Invalid sealed submission storage frame\.$/;
const invalidPair = /^Invalid sealed submission storage pair\.$/;

function id(index: number) {
  return "b9700000-0000-4000-8000-" + index.toString().padStart(12, "0");
}

const resources = {
  submissionId: id(1),
  submissionResourceId: id(2),
  openingId: id(3),
  openingResourceId: id(4),
};
const otherResources = {
  submissionId: id(5),
  submissionResourceId: id(6),
  openingId: id(7),
  openingResourceId: id(8),
};
const identities = {
  submissionResourceId: resources.submissionResourceId,
  openingResourceId: resources.openingResourceId,
};
const otherIdentities = {
  submissionResourceId: otherResources.submissionResourceId,
  openingResourceId: otherResources.openingResourceId,
};
const assignments = [id(9), id(10)];
const documentId = id(11);
const plan: EnvelopePlan = {
  purpose: "signing",
  documents: [{ id: documentId, pageCount: 1 }],
  recipients: assignments.map((id) => ({ id, role: "signer" })),
  routing: { kind: "parallel" },
  fields: assignments.map((recipientId, index) => ({
    id: id(20 + index),
    kind: "signature",
    recipientId,
    documentId,
    page: 1,
    rect: { x: index * 200, y: 100, width: 100, height: 100 },
  })),
};
const scope = {
  companyId: id(12),
  envelopeId: id(13),
  reviewRevisionId: id(14),
};
const reviewCommitment = new Uint8Array(32).fill(25);

async function seal(index: number, privateResources: typeof resources) {
  const recipientId = assignments[index];
  const reviewScope = {
    ...scope,
    recipientId,
    reviewRevisionNumber: 5,
    assemblerId: id(15),
  };
  const review = { ...reviewScope, mode: "sealed", reviewCommitment, plan };
  const draft = {
    ...scope,
    recipientId,
    entries: [
      { fieldId: id(20 + index), kind: "signature", value: "Synthetic Signer" },
    ],
  };
  const secret = generateSealedSignerSecret();
  try {
    const { version, digest, submission, opening } = await sealFieldCommitment(
      secret,
      review,
      privateResources,
      draft,
    );
    return {
      secret: secret.slice(),
      review,
      draft,
      records: { submission, opening },
      receipt: {
        ...reviewScope,
        ...privateResources,
        version,
        digest,
        reviewCommitment,
      },
    };
  } finally {
    secret.fill(0);
  }
}

function bytes(hex: string) {
  return Uint8Array.from(Buffer.from(hex, "hex"));
}

const vector = {
  version: 3,
  salt: bytes("000102030405060708090a0b0c0d0e0f"),
  nonce: bytes("101112131415161718191a1b"),
  ciphertext: bytes("fcfd202122232425262728292a2b2c2d2e2f"),
};

// Hand-assembled independently of the codec. The tag is illustrative.
const vectorFrame = bytes(
  "4f43534601030100000012" +
    "000102030405060708090a0b0c0d0e0f" +
    "101112131415161718191a1b" +
    "fcfd202122232425262728292a2b2c2d2e2f",
);
const vectorDigest = createHash("sha256").update(vectorFrame).digest("hex");

function storedFrame(
  resourceId: string,
  kind: typeof submissionKind | typeof openingKind,
  frame: Uint8Array<ArrayBuffer>,
) {
  return { resourceId, kind, frame };
}

function receiptFact({
  resourceId,
  kind,
  frame,
}: ReturnType<typeof storedFrame>) {
  return {
    resourceId,
    kind,
    frameByteLength: frame.length,
    frameSha256: createHash("sha256").update(frame).digest("hex"),
  };
}

async function vectorPair() {
  const opening = { ...vector, ciphertext: new Uint8Array(48).fill(31) };
  const encoded = await encodeSealedSubmissionFrame(opening, openingKind);
  const stored = {
    submission: storedFrame(
      identities.submissionResourceId,
      submissionKind,
      vectorFrame.slice(),
    ),
    opening: storedFrame(
      identities.openingResourceId,
      openingKind,
      encoded.frame,
    ),
  };
  const receipt = {
    submission: receiptFact(stored.submission),
    opening: receiptFact(stored.opening),
  };
  return { opening, stored, receipt };
}

async function pack(
  records: Awaited<ReturnType<typeof seal>>["records"],
  resourceIds: typeof identities,
) {
  const submission = await encodeSealedSubmissionFrame(
    records.submission,
    submissionKind,
  );
  const opening = await encodeSealedSubmissionFrame(
    records.opening,
    openingKind,
  );
  const stored = {
    submission: storedFrame(
      resourceIds.submissionResourceId,
      submissionKind,
      submission.frame,
    ),
    opening: storedFrame(
      resourceIds.openingResourceId,
      openingKind,
      opening.frame,
    ),
  };
  const receipt = {
    submission: receiptFact(stored.submission),
    opening: receiptFact(stored.opening),
  };
  expect(submission.frameSha256).toBe(receipt.submission.frameSha256);
  expect(opening.frameSha256).toBe(receipt.opening.frameSha256);
  return { stored, receipt };
}

function withInheritedField<T extends object>(
  input: T,
  key: keyof T,
  check: (input: unknown) => Promise<unknown>,
) {
  const { [key]: value, ...own } = input;
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, key);
  Object.defineProperty(Object.prototype, key, {
    configurable: true,
    value,
    writable: true,
  });
  try {
    return check({ ...own, unexpected: true });
  } finally {
    // The helpers snapshot their inputs synchronously.
    if (previous) {
      Object.defineProperty(Object.prototype, key, previous);
    } else {
      Reflect.deleteProperty(Object.prototype, key);
    }
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sealed submission storage framing", () => {
  it("returns both exact T96 payloads for browser authentication", async () => {
    const sealed = await seal(0, resources);
    try {
      const { stored, receipt } = await pack(sealed.records, identities);
      const verified = await verifySealedSubmissionFrames(
        stored,
        identities,
        receipt,
      );
      expect(verified).toStrictEqual(sealed.records);
      stored.submission.frame.fill(0);
      stored.opening.frame.fill(0);
      await expect(
        openFieldCommitment(
          sealed.secret,
          sealed.review,
          resources,
          sealed.receipt,
          verified,
        ),
      ).resolves.toEqual(sealed.draft);
    } finally {
      sealed.secret.fill(0);
    }
  });

  it("matches the independent frame and its full SHA-256", async () => {
    await expect(
      encodeSealedSubmissionFrame(vector, submissionKind),
    ).resolves.toEqual({
      frame: vectorFrame,
      frameSha256: vectorDigest,
    });
    const { opening, stored, receipt } = await vectorPair();
    await expect(
      verifySealedSubmissionFrames(stored, identities, receipt),
    ).resolves.toStrictEqual({ submission: vector, opening });
  });

  it("rejects valid records from another signer", async () => {
    const first = await seal(0, resources);
    first.secret.fill(0);
    const second = await seal(1, otherResources);
    second.secret.fill(0);
    const { stored, receipt } = await pack(first.records, identities);
    const replacement = await pack(second.records, otherIdentities);
    await expect(
      verifySealedSubmissionFrames(replacement.stored, identities, receipt),
    ).rejects.toThrow(invalidPair);
    await expect(
      verifySealedSubmissionFrames(
        replacement.stored,
        identities,
        replacement.receipt,
      ),
    ).rejects.toThrow(invalidPair);
    for (const kind of ["submission", "opening"] as const) {
      const substituted = {
        ...stored,
        [kind]: { ...stored[kind], frame: replacement.stored[kind].frame },
      };
      await expect(
        verifySealedSubmissionFrames(substituted, identities, receipt),
      ).rejects.toThrow(invalidPair);
    }
  });

  it("checks each independently committed receipt resource ID", async () => {
    const { stored, receipt } = await vectorPair();
    await expect(
      verifySealedSubmissionFrames(stored, identities, {
        ...receipt,
        submission: {
          ...receipt.submission,
          resourceId: otherIdentities.submissionResourceId,
        },
      }),
    ).rejects.toThrow(invalidPair);
    await expect(
      verifySealedSubmissionFrames(stored, identities, {
        ...receipt,
        opening: {
          ...receipt.opening,
          resourceId: otherIdentities.openingResourceId,
        },
      }),
    ).rejects.toThrow(invalidPair);
  });

  it("requires exact own data fields before hashing", async () => {
    const { stored, receipt } = await vectorPair();
    const digest = vi.spyOn(crypto.subtle, "digest");
    await expect(
      withInheritedField(vector, "version", (payload) =>
        encodeSealedSubmissionFrame(payload, submissionKind),
      ),
    ).rejects.toThrow(invalidFrame);
    await expect(
      withInheritedField(identities, "openingResourceId", (resources) =>
        verifySealedSubmissionFrames(stored, resources, receipt),
      ),
    ).rejects.toThrow(invalidPair);
    await expect(
      withInheritedField(stored, "submission", (pair) =>
        verifySealedSubmissionFrames(pair, identities, receipt),
      ),
    ).rejects.toThrow(invalidPair);
    await expect(
      withInheritedField(receipt, "opening", (facts) =>
        verifySealedSubmissionFrames(stored, identities, facts),
      ),
    ).rejects.toThrow(invalidPair);
    await expect(
      withInheritedField(stored.submission, "frame", (submission) =>
        verifySealedSubmissionFrames(
          { ...stored, submission },
          identities,
          receipt,
        ),
      ),
    ).rejects.toThrow(invalidPair);
    await expect(
      withInheritedField(receipt.opening, "frameSha256", (opening) =>
        verifySealedSubmissionFrames(stored, identities, {
          ...receipt,
          opening,
        }),
      ),
    ).rejects.toThrow(invalidPair);
    expect(digest).not.toHaveBeenCalled();
  });

  it("rejects wrong purposes and invalid frame headers", async () => {
    const { stored, receipt } = await vectorPair();
    const digest = vi.spyOn(crypto.subtle, "digest");
    for (const offset of [0, 4, 5, 6, 10]) {
      const frame = vectorFrame.slice();
      frame[offset] ^= 1;
      const submission = { ...stored.submission, frame };
      const pair = { ...stored, submission };
      const facts = { ...receipt, submission: receiptFact(submission) };
      await expect(
        verifySealedSubmissionFrames(pair, identities, facts),
      ).rejects.toThrow(invalidPair);
    }
    for (const frame of [
      vectorFrame.slice(0, -1),
      Uint8Array.of(...vectorFrame, 0),
    ]) {
      const submission = { ...stored.submission, frame };
      const pair = { ...stored, submission };
      const facts = { ...receipt, submission: receiptFact(submission) };
      await expect(
        verifySealedSubmissionFrames(pair, identities, facts),
      ).rejects.toThrow(invalidPair);
    }
    const crossed = { ...stored.submission, frame: stored.opening.frame };
    await expect(
      verifySealedSubmissionFrames(
        { ...stored, submission: crossed },
        identities,
        { ...receipt, submission: receiptFact(crossed) },
      ),
    ).rejects.toThrow(invalidPair);
    await expect(
      verifySealedSubmissionFrames(stored, identities, {
        ...receipt,
        opening: { ...receipt.opening, kind: submissionKind },
      }),
    ).rejects.toThrow(invalidPair);
    for (const input of [
      { ...vector, version: 1 },
      { ...vector, version: 2 },
      { ...vector, tag: new Uint8Array(16) },
      { ...vector, salt: new Uint8Array(15) },
      { ...vector, nonce: new Uint8Array(13) },
      { ...vector, ciphertext: new Uint8Array(16) },
    ]) {
      await expect(
        encodeSealedSubmissionFrame(input, submissionKind),
      ).rejects.toThrow(invalidFrame);
    }
    await expect(
      encodeSealedSubmissionFrame(vector, openingKind),
    ).rejects.toThrow(invalidFrame);
    expect(digest).not.toHaveBeenCalled();
  });

  it("rejects wrong lengths and late digest mismatches", async () => {
    const { stored, receipt } = await vectorPair();
    await expect(
      verifySealedSubmissionFrames(stored, identities, {
        ...receipt,
        opening: {
          ...receipt.opening,
          frameByteLength: receipt.opening.frameByteLength + 1,
        },
      }),
    ).rejects.toThrow(invalidPair);
    const digest = vi.spyOn(crypto.subtle, "digest");
    const invalidDigest = receipt.opening.frameSha256.replace(/^./, (byte) =>
      byte === "0" ? "1" : "0",
    );
    await expect(
      verifySealedSubmissionFrames(stored, identities, {
        ...receipt,
        opening: { ...receipt.opening, frameSha256: invalidDigest },
      }),
    ).rejects.toThrow(invalidPair);
    expect(digest).toHaveBeenCalledTimes(2);
    stored.opening.frame[stored.opening.frame.length - 1] ^= 1;
    await expect(
      verifySealedSubmissionFrames(stored, identities, receipt),
    ).rejects.toThrow(invalidPair);
  });

  it("checks the exact T30 ceilings before hashing", async () => {
    const ciphertext = new Uint8Array(4 * 1024 * 1024 + 17);
    const { opening, stored, receipt } = await vectorPair();
    const payload = { ...vector, ciphertext: ciphertext.subarray(0, -1) };
    const encoded = await encodeSealedSubmissionFrame(payload, submissionKind);
    expect(encoded.frame.length).toBe(4 * 1024 * 1024 + 55);
    const submission = { ...stored.submission, frame: encoded.frame };
    const pair = { ...stored, submission };
    const facts = { ...receipt, submission: receiptFact(submission) };
    const checked = await verifySealedSubmissionFrames(pair, identities, facts);
    expect(checked.submission.ciphertext.length).toBe(
      payload.ciphertext.length,
    );
    const digest = vi.spyOn(crypto.subtle, "digest");
    const oversized = new Uint8Array(encoded.frame.length + 1);
    await expect(
      encodeSealedSubmissionFrame({ ...vector, ciphertext }, submissionKind),
    ).rejects.toThrow(invalidFrame);
    await expect(
      encodeSealedSubmissionFrame(
        { ...opening, ciphertext: new Uint8Array(49) },
        openingKind,
      ),
    ).rejects.toThrow(invalidFrame);
    await expect(
      verifySealedSubmissionFrames(
        { ...stored, submission: { ...submission, frame: oversized } },
        identities,
        facts,
      ),
    ).rejects.toThrow(invalidPair);
    expect(digest).not.toHaveBeenCalled();
  });

  it("snapshots byte views and receipt facts before yielding", async () => {
    const salt = vector.salt.slice();
    const nonce = vector.nonce.slice();
    const ciphertext = vector.ciphertext.slice();
    const encoding = encodeSealedSubmissionFrame(
      { version: 3, salt, nonce, ciphertext },
      submissionKind,
    );
    salt.fill(0);
    nonce.fill(0);
    ciphertext.fill(0);
    expect((await encoding).frame).toStrictEqual(vectorFrame);

    const { opening, stored, receipt } = await vectorPair();
    const carrier = Uint8Array.of(255, ...stored.opening.frame, 255);
    stored.opening.frame = carrier.subarray(1, -1);
    const decoding = verifySealedSubmissionFrames(stored, identities, receipt);
    stored.submission.frame.fill(0);
    carrier.fill(0);
    receipt.opening.frameSha256 = "0".repeat(64);
    expect(await decoding).toStrictEqual({ submission: vector, opening });
  });

  it("rejects unstable byte views and accessors", async () => {
    const { stored, receipt } = await vectorPair();
    const detached = vectorFrame.slice();
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    const resizableBuffer = Reflect.construct(ArrayBuffer, [
      vectorFrame.length,
      { maxByteLength: 100 },
    ]) as ArrayBuffer;
    const resizable = new Uint8Array(resizableBuffer);
    const shared = new Uint8Array(new SharedArrayBuffer(vectorFrame.length));
    resizable.set(vectorFrame);
    shared.set(vectorFrame);
    for (const frame of [detached, resizable, shared, new Uint16Array(57)]) {
      const submission = { ...stored.submission, frame };
      await expect(
        verifySealedSubmissionFrames(
          { ...stored, submission },
          identities,
          receipt,
        ),
      ).rejects.toThrow(invalidPair);
      await expect(
        encodeSealedSubmissionFrame(
          { ...vector, ciphertext: frame },
          submissionKind,
        ),
      ).rejects.toThrow(invalidFrame);
    }
    const get = vi.fn(() => vector.salt);
    const accessor = Object.defineProperty({ ...vector }, "salt", { get });
    await expect(
      encodeSealedSubmissionFrame(accessor, submissionKind),
    ).rejects.toThrow(invalidFrame);
    expect(get).not.toHaveBeenCalled();
  });
});
