import {
  getEquityPermissions,
  membershipRoleSchema,
  workspaceScopesSchema,
} from "@opencharter/core";
import {
  buildOcfIndex,
  type LedgerChecksSnapshot,
} from "@opencharter/equity/server";
import { z } from "zod";
import { reconcileTransactionEvidence } from "../../../../equity/src/transaction-evidence.ts";
import { matchReviewedTerms } from "./reviewed-terms.ts";

const invalidInput = "Invalid Equity integrity detection input";
const maxRows = 5_000;
const maxFindings = 512;
const guid = z.guid().refine((value) => value === value.toLowerCase());
const scope = z.strictObject({
  companyId: guid,
  userId: guid,
  membershipId: guid,
  membershipUpdatedAt: z.iso.datetime({ offset: true }),
  revision: z.string().regex(/^(?:0|[1-9][0-9]{0,18})$/u),
});
const selection = scope.extend({
  role: membershipRoleSchema,
  workspaceScopes: workspaceScopesSchema,
});

function boundedArray<T>(limit: number) {
  return z.custom<T[]>(
    (value) => Array.isArray(value) && value.length <= limit,
  );
}

const rowIdList = boundedArray<unknown>(maxRows)
  .pipe(z.array(guid))
  .refine((ids) => new Set(ids).size === ids.length);

const snapshot = z.strictObject({
  companyId: guid,
  revision: scope.shape.revision,
  objects: boundedArray<LedgerChecksSnapshot["objects"][number]>(maxRows),
  postedEvidence:
    boundedArray<LedgerChecksSnapshot["postedEvidence"][number]>(maxRows),
});

const inputSchema = z.strictObject({
  scope,
  ledger: z.strictObject({ selection, snapshot }),
  targetTransactionRowId: guid.optional(),
  targetTransactionRowIds: rowIdList.optional(),
  suppressInstrumentFindingRowIds: rowIdList.optional(),
  limit: z.int().min(1).max(maxFindings).default(128),
  vaultSources: boundedArray<unknown>(maxRows),
});

const sourceScope = z.object({
  ...scope.shape,
  documentId: guid,
  versionId: guid,
});
const sourceSchema = sourceScope.extend({
  workspace: z.literal("equity"),
  privileged: z.literal(false),
  sealed: z.literal(false),
  current: z.literal(true),
  signature: z
    .strictObject({
      status: z.enum(["signed", "unsigned"]),
      evidenceId: guid,
    })
    .nullable(),
  reviewPages: boundedArray<unknown>(128),
});

const guidance = {
  corporate_consent_missing: [
    "medium",
    "Ask counsel to verify and link the consent record.",
  ],
  instrument_evidence_missing: [
    "medium",
    "Locate and verify the exact instrument version.",
  ],
  instrument_evidence_unavailable: [
    "medium",
    "Verify access to the linked instrument version.",
  ],
  signature_evidence_missing: [
    "medium",
    "Ask counsel to verify signature evidence for this instrument version.",
  ],
  instrument_unsigned: [
    "high",
    "Ask counsel to review the recorded unsigned status.",
  ],
  instrument_term_mismatch: [
    "high",
    "Ask counsel to reconcile the reviewed instrument term with the posted transaction.",
  ],
} as const;

type Kind = keyof typeof guidance;
type Instrument = { documentId: string; versionId: string };
type Term = ReturnType<typeof matchReviewedTerms>[number];

export type IntegrityFinding = {
  kind: Kind;
  workspace: "equity";
  companyId: string;
  revision: string;
  severity: "medium" | "high";
  proposedNextStep: string;
  factKey: string;
  factVersion: string;
  source: {
    ledger: {
      rowId: string;
      ocfId: string;
      revision: string;
      position: number;
    };
    instrument?: Instrument;
    signatureEvidenceId?: string;
    term?: Term & { trust: "untrusted" };
  };
};

function sameScope(expected: z.infer<typeof scope>, actual: typeof expected) {
  return (
    expected.companyId === actual.companyId &&
    expected.userId === actual.userId &&
    expected.membershipId === actual.membershipId &&
    expected.membershipUpdatedAt === actual.membershipUpdatedAt &&
    expected.revision === actual.revision
  );
}

export function detectIntegrity(input: unknown): {
  findings: IntegrityFinding[];
  truncated: boolean;
} {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new Error(invalidInput);
  const {
    scope,
    ledger,
    vaultSources,
    targetTransactionRowId,
    targetTransactionRowIds,
    suppressInstrumentFindingRowIds,
    limit,
  } = parsed.data;
  const { selection, snapshot } = ledger;
  if (
    (targetTransactionRowId !== undefined &&
      targetTransactionRowIds !== undefined) ||
    !sameScope(scope, selection) ||
    snapshot.companyId !== scope.companyId ||
    snapshot.revision !== scope.revision ||
    !getEquityPermissions({
      role: selection.role,
      workspace_scopes: selection.workspaceScopes,
    }).canReadLedger
  ) {
    throw new Error(invalidInput);
  }

  const joined = reconcileTransactionEvidence(snapshot);
  if (!joined.ok) throw new Error(invalidInput);
  const transactions = new Map(
    joined.value.map((item) => [item.transaction_row_id, item]),
  );
  const targetIds =
    targetTransactionRowId === undefined
      ? targetTransactionRowIds
      : [targetTransactionRowId];
  if (
    targetIds?.some((id) => !transactions.has(id)) ||
    suppressInstrumentFindingRowIds?.some(
      (id) => !transactions.get(id)?.instrument,
    )
  ) {
    throw new Error(invalidInput);
  }
  const targets = targetIds === undefined ? null : new Set(targetIds);
  const suppressed = new Set(suppressInstrumentFindingRowIds);
  if (snapshot.revision === "0") return { findings: [], truncated: false };

  // Inspect every record in the pinned revision, including future-dated postings.
  const indexed = buildOcfIndex(
    snapshot.objects.map(({ payload }) => payload),
    "9999-12-31",
  );
  if (!indexed.ok) throw new Error(invalidInput);

  const rows = new Map(snapshot.objects.map((row) => [row.id, row]));
  const linkedVersions = new Map<string, number>();
  const eligible = new Map<string, Instrument>();
  for (const { instrument, transaction_row_id } of joined.value) {
    if (!instrument) continue;
    const { document_id, document_version_id } = instrument;
    linkedVersions.set(
      document_version_id,
      (linkedVersions.get(document_version_id) ?? 0) + 1,
    );
    if (
      transaction_row_id !== null &&
      (!targets || targets.has(transaction_row_id)) &&
      !suppressed.has(transaction_row_id)
    ) {
      eligible.set(document_version_id, {
        documentId: document_id,
        versionId: document_version_id,
      });
    }
  }

  const sources = new Map<string, z.infer<typeof sourceSchema> | null>();
  let reviewPageCount = 0;
  for (const candidate of vaultSources) {
    const bound = sourceScope.safeParse(candidate);
    if (!bound.success || !sameScope(scope, bound.data)) continue;
    const { versionId, documentId } = bound.data;
    if (eligible.get(versionId)?.documentId !== documentId) continue;
    const current = sourceSchema.safeParse(candidate);
    const value = current.success ? current.data : null;
    reviewPageCount += value?.reviewPages.length ?? 0;
    if (reviewPageCount > 512) throw new Error(invalidInput);
    const previous = sources.get(versionId);
    if (previous === undefined) {
      sources.set(versionId, value);
    } else if (previous && value) {
      if (
        previous.signature?.status !== value.signature?.status ||
        previous.signature?.evidenceId !== value.signature?.evidenceId
      ) {
        throw new Error(invalidInput);
      }
      sources.set(versionId, {
        ...previous,
        reviewPages: [...previous.reviewPages, ...value.reviewPages],
      });
    } else if (previous !== value) {
      throw new Error(invalidInput);
    }
  }

  const findings: IntegrityFinding[] = [];
  let truncated = false;
  for (const evidence of joined.value) {
    const rowId = evidence.transaction_row_id;
    if (!rowId || (targets && !targets.has(rowId))) continue;
    const row = rows.get(rowId);
    const transaction = indexed.value.objectById(evidence.transaction_id);
    if (!row || !transaction) throw new Error(invalidInput);
    const ledger = {
      rowId,
      ocfId: row.ocf_id,
      revision: row.ledger_revision,
      position: row.position,
    };
    function emit(
      kind: Kind,
      source: Omit<IntegrityFinding["source"], "ledger"> = {},
    ) {
      if (findings.length === limit) {
        truncated = true;
        return;
      }
      const { instrument, signatureEvidenceId, term } = source;
      const [severity, proposedNextStep] = guidance[kind];
      findings.push({
        kind,
        workspace: "equity",
        companyId: scope.companyId,
        revision: scope.revision,
        severity,
        proposedNextStep,
        factKey: ["equity", scope.companyId, rowId, kind, term?.field]
          .filter(Boolean)
          .join(":"),
        factVersion: JSON.stringify([
          ledger.revision,
          ledger.position,
          instrument?.documentId,
          instrument?.versionId,
          signatureEvidenceId,
          term?.citations.map(({ decisionId }) => decisionId),
        ]),
        source: { ledger, ...source },
      });
    }

    if (evidence.consent === null) emit("corporate_consent_missing");
    if (evidence.instrument === null) {
      emit("instrument_evidence_missing");
      continue;
    }
    // A redacted T57 denial still allows a finding for missing consent.
    if (suppressed.has(rowId)) continue;
    const versionId = evidence.instrument.document_version_id;
    const vault = sources.get(versionId);
    const instrument = eligible.get(versionId);
    if (!vault || !instrument) {
      emit("instrument_evidence_unavailable");
      continue;
    }
    if (vault.signature === null) {
      emit("signature_evidence_missing", { instrument });
    } else if (vault.signature.status === "unsigned") {
      emit("instrument_unsigned", {
        instrument,
        signatureEvidenceId: vault.signature.evidenceId,
      });
    }
    if (linkedVersions.get(versionId) !== 1) continue;
    for (const term of matchReviewedTerms(
      vault,
      vault.reviewPages,
      transaction,
      invalidInput,
    )) {
      emit("instrument_term_mismatch", {
        instrument,
        term: { ...term, trust: "untrusted" },
      });
    }
  }

  return { findings, truncated };
}
