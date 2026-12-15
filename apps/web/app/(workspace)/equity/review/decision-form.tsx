"use client";

import { Button } from "@opencharter/ui";
import { useActionState } from "react";

type Decision = "approve" | "reject";
export type DecisionNotice = {
  message: string;
  revision?: string;
  recovery?: Decision;
  recoverAction?: Decide;
};

type Decide = (choice: Decision) => Promise<DecisionNotice>;

function Recovery({
  choice,
  message,
  recoverAction,
}: {
  choice: Decision;
  message: string;
  recoverAction: Decide;
}) {
  const [notice, lookup, pending] = useActionState(
    async (): Promise<DecisionNotice> => {
      try {
        return await recoverAction(choice);
      } catch {
        return { message: "Decision unconfirmed.", recovery: choice };
      }
    },
    { message, recovery: choice },
  );

  return (
    <div className="grid gap-2">
      {notice.recovery && (
        <form action={lookup}>
          <Button type="submit" disabled={pending}>
            Check recorded outcome
          </Button>
        </form>
      )}
      <p role="status">
        {pending ? "Checking recorded receipts…" : notice.message}
        {notice.revision && <> Ledger revision {notice.revision}.</>}
      </p>
    </div>
  );
}

export function DecisionForm({
  revision,
  decideAction,
  recoverAction,
}: {
  revision: string;
  decideAction: Decide;
  recoverAction: Decide;
}) {
  const [notice, submit, pending] = useActionState(
    async (
      _previous: DecisionNotice | null,
      data: FormData,
    ): Promise<DecisionNotice | null> => {
      const choice = data.get("decision");
      if (choice !== "approve" && choice !== "reject")
        return { message: "Choose approval or rejection." };
      try {
        return await decideAction(choice);
      } catch {
        return { message: "Decision unconfirmed.", recovery: choice };
      }
    },
    null,
  );

  return (
    <section
      aria-labelledby="posting-decision-heading"
      className="grid gap-3 border-t border-outline-subtle pt-4"
    >
      <h3 id="posting-decision-heading" className="text-base font-semibold">
        Posting decision
      </h3>
      {!notice && (
        <form action={submit} className="grid gap-3">
          <fieldset disabled={pending} className="grid gap-2">
            <legend className="mb-2">
              Choose a decision for this exact request
            </legend>
            <label className="flex items-baseline gap-2">
              <input
                type="radio"
                name="decision"
                value="approve"
                required
                className="focus-visible:outline-2 focus-visible:outline-accent"
              />
              <span>Approve and post ledger revision {revision}.</span>
            </label>
            <label className="flex items-baseline gap-2">
              <input
                type="radio"
                name="decision"
                value="reject"
                required
                className="focus-visible:outline-2 focus-visible:outline-accent"
              />
              <span>
                Reject and close this request without posting changes.
              </span>
            </label>
          </fieldset>
          <Button
            type="submit"
            variant="primary"
            className="w-fit"
            disabled={pending}
          >
            Confirm decision
          </Button>
        </form>
      )}
      {notice?.recovery ? (
        <Recovery
          choice={notice.recovery}
          message={notice.message}
          recoverAction={notice.recoverAction ?? recoverAction}
        />
      ) : (
        <p role="status">
          {pending ? "Checking the decision and ledger…" : notice?.message}
          {notice?.revision && <> Ledger revision {notice.revision}.</>}
        </p>
      )}
    </section>
  );
}
