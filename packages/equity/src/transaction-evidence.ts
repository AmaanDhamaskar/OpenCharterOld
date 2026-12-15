import { isUnsafeOcfText, OCF_VALIDATION_LIMITS } from "./ocf/json-input.ts";
import { OCF_PACKAGE_LIMITS } from "./ocf/package-input.ts";
import { objectSchemaPaths } from "./ocf/schema-entrypoints.ts";
import { equityReviewUuidSchema } from "./review-metadata.ts";
import type { PendingEquityProposal } from "./review-proposal.ts";

type VersionLink = Readonly<{
  document_id: string;
  document_version_id: string;
}>;
type EvidenceLinks = {
  instrument: VersionLink | null;
  consent: VersionLink | null;
};
type TransactionEvidence = Readonly<
  EvidenceLinks & {
    transaction_id: string;
    transaction_row_id: string | null;
  }
>;
type StoredRow = Readonly<{
  company_id: string;
  id: string;
  ledger_revision: string;
  position: number;
  ocf_id: string;
  object_type: string;
  payload: Readonly<{ id: string; object_type: string }>;
}>;
type Snapshot = Readonly<{
  companyId: string;
  revision: string;
  objects: readonly StoredRow[];
  postedEvidence: readonly TransactionEvidence[];
}>;
type Proposal = Readonly<
  Pick<
    PendingEquityProposal,
    | "company_id"
    | "expected_revision"
    | "intent"
    | "batch_size"
    | "evidence_count"
  > & {
    objects: readonly Readonly<PendingEquityProposal["objects"][number]>[];
    evidence: readonly Readonly<PendingEquityProposal["evidence"][number]>[];
  }
>;

const messages = {
  snapshot_mismatch:
    "Posted evidence does not match the Equity ledger snapshot.",
  invalid_proposal:
    "Proposed evidence does not match the Equity posting batch.",
  input_limit: "The Equity evidence join exceeds its input limits.",
} as const;

type Failure = {
  ok: false;
  code: keyof typeof messages;
  message: string;
};
type Result = { ok: true; value: readonly TransactionEvidence[] } | Failure;

// T73 inherits the T66 ledger limit. T60 allows two links per proposed object.
const ledgerRowLimit = 5_000;
const proposalObjectLimit = OCF_PACKAGE_LIMITS.objects;

function fail(code: Failure["code"]): Failure {
  return { ok: false, code, message: messages[code] };
}

function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === 36 &&
    equityReviewUuidSchema.safeParse(value).success
  );
}

function isOcfId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= OCF_VALIDATION_LIMITS.stringLength &&
    !isUnsafeOcfText(value)
  );
}

type OcfType = keyof typeof objectSchemaPaths;

function isOcfType(value: unknown): value is OcfType {
  return typeof value === "string" && Object.hasOwn(objectSchemaPaths, value);
}

function isTransaction(type: OcfType): boolean {
  return objectSchemaPaths[type].startsWith("objects/transactions/");
}

function copyLink(
  link: VersionLink | null,
  versionDocuments: Map<string, string>,
): VersionLink | null | undefined {
  if (link === null) return null;
  const documentId = link?.document_id;
  const versionId = link?.document_version_id;
  if (!isUuid(documentId) || !isUuid(versionId)) return;
  const previous = versionDocuments.get(versionId);
  if (previous !== undefined && previous !== documentId) return;
  versionDocuments.set(versionId, documentId);
  return Object.freeze({
    document_id: documentId,
    document_version_id: versionId,
  });
}

/** Join evidence on the ordered inputs validated with T15 or T82. */
export function reconcileTransactionEvidence(
  snapshot: Snapshot,
  proposal?: Proposal,
): Result {
  if (
    !Array.isArray(snapshot.objects) ||
    !Array.isArray(snapshot.postedEvidence) ||
    !isUuid(snapshot.companyId)
  ) {
    return fail("snapshot_mismatch");
  }
  if (
    snapshot.objects.length > ledgerRowLimit ||
    snapshot.postedEvidence.length > ledgerRowLimit
  ) {
    return fail("input_limit");
  }

  const views: TransactionEvidence[] = [];
  const rowIds = new Set<string>();
  const ocfIds = new Set<string>();
  const versionDocuments = new Map<string, string>();

  let revision = 0;
  let position = 0;
  for (const row of snapshot.objects) {
    if (
      !row ||
      row.company_id !== snapshot.companyId ||
      !isUuid(row.id) ||
      rowIds.has(row.id) ||
      !isOcfId(row.ocf_id) ||
      ocfIds.has(row.ocf_id) ||
      row.payload?.id !== row.ocf_id ||
      row.payload.object_type !== row.object_type ||
      !isOcfType(row.object_type)
    ) {
      return fail("snapshot_mismatch");
    }
    if (row.ledger_revision === String(revision + 1)) {
      revision++;
      position = 0;
    }
    position++;
    if (
      revision === 0 ||
      row.ledger_revision !== String(revision) ||
      row.position !== position
    ) {
      return fail("snapshot_mismatch");
    }

    rowIds.add(row.id);
    ocfIds.add(row.ocf_id);
    if (!isTransaction(row.object_type)) continue;

    const item = snapshot.postedEvidence[views.length];
    if (
      item?.transaction_row_id !== row.id ||
      item.transaction_id !== row.ocf_id
    ) {
      return fail("snapshot_mismatch");
    }
    const instrument = copyLink(item.instrument, versionDocuments);
    const consent = copyLink(item.consent, versionDocuments);
    if (instrument === undefined || consent === undefined)
      return fail("snapshot_mismatch");
    views.push(
      Object.freeze({
        transaction_id: row.ocf_id,
        transaction_row_id: row.id,
        instrument,
        consent,
      }),
    );
  }
  if (
    snapshot.revision !== String(revision) ||
    snapshot.postedEvidence.length !== views.length
  ) {
    return fail("snapshot_mismatch");
  }

  if (proposal !== undefined) {
    if (
      proposal?.company_id !== snapshot.companyId ||
      proposal.expected_revision !== snapshot.revision ||
      (proposal.intent !== "post_native" &&
        (proposal.intent !== "import_ocf" || revision !== 0)) ||
      !Array.isArray(proposal.objects) ||
      !Array.isArray(proposal.evidence) ||
      proposal.objects.length === 0 ||
      proposal.batch_size !== proposal.objects.length ||
      proposal.evidence_count !== proposal.evidence.length
    ) {
      return fail("invalid_proposal");
    }
    if (
      proposal.objects.length > proposalObjectLimit ||
      proposal.evidence.length > 2 * proposalObjectLimit ||
      snapshot.objects.length + proposal.objects.length > ledgerRowLimit
    ) {
      return fail("input_limit");
    }

    const proposed = new Map<string, EvidenceLinks>();
    for (const object of proposal.objects) {
      if (
        !isOcfId(object?.id) ||
        ocfIds.has(object.id) ||
        !isOcfType(object.object_type)
      ) {
        return fail("invalid_proposal");
      }
      ocfIds.add(object.id);
      if (isTransaction(object.object_type))
        proposed.set(object.id, { instrument: null, consent: null });
    }

    for (const item of proposal.evidence) {
      const kind: unknown = item?.kind;
      if (
        !isOcfId(item?.transaction_id) ||
        (kind !== "instrument" && kind !== "consent")
      ) {
        return fail("invalid_proposal");
      }
      const transaction = proposed.get(item.transaction_id);
      if (!transaction || transaction[kind] !== null)
        return fail("invalid_proposal");
      const link = copyLink(item, versionDocuments);
      if (!link) return fail("invalid_proposal");
      transaction[kind] = link;
    }

    for (const [id, links] of proposed) {
      views.push(
        Object.freeze({
          transaction_id: id,
          transaction_row_id: null,
          ...links,
        }),
      );
    }
  }

  return { ok: true, value: Object.freeze(views) };
}
