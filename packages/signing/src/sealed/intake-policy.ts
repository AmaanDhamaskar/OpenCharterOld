// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { checkDocumentGrants } from "../document-grants.ts";
import { recordData } from "./browser-data.ts";
import { sealedInputPdfContextSchema } from "./payloads.ts";

export const sealedIntakeWarnings = "sealed-intake-v1";

const id = z.uuid();
const time = z.int().nonnegative();
const scopeSchema = z.strictObject({
  profile: z.enum(["production", "synthetic-confidentiality"]),
  deploymentId: id,
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  revision: sealedInputPdfContextSchema.shape.revision,
  attemptId: id,
  operation: z.literal("sealed-intake"),
});

export type SealedIntakeScope = z.infer<typeof scopeSchema>;

const artifactId = id.toLowerCase();
const artifactSchema = z.strictObject({
  context: sealedInputPdfContextSchema,
  version: artifactId,
  upload: artifactId.nullable(),
});

type CheckedReview = Extract<
  ReturnType<typeof checkDocumentGrants>,
  { success: true }
>["review"];

const observation = {
  scope: scopeSchema,
  revision: id,
  observedAt: time,
  expiresAt: time,
};
const selectionSchema = z.strictObject({
  scope: scopeSchema,
  id,
  actorId: id,
  sessionId: id,
  action: z.literal("select-sealed"),
  acknowledged: z.literal(sealedIntakeWarnings),
  draftRevision: id,
  planBinding: z.string().min(1),
  selectedAt: time,
  expiresAt: time,
});
const evidenceSchema = z.strictObject({
  selection: selectionSchema,
  release: z.strictObject({
    ...observation,
    qualification: z.literal("qualified"),
  }),
  browser: z.strictObject({
    ...observation,
    releaseRevision: id,
    isolation: z.literal("verified"),
  }),
  custody: z.strictObject({
    ...observation,
    releaseRevision: id,
    keyAccess: z.literal("authorized-browsers-only"),
  }),
  administrator: z.strictObject({
    ...observation,
    actorId: id,
    sessionId: id,
    role: z.literal("admin"),
    sourceAccess: z.literal("all-reviewed-versions"),
    signerAccess: z.literal("current-grants"),
  }),
  draft: z.strictObject({
    ...observation,
    state: z.literal("fresh"),
    content: z.literal("empty"),
    source: z.literal("native-pdf"),
    linkage: z.literal("unlinked"),
    review: z.unknown(),
  }),
});

export type SealedIntakeEvidence = z.infer<typeof evidenceSchema>;

const freshnessMs = 60_000;

function fresh(now: number, start: number, end: number) {
  return start <= now && now < end && end - start <= freshnessMs;
}

function checkedArtifactPlan(
  scope: SealedIntakeScope,
  review: CheckedReview,
  artifacts: unknown,
) {
  const { documents } = review.plan;
  const count = 2 * documents.length;
  if (
    !Array.isArray(artifacts) ||
    artifacts.length !== count ||
    Reflect.ownKeys(artifacts).length !== count + 1
  ) {
    return undefined;
  }

  const plan = Array.from({ length: count }, (_, index) => {
    const entry = Object.getOwnPropertyDescriptor(artifacts, String(index));
    if (!entry?.enumerable || !Object.hasOwn(entry, "value")) {
      throw new Error("Invalid sealed intake artifact slot.");
    }
    const artifact = recordData(entry.value, 3);
    return artifactSchema.parse({
      ...artifact,
      context: recordData(artifact.context, 9),
    });
  });
  const sources = new Map(
    review.reviewedDocuments.map((row) => [
      row.documentId,
      row.documentVersionId,
    ]),
  );
  if (new Set(sources.values()).size !== sources.size) return undefined;

  const slots = new Set<string>();
  const versions = new Set<string>();
  const resources = new Set<string>();
  const uploads = new Set<string>();
  for (const { context, version, upload } of plan) {
    const { documentId, documentSlot, purpose, resourceId, sourceVersionId } =
      context;
    const slot = documentSlot + ":" + purpose;
    const rowIds = [resourceId, version, documentId, sourceVersionId];
    if (
      slots.has(slot) ||
      versions.has(version) ||
      resources.has(resourceId) ||
      (purpose === "document") !== (upload !== null) ||
      resourceId === version ||
      resourceId === documentId ||
      resourceId === sourceVersionId ||
      version === documentId ||
      version === sourceVersionId ||
      (upload !== null && (uploads.has(upload) || rowIds.includes(upload))) ||
      context.companyId !== scope.companyId ||
      context.envelopeId !== scope.envelopeId ||
      context.reviewRevisionId !== scope.reviewRevisionId ||
      context.revision !== scope.revision ||
      documents[documentSlot - 1]?.id !== documentId ||
      sources.get(documentId) !== sourceVersionId
    ) {
      return undefined;
    }
    slots.add(slot);
    versions.add(version);
    resources.add(resourceId);
    if (upload !== null) uploads.add(upload);
  }
  return plan;
}

/** Capture the exact plan when recording the administrator's choice. */
export function bindSealedIntakePlan(
  scope: SealedIntakeScope,
  review: unknown,
  artifacts: unknown,
) {
  const checked = checkDocumentGrants(review);
  if (!checked.success || checked.review.mode !== "sealed") return undefined;

  const plan = checkedArtifactPlan(scope, checked.review, artifacts);
  if (!plan) return undefined;

  return JSON.stringify({ review: checked.review, artifacts: plan });
}

/**
 * Each caller supplies independent authenticated observations for this scope.
 * Retain one gate per draft attempt and retire it on edit or cancellation.
 */
export function createSealedIntakeGate(
  expectedScope: SealedIntakeScope,
  artifacts: unknown,
) {
  const parsedScope = scopeSchema.safeParse(expectedScope);
  const scope = parsedScope.success ? JSON.stringify(parsedScope.data) : null;
  let selectionBinding: string | undefined;
  let retired = false;
  let lastAdmission = 0;

  function retire() {
    retired = true;
    selectionBinding = undefined;
  }

  function binding(setting: boolean, input: unknown, now: number) {
    // The production release has yet to qualify. Only the isolated
    // confidentiality profile may exercise successful admission here.
    if (
      !parsedScope.success ||
      parsedScope.data.profile !== "synthetic-confidentiality" ||
      setting !== true ||
      !Number.isSafeInteger(now)
    ) {
      return undefined;
    }

    const result = evidenceSchema.safeParse(input);
    if (!result.success) return undefined;

    const { selection, release, browser, custody, administrator, draft } =
      result.data;

    if (
      JSON.stringify(selection.scope) !== scope ||
      !fresh(now, selection.selectedAt, selection.expiresAt) ||
      [release, browser, custody, administrator, draft].some(
        (fact) =>
          JSON.stringify(fact.scope) !== scope ||
          !fresh(now, fact.observedAt, fact.expiresAt),
      ) ||
      browser.releaseRevision !== release.revision ||
      custody.releaseRevision !== release.revision ||
      administrator.actorId !== selection.actorId ||
      administrator.sessionId !== selection.sessionId ||
      draft.revision !== selection.draftRevision
    ) {
      return undefined;
    }

    const plan = bindSealedIntakePlan(
      parsedScope.data,
      draft.review,
      artifacts,
    );
    if (plan !== selection.planBinding) return undefined;

    return JSON.stringify({
      selection,
      release: release.revision,
      browser: browser.revision,
      custody: custody.revision,
      administrator: administrator.revision,
    });
  }

  function admit(
    stage: "before-content" | "check-upload" | "before-upload",
    setting: boolean,
    evidence: unknown,
    now: number,
  ) {
    if (retired) return false;
    if (stage === "before-content" && selectionBinding !== undefined) {
      retire();
      return false;
    }

    let current: string | undefined;
    try {
      current = binding(setting, evidence, now);
    } catch {
      retire();
      return false;
    }
    if (
      !current ||
      now < lastAdmission ||
      (selectionBinding !== undefined && selectionBinding !== current)
    ) {
      retire();
      return false;
    }

    lastAdmission = now;
    if (stage === "before-content") {
      selectionBinding = current;
      return true;
    }

    const admitted =
      (stage === "before-upload" || stage === "check-upload") &&
      selectionBinding === current;
    if (!admitted || stage === "before-upload") retire();
    return admitted;
  }

  return { admit, retire };
}
