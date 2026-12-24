import { z } from "zod";

export const id = z.guid().refine((value) => value === value.toLowerCase());

export const timestamp = z.iso
  .datetime({ offset: true })
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u)
  .refine((value) => !value.startsWith("0000-"))
  .transform((value) => {
    const [seconds, fraction = ""] = value
      .replace(/(?:Z|\+00:00)$/u, "")
      .split(".");
    return seconds + "." + fraction.padEnd(6, "0") + "Z";
  });

export const pageSize = z.int().min(1).max(50);
const cursor = z.strictObject({ proposed_at: timestamp, action_id: id });
export const pageInput = z.strictObject({
  companyId: id,
  limit: pageSize.default(25),
  before: cursor.optional(),
});

export const actionInput = z.strictObject({ companyId: id, actionId: id });

const evidence = {
  evidence_document_id: id,
  evidence_document_version_id: id,
};
export const proposal = z.strictObject({
  company_id: id,
  action_id: id,
  run_id: id,
  actor_id: id,
  effect: z.literal("close_obligation"),
  obligation_id: id,
  obligation_revision: z.int().min(1).max(2_147_483_647),
  ...evidence,
  proposed_at: timestamp,
  expires_at: timestamp,
});

export const proposalProjection = proposal.strip();
export type Proposal = z.output<typeof proposal>;

const reviewer = {
  review_id: id,
  reviewer_id: id,
  reviewer_membership_id: id,
  reviewer_membership_updated_at: timestamp,
  reviewed_at: timestamp,
};
export const review = proposal.extend(reviewer);
export const reviewProjection = review.strip();
export type Review = z.output<typeof review>;

export const reviewReply = review.extend({
  membership_id: id,
  membership_updated_at: timestamp,
});

const command = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("approve") }),
  z.strictObject({ decision: z.literal("reject") }),
  z.strictObject({ decision: z.literal("edit"), ...evidence }),
]);
export type Command = z.output<typeof command>;

export const decisionInput = z.strictObject({ review, command });
export const recoveryInput = decisionInput.extend({
  decisionId: id.optional(),
});

const decisionKind = z.enum(["approve", "reject", "edit"]);
export const decisionReply = z.strictObject({
  company_id: id,
  action_id: id,
  review_id: id,
  decision_id: id,
  decided_by: id,
  membership_id: id,
  membership_updated_at: timestamp,
  decision: decisionKind,
  decided_at: timestamp,
  replacement_action_id: id.nullable(),
});

export const outcome = z
  .strictObject({
    company_id: id,
    action_id: id,
    review_id: id,
    reviewer_id: id,
    reviewed_at: timestamp,
    expires_at: timestamp,
    decision_id: id.nullable(),
    decided_by: id.nullable(),
    decision: decisionKind.nullable(),
    decided_at: timestamp.nullable(),
    replacement_action_id: id.nullable(),
    execution_id: id.nullable(),
    executed_at: timestamp.nullable(),
    status: z.enum([
      "pending",
      "approved",
      "executed",
      "rejected",
      "edited",
      "expired",
      "unavailable",
    ]),
  })
  .refine((row) => {
    if (row.decision_id === null) {
      if (row.decided_by || row.decision || row.decided_at) return false;
    } else if (
      row.decided_by !== row.reviewer_id ||
      !row.decision ||
      !row.decided_at ||
      row.decided_at < row.reviewed_at ||
      row.decided_at >= row.expires_at
    ) {
      return false;
    }
    if (
      (row.replacement_action_id !== null &&
        (row.decision !== "edit" ||
          row.replacement_action_id === row.action_id)) ||
      (row.execution_id === null) !== (row.executed_at === null) ||
      (row.executed_at !== null &&
        (!row.decided_at ||
          row.executed_at < row.decided_at ||
          row.executed_at >= row.expires_at)) ||
      (row.status === "executed") !== (row.execution_id !== null) ||
      (row.status === "rejected") !== (row.decision === "reject") ||
      (row.status === "edited") !== (row.decision === "edit")
    ) {
      return false;
    }
    if (row.status === "pending") return row.decision === null;
    if (row.status === "approved" || row.status === "executed")
      return row.decision === "approve";
    return true;
  });

export function orderedBefore(
  first: z.output<typeof cursor>,
  second: z.output<typeof cursor>,
) {
  return (
    first.proposed_at < second.proposed_at ||
    (first.proposed_at === second.proposed_at &&
      first.action_id < second.action_id)
  );
}

export function validProposalTimes(row: Proposal) {
  const expected = new Date(Date.parse(row.proposed_at) + 86_400_000);
  return (
    expected.toISOString().slice(0, -1) + row.proposed_at.slice(-4) ===
    row.expires_at
  );
}

/** T76's cursor is exclusive. Use the next key to read one exact tuple. */
export function afterProposalKey(key: z.output<typeof cursor>) {
  const hex = key.action_id.replaceAll("-", "");
  if (hex === "ffffffffffffffffffffffffffffffff") {
    const micros = Number(key.proposed_at.slice(-4, -1)) + 1;
    const millis = Date.parse(key.proposed_at) + Math.floor(micros / 1000);
    return {
      proposed_at:
        new Date(millis).toISOString().slice(0, -1) +
        String(micros % 1000).padStart(3, "0") +
        "Z",
      action_id: "00000000-0000-0000-0000-000000000000",
    };
  }

  const next = (BigInt("0x" + hex) + 1n).toString(16).padStart(32, "0");
  return {
    proposed_at: key.proposed_at,
    action_id: [
      next.slice(0, 8),
      next.slice(8, 12),
      next.slice(12, 16),
      next.slice(16, 20),
      next.slice(20),
    ].join("-"),
  };
}
