import type { SweepAdapters } from "@opencharter/agent";
import {
  generateCompanyKey,
  loadMasterKey,
  sealDocumentPayload,
} from "@opencharter/signing";
import { vi } from "vitest";
import {
  instrument,
  rowId,
  scan,
  scope,
  targetBatch,
} from "../../../../../packages/agent/src/sweeps/integrity/integrity.fixture.ts";
import { serializeExtractionPayloads } from "../../documents/extraction-payloads.ts";
import { extractTermProposals } from "../../documents/proposals.ts";
import { sealTermDecisionPayload } from "../../documents/term-decision-payloads.ts";
import { createOwnedSweepReader } from "../invocations/sweep-facts.ts";
import type {
  ComplianceSweepItem,
  EquitySweepItem,
  SweepFactCall,
  SweepPage,
} from "../invocations/sweep-facts-schema.ts";
import { createSweepDetectorInputReader } from "./detector-inputs.ts";

export const id = (suffix: number) =>
  `00000000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;

const source = {
  companyId: scope.companyId,
  documentId: instrument.document_id,
  versionId: instrument.document_version_id,
};
export const decisionIds = [id(90), id(91)];

export function encryptedReview(
  secondLine = "Valuation Cap: USD 5,000,000",
  secondAction: "dismiss" | "confirm" = "dismiss",
  firstLine = "Purchase Amount: USD 9,007,199,254,740,993.0600",
) {
  const masterKey = generateCompanyKey();
  const key = generateCompanyKey();
  vi.stubEnv("APP_ENCRYPTION_KEY", masterKey.toString("base64"));
  masterKey.fill(0);
  const companyKeys = loadMasterKey();
  const wrappedKey = companyKeys.wrapCompanyKey(source.companyId, key);
  const pages = [
    { page: 1, text: firstLine },
    { page: 2, text: secondLine },
  ];
  const proposals = extractTermProposals(pages);
  const dbScope = {
    company_id: scope.companyId,
    ...instrument,
  };
  const { metadata, textBytes, suggestionsBytes } = serializeExtractionPayloads(
    pages,
    proposals,
    "text",
  );
  const derivative = (purpose: "text" | "suggestions", bytes: Buffer) => ({
    ...dbScope,
    ...metadata,
    derivative: purpose,
    wrapped_key: wrappedKey,
    encrypted_payload: sealDocumentPayload(key, { ...source, purpose }, bytes),
  });
  const decision = (proposalIndex: number, action: "confirm" | "dismiss") => {
    const context = {
      ...source,
      purpose: "decision",
      decisionId: decisionIds[proposalIndex],
      actorId: id(92),
      proposalIndex,
      action,
    } as const;
    return {
      decision_id: context.decisionId,
      proposal_index: context.proposalIndex,
      actor_id: context.actorId,
      action,
      created_at: scope.membershipUpdatedAt,
      decision_envelope: sealTermDecisionPayload(key, context, proposals, {
        action,
      }),
    };
  };
  try {
    const { page_count, proposal_count } = metadata;
    return {
      companyKeys,
      receipts: {
        status: {
          ...dbScope,
          page_count,
          proposal_count,
          is_current: true,
          status: "ready",
          has_pdf: false,
        },
        text: derivative("text", textBytes),
        suggestions: derivative("suggestions", suggestionsBytes),
        decisions: {
          ...dbScope,
          wrapped_key: wrappedKey,
          decisions: [decision(0, "confirm"), decision(1, secondAction)],
        },
      },
    };
  } finally {
    key.fill(0);
    textBytes.fill(0);
    suggestionsBytes.fill(0);
  }
}

type Material = keyof ReturnType<typeof encryptedReview>["receipts"];

export function equityFacts(multiple = false) {
  const { snapshot } = (multiple ? targetBatch() : scan()).ledger;
  const items: EquitySweepItem[] = snapshot.objects.map((row, index) => {
    const evidence = snapshot.postedEvidence[index - 2];
    return {
      row: { ...row, source: "native" },
      transaction: evidence
        ? {
            selected: true,
            consent_linked: false,
            instrument_status: "current",
            suppress_instrument_finding: false,
            instrument: evidence.instrument,
            review_available: row.id === rowId,
          }
        : null,
    };
  });
  return {
    items,
    ledgerRevision: snapshot.revision,
    targets: null as SweepPage["targets"],
  };
}

export function complianceFacts() {
  const occurrence: ComplianceSweepItem = {
    companyId: scope.companyId,
    obligationId: id(40),
    workspace: "compliance",
    privileged: false,
    sourceType: "manual",
    status: "open",
    revision: 7,
    dueOn: "2027-01-02",
    reviewerRole: "finance",
    ruleReference: "Synthetic rule",
    sourceCitation: "Synthetic source",
    lastReviewedOn: "2026-12-01",
  };
  return {
    items: [occurrence],
    ledgerRevision: null,
    targets: [{ kind: "obligation", id: id(40) }] as SweepPage["targets"],
  };
}

export function ownedFacts(
  facts: ReturnType<typeof equityFacts> | ReturnType<typeof complianceFacts>,
  review?: ReturnType<typeof encryptedReview>,
) {
  const controller = new AbortController();
  const equity = facts.ledgerRevision !== null;
  const workspace = equity ? "equity" : "compliance";
  const jobKind = equity ? "record_integrity_sweep" : "compliance_sweep";
  const owner = {
    company_id: scope.companyId,
    run_id: id(42),
    job_id: id(43),
    attempt: 1,
    invocation_id: id(44),
    job_kind: jobKind,
  } as const;
  const binding: SweepAdapters["binding"] = {
    companyId: scope.companyId,
    userId: scope.userId,
    membershipId: scope.membershipId,
    membershipUpdatedAt: scope.membershipUpdatedAt,
    runId: owner.run_id,
    jobId: owner.job_id,
    attempt: owner.attempt,
    workspace,
  };
  const state: {
    revision: string;
    now: number;
    expires: number;
    afterReview(material: Material): void;
    afterUnwrap(): void;
  } = {
    revision: "f".repeat(64),
    now: 0,
    expires: 10_000,
    afterReview: () => undefined,
    afterUnwrap: () => undefined,
  };
  const calls: SweepFactCall[] = [];
  const receipts: Partial<Record<Material, unknown>> = { ...review?.receipts };
  const companyBuffers: Buffer[] = [];
  let pin: string | undefined;

  const readSweepFacts = createOwnedSweepReader({
    owner,
    async exchange(call) {
      calls.push(call);
      if (call.operation === "readSweepReview") {
        const { p_material } = call.args;
        state.afterReview(p_material);
        return receipts[p_material];
      }
      const { p_offset: offset, p_limit: limit } = call.args;
      const end = offset + limit;
      return {
        ...owner,
        actor_id: scope.userId,
        membership_id: scope.membershipId,
        membership_updated_at: scope.membershipUpdatedAt,
        role: "admin",
        workspace_scopes: [workspace],
        workspace,
        task: equity ? "record_integrity" : "compliance_deadlines",
        schedule_id: id(45),
        schedule_version: "9007199254740993",
        targets: facts.targets,
        ledger_revision: facts.ledgerRevision,
        revision: state.revision,
        offset,
        next_offset: end < facts.items.length ? end : null,
        complete: end >= facts.items.length,
        items: facts.items.slice(offset, end),
      };
    },
    privateValues: [],
    pinEnrollment(currentPin) {
      if (pin && pin !== currentPin) throw new Error("changed enrollment");
      pin = currentPin;
    },
    track(work) {
      return work();
    },
    check() {
      controller.signal.throwIfAborted();
      if (state.now >= state.expires) throw new Error("expired authority");
    },
  });
  const companyKeys = {
    unwrapCompanyKey: vi.fn((companyId: string, envelope: unknown) => {
      if (!review) throw new Error("unexpected Vault unwrap");
      const key = review.companyKeys.unwrapCompanyKey(companyId, envelope);
      companyBuffers.push(key);
      state.afterUnwrap();
      return key;
    }),
  };

  return {
    readCurrent: createSweepDetectorInputReader({
      binding,
      readSweepFacts,
      companyKeys,
      compliance: {
        now: () => new Date("2027-01-02T03:30:00.000Z"),
        timeZone: "America/New_York",
        leadDays: 1,
      },
    }),
    readSweepFacts,
    companyKeys,
    companyBuffers,
    binding,
    controller,
    receipts,
    calls,
    state,
  };
}
