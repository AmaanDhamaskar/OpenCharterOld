"use client";

import { Button } from "@opencharter/ui";
import { useActionState } from "react";
import type { GrantPacketDecision } from "../../../../../../lib/equity/grant-packet";

const messages: Record<GrantPacketDecision, string> = {
  declined: "You declined this request. The draft remains available.",
  denied: "This review requires current administrator access.",
  changed:
    "The packet or your access changed. Reload to review the current draft.",
  incomplete: "A recipient and both evidence versions are required.",
  signing_unavailable:
    "Signing is unavailable. Your confirmation did not record a signature approval or create a request.",
};

export function PacketReviewForm({
  reviewAction,
}: {
  reviewAction: (form: FormData) => Promise<GrantPacketDecision>;
}) {
  const [message, submit, pending] = useActionState(
    async (_previous: string | null, form: FormData) => {
      try {
        return messages[await reviewAction(form)];
      } catch {
        return "Grant packet review is unavailable.";
      }
    },
    null,
  );

  return (
    <form action={submit} aria-label="Review signature request">
      <p>
        Confirm that the listed recipient and exact document version match your
        intended signature request.
      </p>
      <div className="my-2 flex flex-wrap gap-2">
        <Button
          type="submit"
          name="decision"
          value="confirm"
          disabled={pending}
        >
          Confirm draft review
        </Button>
        <Button
          type="submit"
          name="decision"
          value="decline"
          variant="quiet"
          disabled={pending}
        >
          Decline
        </Button>
      </div>
      <p role="status">{message}</p>
    </form>
  );
}
