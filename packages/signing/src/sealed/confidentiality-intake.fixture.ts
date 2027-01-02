// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import type { FixtureArtifact } from "./confidentiality-browser.fixture.ts";
import {
  bindSealedIntakePlan,
  sealedIntakeWarnings,
  type SealedIntakeEvidence,
  type SealedIntakeScope,
} from "./intake-policy.ts";

export function fixtureIntakeScope({
  context: { companyId, envelopeId, reviewRevisionId, revision },
}: FixtureArtifact): SealedIntakeScope {
  return {
    profile: "synthetic-confidentiality",
    deploymentId: randomUUID(),
    companyId,
    envelopeId,
    reviewRevisionId,
    revision,
    attemptId: randomUUID(),
    operation: "sealed-intake",
  };
}

export function fixtureIntakeEvidence(
  scope: SealedIntakeScope,
  documentId: string,
  documentVersionId: string,
  artifacts: readonly FixtureArtifact[],
  now: number,
) {
  const signer = randomUUID();
  const actorId = randomUUID();
  const sessionId = randomUUID();
  const expiresAt = now + 60_000;
  const observation = () => ({
    scope,
    revision: randomUUID(),
    observedAt: now,
    expiresAt,
  });
  const release = {
    ...observation(),
    qualification: "qualified" as const,
  };

  const draft = {
    ...observation(),
    state: "fresh",
    content: "empty",
    source: "native-pdf",
    linkage: "unlinked",
    review: {
      mode: "sealed",
      plan: {
        purpose: "signing",
        documents: [{ id: documentId, pageCount: 1 }],
        recipients: [{ id: signer, role: "signer" }],
        routing: { kind: "parallel" },
        fields: [
          {
            id: randomUUID(),
            kind: "signature",
            recipientId: signer,
            documentId,
            page: 1,
            rect: { x: 10, y: 10, width: 30, height: 10 },
          },
        ],
      },
      reviewedDocuments: [
        { documentId, documentVersionId, privileged: false },
      ],
      grants: [
        {
          recipientId: signer,
          documentId,
          documentVersionId,
          access: "preview-and-download",
        },
      ],
    },
  } satisfies SealedIntakeEvidence["draft"];
  const planBinding = bindSealedIntakePlan(scope, draft.review, artifacts);
  if (planBinding === undefined) {
    throw new Error("Invalid sealed intake fixture plan.");
  }

  return {
    selection: {
      scope,
      id: randomUUID(),
      actorId,
      sessionId,
      action: "select-sealed",
      acknowledged: sealedIntakeWarnings,
      draftRevision: draft.revision,
      planBinding,
      selectedAt: now,
      expiresAt,
    },
    release,
    browser: {
      ...observation(),
      releaseRevision: release.revision,
      isolation: "verified",
    },
    custody: {
      ...observation(),
      releaseRevision: release.revision,
      keyAccess: "authorized-browsers-only",
    },
    administrator: {
      ...observation(),
      actorId,
      sessionId,
      role: "admin",
      sourceAccess: "all-reviewed-versions",
      signerAccess: "current-grants",
    },
    draft,
  } satisfies SealedIntakeEvidence;
}
