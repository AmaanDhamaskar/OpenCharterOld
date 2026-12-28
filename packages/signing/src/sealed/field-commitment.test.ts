// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createCipheriv, createHash, hkdfSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EnvelopePlan } from "../envelope-plan.ts";
import { checkFieldPlacements } from "../placement-checks.ts";
import {
  openFieldCommitment,
  sealFieldCommitment,
} from "./field-commitment.ts";
import {
  generatePrivateCommitmentOpening,
  generateSealedSignerSecret,
  openPrivateCommitmentOpening,
  sealPrivateCommitmentOpening,
  sealPrivateFieldSubmission,
} from "./private-submissions.ts";

function id(index: number) {
  return "b9600000-0000-4000-8000-" + index.toString().padStart(12, "0");
}

function fixtureBytes(length: number, start: number) {
  return Uint8Array.from({ length }, (_, index) => start + index);
}

const assignment = {
  companyId: id(1),
  envelopeId: id(2),
  reviewRevisionId: id(3),
  recipientId: id(4),
};
const scope = { ...assignment, reviewRevisionNumber: 19, assemblerId: id(5) };
const resources = {
  submissionId: id(6),
  submissionResourceId: id(7),
  openingId: id(8),
  openingResourceId: id(9),
};
const documents = [id(10), id(11)];
const plan: EnvelopePlan = {
  purpose: "signing",
  documents: documents.map((id) => ({ id, pageCount: 2 })),
  recipients: [{ id: assignment.recipientId, role: "signer" }],
  routing: { kind: "parallel" },
  fields: (["signature", "initials", "date", "text", "checkbox"] as const).map(
    (kind, index) => ({
      id: id(20 + index),
      kind,
      recipientId: assignment.recipientId,
      documentId: documents[index % 2],
      page: 2,
      rect: { x: index * 100, y: 100, width: 100, height: 100 },
    }),
  ),
};
const draft = {
  ...assignment,
  entries: [
    { fieldId: id(20), kind: "signature", value: " Synthetic Signer " },
    { fieldId: id(21), kind: "initials", value: "SS" },
    { fieldId: id(22), kind: "date", value: "2000-02-29" },
    { fieldId: id(23), kind: "text", value: ' café e\u0301 "value" \\ ' },
    { fieldId: id(24), kind: "checkbox", value: false },
  ],
};
const review = {
  ...scope,
  mode: "sealed",
  reviewCommitment: fixtureBytes(32, 144),
  plan,
};
const submissionScope = {
  ...assignment,
  revision: 19,
  assemblerId: id(5),
  submissionId: id(6),
  resourceId: id(7),
};
const openingScope = {
  ...submissionScope,
  resourceId: id(9),
  openingId: id(8),
};

const openFailure = new Error("Unable to verify sealed field commitment.");
const sealFailure = new Error("Unable to protect sealed field commitment.");

let secret: Uint8Array<ArrayBuffer>;

beforeEach(() => {
  secret = generateSealedSignerSecret();
});

afterEach(() => {
  secret.fill(0);
  vi.restoreAllMocks();
});

async function seal() {
  const { version, digest, submission, opening } = await sealFieldCommitment(
    secret,
    review,
    resources,
    draft,
  );
  return {
    receipt: {
      ...scope,
      ...resources,
      version,
      reviewCommitment: review.reviewCommitment.slice(),
      digest,
    },
    pair: { submission, opening },
  };
}

function referencePayload(
  signerSecret: Uint8Array,
  binding: string,
  salt: Uint8Array,
  nonce: Uint8Array,
  plaintext: Uint8Array,
) {
  const key = new Uint8Array(
    hkdfSync(
      "sha256",
      signerSecret,
      salt,
      "opencharter:sealed-private:kdf:3:" + binding,
      32,
    ),
  );
  try {
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(
      Buffer.from("opencharter:sealed-private:payload:3:" + binding),
    );
    const ciphertext = Buffer.concat([
      cipher.update(plaintext),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    return { version: 3, salt, nonce, ciphertext: Uint8Array.from(ciphertext) };
  } finally {
    key.fill(0);
  }
}

describe("sealed field commitments", () => {
  it("opens checked marks and uses fresh openings", async () => {
    const first = await seal();
    const assemblerSecret = secret.slice();
    try {
      await expect(
        openFieldCommitment(
          assemblerSecret,
          structuredClone(review),
          structuredClone(resources),
          structuredClone(first.receipt),
          structuredClone(first.pair),
        ),
      ).resolves.toEqual(draft);
    } finally {
      assemblerSecret.fill(0);
    }

    const checked = await openFieldCommitment(
      secret,
      review,
      resources,
      first.receipt,
      first.pair,
    );
    expect(checked).toEqual(draft);
    expect(Object.isFrozen(checked)).toBe(true);
    expect(Object.isFrozen(checked.entries)).toBe(true);

    const second = await sealFieldCommitment(
      secret,
      review,
      {
        submissionId: id(30),
        submissionResourceId: id(31),
        openingId: id(32),
        openingResourceId: id(33),
      },
      draft,
    );
    expect(second.digest).not.toEqual(first.receipt.digest);
    const originalOpening = await openPrivateCommitmentOpening(
      secret,
      openingScope,
      first.pair.opening,
    );
    let nextOpening: Uint8Array | undefined;
    try {
      nextOpening = await openPrivateCommitmentOpening(
        secret,
        {
          ...openingScope,
          submissionId: id(30),
          resourceId: id(33),
          openingId: id(32),
        },
        second.opening,
      );
      expect(nextOpening).not.toEqual(originalOpening);
    } finally {
      originalOpening.fill(0);
      nextOpening?.fill(0);
    }
  });

  it("binds both serial signers to their order and assignment", async () => {
    const secondRecipientId = id(40);
    const secondField = {
      ...plan.fields[0],
      id: id(41),
      recipientId: secondRecipientId,
      rect: { ...plan.fields[0].rect, y: 300 },
    };
    const serialPlan: EnvelopePlan = {
      ...plan,
      recipients: [
        ...plan.recipients,
        { id: secondRecipientId, role: "signer" },
      ],
      routing: {
        kind: "serial",
        recipientIds: [assignment.recipientId, secondRecipientId],
      },
      fields: [...plan.fields, secondField],
    };
    const reversedPlan: EnvelopePlan = {
      ...serialPlan,
      routing: {
        kind: "serial",
        recipientIds: [secondRecipientId, assignment.recipientId],
      },
    };
    expect(checkFieldPlacements(reversedPlan).success).toBe(true);

    const secondSecret = generateSealedSignerSecret();
    try {
      for (const signer of [
        { secret, draft, resources, otherRecipientId: secondRecipientId },
        {
          secret: secondSecret,
          draft: {
            ...draft,
            recipientId: secondRecipientId,
            entries: [
              {
                fieldId: secondField.id,
                kind: "signature",
                value: "Second Synthetic Signer",
              },
            ],
          },
          resources: {
            submissionId: id(42),
            submissionResourceId: id(43),
            openingId: id(44),
            openingResourceId: id(45),
          },
          otherRecipientId: assignment.recipientId,
        },
      ]) {
        const signerScope = { ...scope, recipientId: signer.draft.recipientId };
        const signerReview = { ...review, ...signerScope, plan: serialPlan };
        const { version, digest, submission, opening } =
          await sealFieldCommitment(
            signer.secret,
            signerReview,
            signer.resources,
            signer.draft,
          );
        const receipt = {
          ...signerScope,
          ...signer.resources,
          version,
          reviewCommitment: review.reviewCommitment.slice(),
          digest,
        };
        const pair = { submission, opening };

        await expect(
          openFieldCommitment(
            signer.secret,
            signerReview,
            signer.resources,
            receipt,
            pair,
          ),
        ).resolves.toEqual(signer.draft);
        await expect(
          openFieldCommitment(
            signer.secret,
            { ...signerReview, plan: reversedPlan },
            signer.resources,
            receipt,
            pair,
          ),
        ).rejects.toEqual(openFailure);
        await expect(
          openFieldCommitment(
            signer.secret,
            { ...signerReview, recipientId: signer.otherRecipientId },
            signer.resources,
            receipt,
            pair,
          ),
        ).rejects.toEqual(openFailure);
      }
    } finally {
      secondSecret.fill(0);
    }
  });

  it("matches independent fixed commitment and profile 3 vectors", async () => {
    secret.fill(0);
    secret = fixtureBytes(32, 16);
    const opening = fixtureBytes(32, 48);
    const submissionSalt = fixtureBytes(16, 80);
    const submissionNonce = fixtureBytes(12, 96);
    const openingSalt = fixtureBytes(16, 112);
    const openingNonce = fixtureBytes(12, 128);
    const random = [
      opening,
      submissionSalt,
      submissionNonce,
      openingSalt,
      openingNonce,
    ];
    const returned: Uint8Array[] = [];
    vi.spyOn(crypto, "getRandomValues").mockImplementation((output) => {
      const expected = random.shift();
      if (!(output instanceof Uint8Array) || !expected) {
        throw new Error("Unexpected random request.");
      }
      expect(output.byteLength).toBe(expected.byteLength);
      output.set(expected);
      returned.push(output);
      return output;
    });

    const nativeDigest = crypto.subtle.digest.bind(crypto.subtle);
    let digestInput: Parameters<typeof nativeDigest>[1] | undefined;
    vi.spyOn(crypto.subtle, "digest").mockImplementation((algorithm, input) => {
      digestInput = input;
      return nativeDigest(algorithm, input);
    });

    const plaintext = Buffer.from(JSON.stringify(draft));
    try {
      const actual = await sealFieldCommitment(secret, review, resources, {
        ...draft,
        entries: draft.entries.slice().reverse(),
      });

      const expectedJson = JSON.stringify([
        [
          id(1),
          id(2),
          id(3),
          19,
          "sealed",
          id(4),
          id(5),
          Buffer.from(fixtureBytes(32, 144)).toString("hex"),
          id(6),
          id(7),
          id(8),
          id(9),
        ],
        [
          [
            [id(10), 2],
            [id(11), 2],
          ],
          [id(4)],
          ["parallel"],
          [
            [id(20), "signature", id(4), id(10), 2, 0, 100, 100, 100],
            [id(21), "initials", id(4), id(11), 2, 100, 100, 100, 100],
            [id(22), "date", id(4), id(10), 2, 200, 100, 100, 100],
            [id(23), "text", id(4), id(11), 2, 300, 100, 100, 100],
            [id(24), "checkbox", id(4), id(10), 2, 400, 100, 100, 100],
          ],
        ],
        [
          [id(20), "signature", " Synthetic Signer "],
          [id(21), "initials", "SS"],
          [id(22), "date", "2000-02-29"],
          [id(23), "text", ' café e\u0301 "value" \\ '],
          [id(24), "checkbox", false],
        ],
      ]);
      const digest = createHash("sha256")
        .update("opencharter.signing.sealed-field-submission:1\0")
        .update(opening)
        .update(expectedJson)
        .digest();
      const base = [id(1), id(2), 19, id(3), id(4), id(5), id(6)].join(":");
      const submission = referencePayload(
        secret,
        base + ":private-field-submission:" + id(7),
        submissionSalt,
        submissionNonce,
        plaintext,
      );
      const sealedOpening = referencePayload(
        secret,
        base + ":private-commitment-opening:" + id(9) + ":" + id(8),
        openingSalt,
        openingNonce,
        opening,
      );
      expect(actual).toEqual({
        version: 1,
        digest: Uint8Array.from(digest),
        submission,
        opening: sealedOpening,
      });
      expect(random).toHaveLength(0);
      expect(returned[0]).toEqual(new Uint8Array(32));
      expect(digestInput).toEqual(
        new Uint8Array(
          Buffer.byteLength("opencharter.signing.sealed-field-submission:1\0") +
            32 +
            Buffer.byteLength(expectedJson),
        ),
      );
      await expect(
        openFieldCommitment(
          secret,
          review,
          resources,
          {
            ...scope,
            ...resources,
            version: 1,
            reviewCommitment: review.reviewCommitment,
            digest: Uint8Array.from(digest),
          },
          { submission, opening: sealedOpening },
        ),
      ).resolves.toEqual(draft);
    } finally {
      opening.fill(0);
      plaintext.fill(0);
    }
  });

  it("rejects authentic replacements of either hidden plaintext", async () => {
    const { receipt, pair } = await seal();
    const alternate = {
      ...draft,
      entries: draft.entries.map((entry) =>
        entry.kind === "checkbox" ? { ...entry, value: true } : entry,
      ),
    };
    const changed = await sealPrivateFieldSubmission(
      secret,
      submissionScope,
      plan,
      alternate,
    );
    const wrongOpening = generatePrivateCommitmentOpening();
    try {
      const alteredOpening = await sealPrivateCommitmentOpening(
        secret,
        openingScope,
        wrongOpening,
      );
      for (const records of [
        { ...pair, submission: changed },
        { ...pair, opening: alteredOpening },
        { submission: pair.opening, opening: pair.submission },
      ]) {
        await expect(
          openFieldCommitment(secret, review, resources, receipt, records),
        ).rejects.toEqual(openFailure);
      }
    } finally {
      wrongOpening.fill(0);
    }
  });

  it("checks the independent receipt and exact reviewed plan", async () => {
    const { receipt, pair } = await seal();
    for (const key of Object.keys(scope) as (keyof typeof scope)[]) {
      const value = key === "reviewRevisionNumber" ? 20 : id(35);
      await expect(
        openFieldCommitment(
          secret,
          { ...review, [key]: value },
          resources,
          receipt,
          pair,
        ),
      ).rejects.toEqual(openFailure);
    }
    for (const key of Object.keys(resources) as (keyof typeof resources)[]) {
      await expect(
        openFieldCommitment(
          secret,
          review,
          { ...resources, [key]: id(35) },
          receipt,
          pair,
        ),
      ).rejects.toEqual(openFailure);
    }

    const otherDigest = fixtureBytes(32, 176);
    await expect(
      openFieldCommitment(
        secret,
        { ...review, reviewCommitment: otherDigest },
        resources,
        { ...receipt, reviewCommitment: otherDigest },
        pair,
      ),
    ).rejects.toEqual(openFailure);

    const moved = structuredClone(plan);
    moved.fields[0].rect.y = 400;
    await expect(
      openFieldCommitment(
        secret,
        { ...review, plan: moved },
        resources,
        receipt,
        pair,
      ),
    ).rejects.toEqual(openFailure);

    for (const changed of [
      { ...receipt, digest: otherDigest },
      { ...receipt, reviewCommitment: otherDigest },
      { ...receipt, assemblerId: id(36) },
      { ...receipt, version: 2 },
    ]) {
      await expect(
        openFieldCommitment(secret, review, resources, changed, pair),
      ).rejects.toEqual(openFailure);
    }
  });

  it("rejects malformed data and wrong secrets with fixed errors", async () => {
    const { receipt, pair } = await seal();
    const wrongSecret = generateSealedSignerSecret();
    const shared = new Uint8Array(new SharedArrayBuffer(32));
    const detached = fixtureBytes(32, 176);
    structuredClone(detached, { transfer: [detached.buffer] });
    try {
      for (const key of [wrongSecret, new Uint8Array(31), shared, detached]) {
        await expect(
          openFieldCommitment(key, review, resources, receipt, pair),
        ).rejects.toEqual(openFailure);
      }
      const getter = vi.fn(() => receipt.digest);
      const accessor = Object.defineProperty({ ...receipt }, "digest", {
        get: getter,
        enumerable: true,
      });
      await expect(
        openFieldCommitment(secret, review, resources, accessor, pair),
      ).rejects.toEqual(openFailure);
      expect(getter).not.toHaveBeenCalled();

      for (const submission of [
        {
          ...pair.submission,
          ciphertext: new Uint8Array(4 * 1024 * 1024 + 17),
        },
        { ...pair.submission, nonce: new Uint8Array(11) },
        { ...pair.submission, version: 2 },
      ]) {
        await expect(
          openFieldCommitment(secret, review, resources, receipt, {
            ...pair,
            submission,
          }),
        ).rejects.toEqual(openFailure);
      }

      await expect(
        sealFieldCommitment(
          secret,
          { ...review, mode: "standard" },
          resources,
          draft,
        ),
      ).rejects.toEqual(sealFailure);
      await expect(
        sealFieldCommitment(
          secret,
          review,
          { ...resources, openingResourceId: resources.submissionResourceId },
          draft,
        ),
      ).rejects.toEqual(sealFailure);
      await expect(
        sealFieldCommitment(secret, review, resources, {
          ...draft,
          entries: draft.entries.slice(1),
        }),
      ).rejects.toEqual(sealFailure);
    } finally {
      wrongSecret.fill(0);
    }
  });

  it("snapshots all caller-owned data before yielding", async () => {
    const callerSecret = secret.slice();
    const callerReview = structuredClone(review);
    const callerResources = { ...resources };
    const callerDraft = structuredClone(draft);
    const sealing = sealFieldCommitment(
      callerSecret,
      callerReview,
      callerResources,
      callerDraft,
    );
    callerSecret.fill(0);
    callerReview.reviewCommitment.fill(0);
    callerReview.plan.fields[0].rect.y = 400;
    callerResources.openingId = id(39);
    callerDraft.entries[0].value = "Changed";
    const { digest, version, submission, opening } = await sealing;

    const receipt = {
      ...scope,
      ...resources,
      reviewCommitment: review.reviewCommitment.slice(),
      version,
      digest,
    };
    const openingReview = structuredClone(review);
    const openingSecret = secret.slice();
    const verifying = openFieldCommitment(
      openingSecret,
      openingReview,
      resources,
      receipt,
      { submission, opening },
    );
    openingSecret.fill(0);
    openingReview.plan.fields[0].rect.y = 500;
    receipt.reviewCommitment.fill(0);
    digest.fill(0);
    for (const record of [submission, opening]) {
      record.salt.fill(0);
      record.nonce.fill(0);
      record.ciphertext.fill(0);
    }
    await expect(verifying).resolves.toEqual(draft);
  });
});
