// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkDocumentGrants } from "../document-grants.ts";
import type { FixtureArtifact } from "./confidentiality-browser.fixture.ts";
import { fixtureIntakeEvidence } from "./confidentiality-intake.fixture.ts";
import {
  bindSealedIntakePlan,
  createSealedIntakeGate,
  type SealedIntakeScope,
} from "./intake-policy.ts";
import { sealedIntakeEnabled } from "./intake-setting.server.ts";

const now = 1_000_000;
const scope: SealedIntakeScope = {
  profile: "synthetic-confidentiality",
  deploymentId: randomUUID(),
  companyId: randomUUID(),
  envelopeId: randomUUID(),
  reviewRevisionId: randomUUID(),
  revision: 1,
  attemptId: randomUUID(),
  operation: "sealed-intake",
};
const documentId = randomUUID();
const sourceVersionId = randomUUID();
const context = {
  companyId: scope.companyId,
  envelopeId: scope.envelopeId,
  reviewRevisionId: scope.reviewRevisionId,
  revision: scope.revision,
  documentId,
  documentSlot: 1,
  sourceVersionId,
};
const artifacts = [
  {
    context: { ...context, purpose: "document", resourceId: randomUUID() },
    version: "00000000-0000-4000-8000-00000000000a",
    upload: "00000000-0000-4000-8000-00000000000b",
  },
  {
    context: {
      ...context,
      purpose: "normalized-pdf",
      resourceId: randomUUID(),
    },
    version: randomUUID(),
    upload: null,
  },
] as const;
const evidence = fixtureIntakeEvidence(
  scope,
  documentId,
  sourceVersionId,
  artifacts,
  now,
);

function fixtureGate(targetScope = scope) {
  return createSealedIntakeGate(targetScope, artifacts);
}

function twoDocumentIntake() {
  const { review } = evidence.draft;
  const second = {
    documentId: randomUUID(),
    documentVersionId: randomUUID(),
    privileged: false,
  };
  const [original, rendition] = artifacts;
  const secondContext = {
    ...context,
    documentId: second.documentId,
    documentSlot: 2,
    sourceVersionId: second.documentVersionId,
  };
  return {
    second,
    review: {
      ...review,
      plan: {
        ...review.plan,
        documents: [
          ...review.plan.documents,
          { id: second.documentId, pageCount: 1 },
        ],
      },
      reviewedDocuments: [...review.reviewedDocuments, second],
      grants: [
        ...review.grants,
        {
          ...review.grants[0],
          documentId: second.documentId,
          documentVersionId: second.documentVersionId,
        },
      ],
    },
    plan: [
      original,
      rendition,
      {
        context: {
          ...secondContext,
          purpose: "document",
          resourceId: randomUUID(),
        },
        version: randomUUID(),
        upload: randomUUID(),
      },
      {
        context: {
          ...secondContext,
          purpose: "normalized-pdf",
          resourceId: randomUUID(),
        },
        version: randomUUID(),
        upload: null,
      },
    ] as const,
  };
}

function withSelection(review: unknown, planBinding: string) {
  return {
    ...evidence,
    draft: { ...evidence.draft, review },
    selection: { ...evidence.selection, planBinding },
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("server sealed intake setting", () => {
  it.each([undefined, "", "0", "01", "1 ", "true"])(
    "keeps intake closed for %j",
    (value) => {
      vi.stubEnv("SIGNING_SEALED_INTAKE_ENABLED", value);
      expect(sealedIntakeEnabled()).toBe(false);
    },
  );

  it("accepts only the exact server opt-in", () => {
    vi.stubEnv("SIGNING_SEALED_INTAKE_ENABLED", "1");
    expect(sealedIntakeEnabled()).toBe(true);
  });
});

describe("sealed intake admission", () => {
  it("requires the production release gate even with matching evidence", () => {
    const production = { ...scope, profile: "production" } as const;
    const facts = fixtureIntakeEvidence(
      production,
      documentId,
      sourceVersionId,
      artifacts,
      now,
    );
    expect(
      fixtureGate(production).admit("before-content", true, facts, now),
    ).toBe(false);
  });

  it("keeps setting and deliberate selection independent", () => {
    const closed = fixtureGate().admit("before-content", false, evidence, now);
    expect(closed).toBe(false);
    for (const selection of [
      undefined,
      { ...evidence.selection, acknowledged: "other-warning" },
      { ...evidence.selection, actorId: randomUUID() },
      { ...evidence.selection, sessionId: randomUUID() },
    ]) {
      expect(
        fixtureGate().admit(
          "before-content",
          true,
          { ...evidence, selection },
          now,
        ),
      ).toBe(false);
    }
  });

  it.each(["release", "browser", "custody", "administrator", "draft"] as const)(
    "requires independent fresh, scoped %s evidence",
    (key) => {
      const observation = evidence[key];
      for (const invalid of [
        undefined,
        { ...observation, expiresAt: now },
        { ...observation, observedAt: now + 1 },
        { ...observation, expiresAt: now + 60_001 },
        ...Object.keys(scope).map((field) => ({
          ...observation,
          scope: { ...scope, [field]: randomUUID() },
        })),
      ]) {
        expect(
          fixtureGate().admit(
            "before-content",
            true,
            { ...evidence, [key]: invalid },
            now,
          ),
        ).toBe(false);
      }
    },
  );

  it("ties isolation and custody to the qualified release", () => {
    for (const key of ["browser", "custody"] as const) {
      const wrong = { ...evidence[key], releaseRevision: randomUUID() };
      expect(
        fixtureGate().admit(
          "before-content",
          true,
          { ...evidence, [key]: wrong },
          now,
        ),
      ).toBe(false);
    }
  });

  it("requires a fresh unlinked draft and exact common T16 scope", () => {
    const { draft } = evidence;
    const { review } = draft;
    const { plan, grants } = review;
    for (const invalid of [
      { state: "cancelled" },
      { content: "mixed" },
      { source: "converted" },
      { linkage: "grant" },
      { review: { ...review, mode: "standard" } },
      {
        review: {
          ...review,
          plan: {
            ...plan,
            purpose: "secure-send",
            recipients: plan.recipients.map((r) => ({ ...r, role: "viewer" })),
            fields: [],
          },
        },
      },
      {
        review: {
          ...review,
          grants: grants.map((grant) => ({ ...grant, access: "preview-only" })),
        },
      },
      {
        review: {
          ...review,
          grants: grants.map((grant) => ({
            ...grant,
            documentVersionId: randomUUID(),
          })),
        },
      },
    ]) {
      expect(
        fixtureGate().admit(
          "before-content",
          true,
          { ...evidence, draft: { ...draft, ...invalid } },
          now,
        ),
      ).toBe(false);
    }
  });

  it("rejects a valid common plan for a different artifact version", () => {
    const { draft } = evidence;
    const documentVersionId = randomUUID();
    const review = {
      ...draft.review,
      reviewedDocuments: [{ documentId, documentVersionId, privileged: false }],
      grants: draft.review.grants.map((grant) => ({
        ...grant,
        documentVersionId,
      })),
    };
    expect(checkDocumentGrants(review).success).toBe(true);
    const otherArtifacts = artifacts.map((artifact) => ({
      ...artifact,
      context: { ...artifact.context, sourceVersionId: documentVersionId },
    }));
    const planBinding = bindSealedIntakePlan(scope, review, otherArtifacts);
    const facts = {
      ...evidence,
      draft: { ...draft, review },
      selection: { ...evidence.selection, planBinding },
    };
    expect(
      createSealedIntakeGate(scope, otherArtifacts).admit(
        "before-content",
        true,
        facts,
        now,
      ),
    ).toBe(true);
    const gate = fixtureGate();
    expect(gate.admit("before-content", true, facts, now)).toBe(false);
    expect(gate.admit("before-content", true, evidence, now)).toBe(false);
  });

  it("requires a distinct source version in every reviewed slot", () => {
    const { review, plan, second } = twoDocumentIntake();
    const binding = bindSealedIntakePlan(scope, review, plan) ?? "";
    expect(
      createSealedIntakeGate(scope, plan).admit(
        "before-content",
        true,
        withSelection(review, binding),
        now,
      ),
    ).toBe(true);

    const repeated = {
      ...review,
      reviewedDocuments: [
        review.reviewedDocuments[0],
        { ...second, documentVersionId: sourceVersionId },
      ],
      grants: [
        review.grants[0],
        { ...review.grants[1], documentVersionId: sourceVersionId },
      ],
    };
    const repeatedPlan = plan.map((artifact) =>
      artifact.context.documentSlot === 2
        ? { ...artifact, context: { ...artifact.context, sourceVersionId } }
        : artifact,
    );
    expect(checkDocumentGrants(repeated).success).toBe(true);
    expect(bindSealedIntakePlan(scope, repeated, repeatedPlan)).toBeUndefined();
    const previouslyValidBinding = binding.replaceAll(
      second.documentVersionId,
      sourceVersionId,
    );
    expect(
      createSealedIntakeGate(scope, repeatedPlan).admit(
        "before-content",
        true,
        withSelection(repeated, previouslyValidBinding),
        now,
      ),
    ).toBe(false);
  });

  it.each(["version", "upload"] as const)(
    "rejects capitalization aliases for the same artifact %s",
    (key) => {
      const { review, plan } = twoDocumentIntake();
      const [original, rendition, anotherOriginal, anotherRendition] = plan;
      const alias = original[key].toUpperCase();
      const binding = bindSealedIntakePlan(scope, review, plan) ?? "";
      const caseVariant = [
        { ...original, [key]: alias },
        rendition,
        anotherOriginal,
        anotherRendition,
      ];
      expect(bindSealedIntakePlan(scope, review, caseVariant)).toBe(binding);
      expect(
        createSealedIntakeGate(scope, caseVariant).admit(
          "before-content",
          true,
          withSelection(review, binding),
          now,
        ),
      ).toBe(true);

      const repeated = [
        original,
        rendition,
        { ...anotherOriginal, [key]: alias },
        anotherRendition,
      ];
      expect(bindSealedIntakePlan(scope, review, repeated)).toBeUndefined();
      const previouslyValidBinding = binding.replaceAll(
        anotherOriginal[key],
        alias,
      );
      expect(
        createSealedIntakeGate(scope, repeated).admit(
          "before-content",
          true,
          withSelection(review, previouslyValidBinding),
          now,
        ),
      ).toBe(false);
    },
  );

  it.each([
    ["document", 0],
    ["normalized PDF", 1],
  ] as const)("rejects every T71 UUID collision on the %s row", (_, index) => {
    const { review } = evidence.draft;
    const binding = bindSealedIntakePlan(scope, review, artifacts) ?? "";
    expect(binding).not.toBe("");

    const { context, version, upload } = artifacts[index];
    const { documentId, sourceVersionId, resourceId } = context;
    const collisions = [
      ["resourceId", version],
      ["resourceId", documentId],
      ["resourceId", sourceVersionId],
      ["version", documentId],
      ["version", sourceVersionId],
    ] as const;
    const uploadCollisions = [resourceId, version, documentId, sourceVersionId];

    function checkCollision(
      field: "resourceId" | "version" | "upload",
      target: string,
    ) {
      const replaceId = (artifact: FixtureArtifact, id: string) =>
        field === "resourceId"
          ? { ...artifact, context: { ...artifact.context, resourceId: id } }
          : { ...artifact, [field]: id };

      // Mimic a selection recorded without the T71 check. A matching
      // serialized plan must still fail current admission.
      const selected = JSON.parse(binding) as { artifacts: FixtureArtifact[] };
      selected.artifacts[index] = replaceId(selected.artifacts[index], target);
      const facts = withSelection(review, JSON.stringify(selected));

      for (const alias of [target, target.toUpperCase()]) {
        const invalid = artifacts.map((artifact, slot) =>
          slot === index ? replaceId(artifact, alias) : artifact,
        );
        expect(bindSealedIntakePlan(scope, review, invalid)).toBeUndefined();
        expect(
          createSealedIntakeGate(scope, invalid).admit(
            "before-content",
            true,
            facts,
            now,
          ),
        ).toBe(false);
      }
    }

    for (const [field, target] of collisions) checkCollision(field, target);
    if (upload !== null) {
      for (const target of uploadCollisions) checkCollision("upload", target);
    }
  });

  it("binds the first admission to the draft and artifacts selected", () => {
    const { draft } = evidence;
    const { review } = draft;
    const edited = {
      ...review,
      plan: {
        ...review.plan,
        documents: [{ id: documentId, pageCount: 2 }],
      },
    };
    expect(checkDocumentGrants(edited).success).toBe(true);
    for (const changed of [
      { ...draft, review: edited },
      { ...draft, revision: randomUUID() },
    ]) {
      const gate = fixtureGate();
      expect(
        gate.admit(
          "before-content",
          true,
          { ...evidence, draft: changed },
          now,
        ),
      ).toBe(false);
      expect(gate.admit("before-content", true, evidence, now)).toBe(false);
    }

    const [original, rendition] = artifacts;
    const replaced = [original, { ...rendition, version: randomUUID() }];
    const gate = createSealedIntakeGate(scope, replaced);
    expect(gate.admit("before-content", true, evidence, now)).toBe(false);
  });

  it("rejects malformed and sparse artifact plans", () => {
    const [original, rendition] = artifacts;
    const sparse: unknown[] = Array(artifacts.length);
    sparse[0] = original;
    for (const invalid of [
      sparse,
      [original, original],
      [original, { ...rendition, version: original.version }],
      [original, { ...rendition, upload: original.upload }],
      [
        original,
        { ...rendition, context: { ...rendition.context, revision: 2 } },
      ],
      [
        original,
        {
          ...rendition,
          context: {
            ...rendition.context,
            documentSlot: 2,
            documentId: undefined,
            sourceVersionId: undefined,
          },
        },
      ],
      [
        original,
        {
          ...rendition,
          context: { ...rendition.context, purpose: "final-output" },
        },
      ],
    ]) {
      const gate = createSealedIntakeGate(scope, invalid);
      expect(gate.admit("before-content", true, evidence, now)).toBe(false);
    }
  });

  it("retires on an invalid admission stage", () => {
    const gate = fixtureGate();
    expect(gate.admit("before-content", true, evidence, now)).toBe(true);
    expect(
      gate.admit("unexpected" as "before-upload", true, evidence, now),
    ).toBe(false);
    expect(gate.admit("before-upload", true, evidence, now)).toBe(false);
  });

  it("retires on unreadable observations", () => {
    const gate = fixtureGate();
    const malformed = Object.defineProperty({}, "selection", {
      get() {
        throw new Error("Unreadable fixture data.");
      },
    });
    expect(gate.admit("before-content", true, malformed, now)).toBe(false);
    expect(gate.admit("before-content", true, evidence, now)).toBe(false);
  });

  it("requires preceding content admission and consumes it once", () => {
    const unplanned = fixtureGate().admit("before-upload", true, evidence, now);
    expect(unplanned).toBe(false);
    const gate = fixtureGate();
    expect(gate.admit("before-content", true, evidence, now)).toBe(true);
    expect(gate.admit("check-upload", true, evidence, now + 1)).toBe(true);
    expect(gate.admit("before-upload", true, evidence, now + 1)).toBe(true);
    expect(gate.admit("before-upload", true, evidence, now + 1)).toBe(false);
  });

  it("retires a consumed preflight on a duplicate content request", () => {
    const gate = fixtureGate();
    expect(gate.admit("before-content", true, evidence, now)).toBe(true);
    expect(gate.admit("before-content", true, evidence, now)).toBe(false);
    expect(gate.admit("check-upload", true, evidence, now)).toBe(false);
    expect(gate.admit("before-content", true, evidence, now)).toBe(false);
  });

  it("retires admission on changes, expiry or cancellation", () => {
    const { draft } = evidence;
    const { review } = draft;
    const { plan } = review;
    const altered = {
      ...evidence,
      draft: {
        ...draft,
        review: {
          ...review,
          plan: {
            ...plan,
            documents: plan.documents.map((doc) => ({ ...doc, pageCount: 2 })),
          },
        },
      },
    };
    for (const [current, time] of [
      [altered, now],
      [{ ...evidence, administrator: undefined }, now],
      [evidence, evidence.selection.expiresAt],
      [evidence, now - 1],
    ] as const) {
      const gate = fixtureGate();
      expect(gate.admit("before-content", true, evidence, now)).toBe(true);
      expect(gate.admit("before-upload", true, current, time)).toBe(false);
      expect(gate.admit("before-content", true, evidence, now)).toBe(false);
    }
    const cancelled = fixtureGate();
    expect(cancelled.admit("before-content", true, evidence, now)).toBe(true);
    cancelled.retire();
    expect(cancelled.admit("before-upload", true, evidence, now)).toBe(false);
  });
});
