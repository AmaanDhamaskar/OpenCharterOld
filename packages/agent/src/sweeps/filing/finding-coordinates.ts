import { isDeepStrictEqual } from "node:util";
import { matchesReviewResponse, reviewResponseSchema } from "@opencharter/core";
import { z } from "zod";
import { detectManualDeadlines } from "../compliance/manual-deadlines.ts";
import {
  detectIntegrity,
  type IntegrityFinding,
} from "../integrity/detect-integrity.ts";

const id = z.guid().refine((value) => value === value.toLowerCase());
const ledgerRevision = z.string().regex(/^[1-9][0-9]{0,18}$/u);
const equityFilingKind = z.enum([
  "corporate_consent_missing",
  "instrument_evidence_missing",
  "instrument_evidence_unavailable",
  "signature_evidence_missing",
  "instrument_term_mismatch",
]);
const equityFactVersion = z.tuple([
  ledgerRevision,
  z.int().positive(),
  id.nullable(),
  id.nullable(),
  z.null(),
  z.array(id).min(1).max(128).nullable(),
]);

const equityScope = z.object({
  companyId: id,
  userId: id,
  membershipId: id,
  membershipUpdatedAt: z.string(),
  revision: ledgerRevision,
});
const reviewInput = z.object({
  scope: equityScope,
  vaultSources: z.array(z.unknown()),
});
const reviewSourceScope = equityScope.extend({
  documentId: id,
  versionId: id,
});
const reviewSource = reviewSourceScope.extend({
  workspace: z.literal("equity"),
  privileged: z.literal(false),
  sealed: z.literal(false),
  current: z.literal(true),
  reviewPages: z.array(z.unknown()),
});

type CurrentDetection = {
  workspace: "equity" | "compliance";
  input: unknown;
};

function readReviewDecisionIds(
  input: unknown,
  instrument: NonNullable<IntegrityFinding["source"]["instrument"]>,
): string[] | null {
  const { scope, vaultSources } = reviewInput.parse(input);
  for (const candidate of vaultSources) {
    const bound = reviewSourceScope.safeParse(candidate);
    if (!bound.success) continue;
    const { documentId, versionId, ...sourceScope } = bound.data;
    if (
      documentId !== instrument.documentId ||
      versionId !== instrument.versionId ||
      !isDeepStrictEqual(sourceScope, scope)
    ) {
      continue;
    }

    const parsed = reviewSource.safeParse(candidate);
    if (!parsed.success) continue;

    // A matched T33 term proves all eligible pages carry the same ready
    // manifest. Each page includes every recorded decision in proposal order.
    for (const page of parsed.data.reviewPages) {
      const review = reviewResponseSchema.parse(page);
      if (
        review.status === "ready" &&
        review.isCurrent &&
        matchesReviewResponse(
          review,
          { ...instrument, page: review.page },
          scope,
        )
      ) {
        return review.decisions.map(({ decisionId }) => decisionId);
      }
    }
  }
  return null;
}

function recheckEquity(proposed: unknown, input: unknown) {
  const { findings } = detectIntegrity(input);
  const finding = findings.find((value) => isDeepStrictEqual(value, proposed));
  if (!finding) return null;
  const kind = equityFilingKind.safeParse(finding.kind);
  if (!kind.success) return null;

  const coordinates = {
    workspace: finding.workspace,
    source_id: finding.source.ledger.rowId,
    ledger_revision: finding.revision,
    fact_key: finding.factKey,
    fact_version: equityFactVersion.parse(JSON.parse(finding.factVersion)),
  };
  if (kind.data !== "instrument_term_mismatch") {
    return { ...coordinates, kind: kind.data };
  }

  const { instrument, term } = finding.source;
  if (!instrument || !term || !coordinates.fact_version[5]) return null;
  const decisionIds = readReviewDecisionIds(input, instrument);
  if (!decisionIds) return null;

  return {
    ...coordinates,
    kind: kind.data,
    term_field: term.field,
    review_decision_ids: decisionIds,
  };
}

/** Construct a T32 p_fact only from current, independently authorized inputs. */
export function recheckFindingCoordinates(
  proposed: unknown,
  current: CurrentDetection,
) {
  try {
    if (current.workspace === "equity") {
      return recheckEquity(proposed, current.input);
    }
    if (current.workspace === "compliance") {
      const finding = detectManualDeadlines(current.input).find((value) =>
        isDeepStrictEqual(value, proposed),
      );
      if (!finding) return null;
      return {
        workspace: finding.workspace,
        kind: finding.kind,
        source_id: finding.obligationId,
        fact_key: finding.factKey,
        fact_version: finding.factVersion,
        deadline_state: finding.state,
      };
    }
  } catch {
    // Malformed, incomplete or conflicting projections cannot justify a filing.
    return null;
  }
  return null;
}
