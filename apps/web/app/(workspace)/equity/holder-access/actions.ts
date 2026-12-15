import "server-only";

import {
  decideHolderMapping,
  HolderMappingError,
} from "../../../../lib/equity/holder-mapping";
import { EquityLedgerReadError } from "../../../../lib/equity/ledger-read";
import type { LookupState, Notice, Review, ReviewState } from "./flow";
import {
  openHolderAccess,
  parseRecipient,
  parseStakeholder,
  reopenRecipient,
  type ReviewBinding,
  type Stakeholder,
} from "./server";

function failure(error: unknown): Notice {
  if (
    error instanceof HolderMappingError ||
    error instanceof EquityLedgerReadError
  ) {
    if (error.code === "changed") return "changed";
    if (error.code === "forbidden" || error.code === "unauthenticated")
      return "denied";
  }
  if (error instanceof HolderMappingError && error.code === "uncertain")
    return "uncertain";
  return "unavailable";
}

function makeReview(
  binding: ReviewBinding,
  stakeholder: Stakeholder,
  mappingId: string | null,
  recipientVerified: boolean | null,
): Review {
  const action = mappingId === null ? "assign" : "revoke";

  async function confirm(
    _previous: Notice | null,
    form: FormData,
  ): Promise<Notice> {
    "use server";

    if (!(form instanceof FormData)) return "confirm";
    const approval = form.getAll("approve");
    if (approval.length !== 1 || approval[0] !== "yes") return "confirm";
    try {
      const workspace = await reopenRecipient(binding);
      const { mapping } = await workspace.readMapping(binding.recipient);
      if (
        (mapping?.mapping_id ?? null) !== mappingId ||
        (mapping?.recipient_verified ?? null) !== recipientVerified ||
        (mapping && mapping.stakeholder_id !== stakeholder.id) ||
        !workspace.stakeholders.some(({ id }) => id === stakeholder.id)
      )
        return "changed";

      await decideHolderMapping(
        {
          ...workspace.actor,
          recipient_id: binding.recipient.user_id,
          recipient_membership_id: binding.recipient.id,
          recipient_membership_updated_at: binding.recipient.updated_at,
          stakeholder_id: stakeholder.id,
          expected_revision: binding.revision,
          action,
          mapping_id: mappingId,
          approved: true,
        },
        workspace.signal,
      );
      return action === "assign" ? "assigned" : "revoked";
    } catch (error) {
      return failure(error);
    }
  }

  return {
    kind: "review",
    recipient: binding.recipient,
    stakeholder,
    action,
    mappingId,
    recipientVerified,
    confirm,
  };
}

function chooseStakeholder(
  binding: ReviewBinding,
  stakeholders: Stakeholder[],
): LookupState {
  async function review(
    _previous: ReviewState,
    form: FormData,
  ): Promise<ReviewState> {
    "use server";

    const target = parseStakeholder(form);
    if (!target.success)
      return { kind: "notice", notice: "choose_stakeholder" };
    try {
      const workspace = await reopenRecipient(binding);
      const { mapping } = await workspace.readMapping(binding.recipient);
      if (mapping) return { kind: "notice", notice: "changed" };

      const stakeholder = workspace.stakeholders.find(
        ({ id }) => id === target.data,
      );
      if (!stakeholder) return { kind: "notice", notice: "choose_stakeholder" };
      return makeReview(binding, stakeholder, null, null);
    } catch (error) {
      return { kind: "notice", notice: failure(error) };
    }
  }

  return { kind: "choose", recipient: binding.recipient, stakeholders, review };
}

export async function lookupHolderAccess(
  _previous: LookupState,
  form: FormData,
): Promise<LookupState> {
  "use server";

  const lookup = parseRecipient(form);
  if (!lookup) return { kind: "notice", notice: "invalid_recipient" };

  try {
    const workspace = await openHolderAccess();
    const recipient = await workspace.findRecipient(lookup.field, lookup.value);
    if (!recipient) return { kind: "notice", notice: "recipient_unavailable" };
    const { mapping, revision } = await workspace.readMapping(recipient);
    const binding = {
      ledger: workspace.selection,
      sessionFingerprint: workspace.sessionFingerprint,
      recipient,
      revision,
    };

    if (!mapping) return chooseStakeholder(binding, workspace.stakeholders);

    const stakeholder = workspace.stakeholders.find(
      ({ id }) => id === mapping.stakeholder_id,
    );
    if (!stakeholder) return { kind: "notice", notice: "changed" };
    return makeReview(
      binding,
      stakeholder,
      mapping.mapping_id,
      mapping.recipient_verified,
    );
  } catch (error) {
    return { kind: "notice", notice: failure(error) };
  }
}
