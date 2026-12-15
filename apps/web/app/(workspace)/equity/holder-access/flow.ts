import type { Recipient, Stakeholder } from "./server";

export type Notice =
  | "invalid_recipient"
  | "recipient_unavailable"
  | "choose_stakeholder"
  | "confirm"
  | "changed"
  | "denied"
  | "unavailable"
  | "uncertain"
  | "assigned"
  | "revoked";

export type ConfirmAction = (
  previous: Notice | null,
  form: FormData,
) => Promise<Notice>;

export type Review = {
  kind: "review";
  recipient: Recipient;
  stakeholder: Stakeholder;
  action: "assign" | "revoke";
  mappingId: string | null;
  recipientVerified: boolean | null;
  confirm: ConfirmAction;
};

export type ReviewState = Review | { kind: "notice"; notice: Notice } | null;
export type LookupState =
  | ReviewState
  | {
      kind: "choose";
      recipient: Recipient;
      stakeholders: Stakeholder[];
      review: (previous: ReviewState, form: FormData) => Promise<ReviewState>;
    };
