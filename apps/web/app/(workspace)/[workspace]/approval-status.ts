import type { ApprovalOutcome } from "./approval-actions";

export const approvalStatus = {
  pending: {
    text: "No decision was visible in the latest receipt.",
    canCheck: true,
  },
  approved: {
    text: "Approval recorded. Execution is unconfirmed.",
    canCheck: true,
  },
  executed: {
    text: "Execution confirmed. The obligation was completed.",
    canCheck: false,
  },
  rejected: { text: "Rejection recorded.", canCheck: false },
  superseded: {
    text: "Edit recorded. The replacement requires a separate review.",
    canCheck: false,
  },
  expired: {
    text: "The approval window expired. Execution is unconfirmed.",
    canCheck: true,
  },
  unavailable: {
    text: "Decision or execution could not be confirmed. The proposal or your access may have changed.",
    canCheck: true,
  },
} satisfies Record<
  ApprovalOutcome["status"],
  { text: string; canCheck: boolean }
>;
