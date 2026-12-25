import { closureApprovalProposalSchema } from "@opencharter/agent";
import { z } from "zod";
import { closureReceipt } from "../../actions/schema.ts";
import { decodeUniqueJson } from "../../journal/rpc-json.ts";
import type { manifestSchema } from "../../journal/schema.ts";
import { micros } from "../../resume/history.ts";

const proposal = closureApprovalProposalSchema.shape;
const id = proposal.action_id;
const timestamp = proposal.proposed_at;
const maxActions = 32;
export const maxActionReceiptBytes = 64 * 1024;

const action = z.strictObject({
  action_id: id,
  effect: proposal.effect,
  obligation_id: id,
  obligation_revision: proposal.obligation_revision,
  evidence_document_id: id,
  evidence_document_version_id: id,
  proposed_at: timestamp,
  expires_at: timestamp,
  status: z.enum([
    "pending",
    "approved",
    "rejected",
    "edited",
    "expired",
    "cancelled",
    "executed",
    "unavailable",
  ]),
  review_id: id.nullable(),
  reviewed_at: timestamp.nullable(),
  decision_id: id.nullable(),
  decision: z.enum(["approve", "reject", "edit"]).nullable(),
  decided_at: timestamp.nullable(),
  decided_by: id.nullable(),
  replacement_action_id: id.nullable(),
  job_id: id.nullable(),
  job_status: z
    .enum(["queued", "leased", "succeeded", "failed", "cancelled"])
    .nullable(),
  execution_id: id.nullable(),
  executed_at: timestamp.nullable(),
  executed_obligation_revision:
    closureReceipt.shape.obligation_revision.nullable(),
});

const chain = z.strictObject({
  company_id: id,
  run_id: id,
  request_id: id,
  actions: z.array(action).min(1).max(maxActions),
});

export type ActionReceipt = z.output<typeof action>;
type Proposal = z.output<typeof closureApprovalProposalSchema>;
type RunStatus = z.output<typeof manifestSchema>["run_status"];

export function invalid(): never {
  throw new Error("AGENT_HISTORY_ACTIONS_INVALID");
}

const statusByDecision = {
  approve: ["approved", "executed", "expired", "cancelled", "unavailable"],
  reject: ["rejected"],
  edit: ["edited"],
  undecided: ["pending", "expired", "cancelled", "unavailable"],
} satisfies Record<string, ActionReceipt["status"][]>;

function checkAction(receipt: ActionReceipt, runStatus: RunStatus) {
  const proposed = micros(receipt.proposed_at);
  const expires = micros(receipt.expires_at);
  if (expires - proposed !== 86_400_000_000n) invalid();

  const decided = receipt.decision !== null;
  const decidedFields = [
    receipt.review_id,
    receipt.reviewed_at,
    receipt.decision_id,
    receipt.decided_at,
    receipt.decided_by,
    receipt.job_id,
    receipt.job_status,
  ];
  const { status, reviewed_at, decided_at, executed_at, job_status } = receipt;
  const hasReplacement = receipt.replacement_action_id !== null;
  const cancelled = runStatus === "cancelled" || job_status === "cancelled";
  const settledRun = runStatus === "succeeded" || runStatus === "failed";
  const allowed: ActionReceipt["status"][] =
    statusByDecision[receipt.decision ?? "undecided"];
  if (
    decidedFields.some((value) => (value !== null) !== decided) ||
    !allowed.includes(status) ||
    (status === "edited") !== hasReplacement ||
    (cancelled &&
      (status === "approved" ||
        status === "pending" ||
        status === "unavailable" ||
        status === "expired")) ||
    (settledRun && !cancelled && status === "cancelled") ||
    (runStatus === "failed" && (status === "pending" || status === "approved"))
  ) {
    invalid();
  }

  if (
    reviewed_at !== null &&
    decided_at !== null &&
    (micros(reviewed_at) < proposed ||
      micros(decided_at) < micros(reviewed_at) ||
      micros(decided_at) >= expires)
  ) {
    invalid();
  }

  const executed = status === "executed";
  const executionFields = [
    receipt.execution_id,
    executed_at,
    receipt.executed_obligation_revision,
  ];
  if (
    executionFields.some((value) => (value !== null) !== executed) ||
    (executed &&
      (!executed_at ||
        !decided_at ||
        micros(executed_at) < micros(decided_at) ||
        micros(executed_at) >= expires ||
        receipt.executed_obligation_revision !==
          receipt.obligation_revision + 1))
  ) {
    invalid();
  }
}

const uniqueFields = [
  "action_id",
  "review_id",
  "decision_id",
  "job_id",
  "execution_id",
] as const;

export function checkReceiptChain(
  body: string,
  proposal: Proposal,
  runStatus: RunStatus,
) {
  if (
    typeof body !== "string" ||
    Buffer.byteLength(body) > maxActionReceiptBytes
  ) {
    invalid();
  }
  const result = chain.parse(
    decodeUniqueJson(body, true, {
      depth: 3,
      tokens: 2048,
      integer: /^(?:0|[1-9][0-9]{0,9})$/u,
    }),
  );
  const { actions } = result;
  const [root] = actions;
  if (
    result.company_id !== proposal.company_id ||
    result.run_id !== proposal.run_id ||
    result.request_id !== proposal.requestId ||
    root.action_id !== proposal.action_id ||
    root.evidence_document_id !== proposal.evidence_document_id ||
    root.evidence_document_version_id !==
      proposal.evidence_document_version_id ||
    micros(root.proposed_at) !== micros(proposal.proposed_at) ||
    micros(root.expires_at) !== micros(proposal.expires_at)
  ) {
    invalid();
  }

  const documents = new Map<string, string>();
  for (const [index, receipt] of actions.entries()) {
    checkAction(receipt, runStatus);
    const next = actions[index + 1];
    const document = documents.get(receipt.evidence_document_version_id);
    if (
      receipt.obligation_id !== proposal.obligation_id ||
      receipt.obligation_revision !== proposal.obligation_revision ||
      receipt.replacement_action_id !== (next?.action_id ?? null) ||
      (document !== undefined && document !== receipt.evidence_document_id) ||
      (next &&
        (!receipt.decided_at ||
          micros(next.proposed_at) !== micros(receipt.decided_at) ||
          next.evidence_document_version_id ===
            receipt.evidence_document_version_id))
    ) {
      invalid();
    }
    documents.set(
      receipt.evidence_document_version_id,
      receipt.evidence_document_id,
    );
  }

  for (const field of uniqueFields) {
    const identities = actions
      .map((receipt) => receipt[field])
      .filter((value) => value !== null);
    if (new Set(identities).size !== identities.length) invalid();
  }
  return actions;
}
