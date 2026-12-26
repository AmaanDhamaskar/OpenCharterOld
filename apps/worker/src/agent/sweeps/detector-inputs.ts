import type { SweepAdapters } from "@opencharter/agent";
import { z } from "zod";
import type { ReviewCompanyKeys } from "../../documents/review-material.ts";
import type { OwnedSweepReader } from "../invocations/sweep-facts.ts";
import {
  createReviewLimits,
  readSweepReviewPages,
  type SweepFacts,
} from "./review-pages.ts";

type Binding = Readonly<SweepAdapters["binding"]>;
export type SweepComplianceClock = Readonly<{
  now(): Date;
  timeZone: string;
  leadDays: number;
}>;
type EquitySnapshot = Extract<SweepFacts["snapshot"], { workspace: "equity" }>;

const timeZone = z.string().regex(/^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/u);
const leadDays = z.int().min(0).max(365);

function verifyBinding(current: SweepFacts, binding: Binding) {
  const { snapshot, budgetBinding } = current;
  const { grant } = snapshot;
  if (
    snapshot.workspace !== binding.workspace ||
    budgetBinding.run_id !== binding.runId ||
    budgetBinding.job_id !== binding.jobId ||
    budgetBinding.attempt !== binding.attempt ||
    grant.kind !== "scheduled" ||
    grant.companyId !== binding.companyId ||
    grant.userId !== binding.userId ||
    grant.membershipId !== binding.membershipId ||
    grant.membershipUpdatedAt !== binding.membershipUpdatedAt
  ) {
    throw new Error();
  }
}

function unresolvedLinks(snapshot: EquitySnapshot) {
  const used = new Set(snapshot.targets?.map(({ id }) => id));
  const { companyId, userId, membershipId } = snapshot.grant;
  for (const id of [companyId, userId, membershipId]) used.add(id);
  for (const { row, transaction } of snapshot.items) {
    used.add(row.id);
    used.add(row.ocf_id);
    if (transaction?.instrument) {
      used.add(transaction.instrument.document_id);
      used.add(transaction.instrument.document_version_id);
    }
  }

  let next = 0;
  function reserve() {
    let id: string;
    do {
      next++;
      id = `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
    } while (used.has(id));
    used.add(id);
    return id;
  }

  // The evidence join requires valid UUID pairs to express a recorded link.
  // These local stand-ins have no Vault projection and are never resolved.
  return () => ({ document_id: reserve(), document_version_id: reserve() });
}

async function readEquity(
  snapshot: EquitySnapshot,
  current: SweepFacts,
  companyKeys: ReviewCompanyKeys,
  signal: AbortSignal,
) {
  const { grant, ledgerRevision: revision, targets, items } = snapshot;
  const { companyId, userId, membershipId, membershipUpdatedAt } = grant;
  const scope = {
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    revision,
  };
  const { role, workspace_scopes: workspaceScopes } = current.budgetBinding;
  const standIn = unresolvedLinks(snapshot);
  const targetTransactionRowIds: string[] = [];
  const suppressInstrumentFindingRowIds: string[] = [];
  const postedEvidence = [];
  const vaultSources = [];
  const seenVersions = new Set<string>();
  const reviewLimits = createReviewLimits();

  for (const [offset, { row, transaction }] of items.entries()) {
    if (!transaction) continue;
    const { instrument, selected } = transaction;
    postedEvidence.push({
      transaction_id: row.ocf_id,
      transaction_row_id: row.id,
      consent: transaction.consent_linked ? standIn() : null,
      instrument:
        transaction.instrument_status === "unavailable"
          ? standIn()
          : instrument,
    });
    if (transaction.suppress_instrument_finding) {
      suppressInstrumentFindingRowIds.push(row.id);
    }
    if (!selected) continue;

    targetTransactionRowIds.push(row.id);
    if (!instrument || seenVersions.has(instrument.document_version_id)) {
      continue;
    }
    seenVersions.add(instrument.document_version_id);

    const source = {
      companyId,
      documentId: instrument.document_id,
      versionId: instrument.document_version_id,
    };
    vaultSources.push({
      ...scope,
      ...source,
      workspace: "equity",
      privileged: false,
      sealed: false,
      current: true,
      signature: null,
      reviewPages: transaction.review_available
        ? await readSweepReviewPages({
            current,
            offset,
            source,
            userId,
            companyKeys,
            reviewLimits,
            signal,
          })
        : [],
    });
  }

  return {
    scope,
    ledger: {
      selection: { ...scope, role, workspaceScopes },
      snapshot: {
        companyId,
        revision,
        objects: items.map(({ row }) => row),
        postedEvidence,
      },
    },
    ...(targets === null ? {} : { targetTransactionRowIds }),
    suppressInstrumentFindingRowIds,
    vaultSources,
  };
}

/** Prebind T35 to the T58 callback's binding and a reader for its original owner. */
export function createSweepDetectorInputReader({
  binding,
  readSweepFacts,
  companyKeys,
  compliance,
}: {
  binding: Binding;
  readSweepFacts: OwnedSweepReader;
  companyKeys: ReviewCompanyKeys;
  compliance?: SweepComplianceClock;
}) {
  return async (signal: AbortSignal) => {
    try {
      signal.throwIfAborted();
      const current = await readSweepFacts(signal);
      signal.throwIfAborted();
      verifyBinding(current, binding);
      const { snapshot } = current;
      if (snapshot.workspace === "equity") {
        const input = await readEquity(snapshot, current, companyKeys, signal);
        await current.recheck(signal);
        signal.throwIfAborted();
        return input;
      }

      if (!compliance) throw new Error();
      const zone = timeZone.parse(compliance.timeZone);
      const lead = leadDays.parse(compliance.leadDays);
      // The detector uses this same IANA zone for the civil date calculation.
      new Intl.DateTimeFormat("en-US", { timeZone: zone });
      await current.recheck(signal);
      const now = z.iso.datetime().parse(compliance.now().toISOString());
      signal.throwIfAborted();
      return {
        companyId: snapshot.grant.companyId,
        now,
        timeZone: zone,
        leadDays: lead,
        occurrences: snapshot.items,
      };
    } catch {
      throw new Error("AGENT_INVOCATION_UNAVAILABLE");
    }
  };
}
