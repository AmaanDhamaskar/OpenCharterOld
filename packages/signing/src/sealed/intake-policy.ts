// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { checkDocumentGrants } from "../document-grants.ts";

export const sealedIntakeWarnings = "sealed-intake-v1";

const id = z.uuid();
const time = z.int().nonnegative();
const scopeSchema = z.strictObject({
  profile: z.enum(["production", "synthetic-confidentiality"]),
  deploymentId: id,
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  attemptId: id,
  operation: z.literal("sealed-intake"),
});

export type SealedIntakeScope = z.infer<typeof scopeSchema>;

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

/**
 * Each caller supplies independent authenticated observations for this scope.
 * Retain one gate per draft attempt and retire it on edit or cancellation.
 */
export function createSealedIntakeGate(expectedScope: SealedIntakeScope) {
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
      !scope ||
      parsedScope.data?.profile !== "synthetic-confidentiality" ||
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
      administrator.sessionId !== selection.sessionId
    ) {
      return undefined;
    }

    const reviewed = checkDocumentGrants(draft.review);
    if (!reviewed.success || reviewed.review.mode !== "sealed") {
      return undefined;
    }

    return JSON.stringify({
      selection,
      release: release.revision,
      browser: browser.revision,
      custody: custody.revision,
      administrator: administrator.revision,
      draft: draft.revision,
      review: reviewed.review,
    });
  }

  function admit(
    stage: "before-content" | "check-upload" | "before-upload",
    setting: boolean,
    evidence: unknown,
    now: number,
  ) {
    if (retired) return false;

    const current = binding(setting, evidence, now);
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

    const admitted = selectionBinding === current;
    if (!admitted || stage === "before-upload") retire();
    return admitted;
  }

  return { admit, retire };
}
