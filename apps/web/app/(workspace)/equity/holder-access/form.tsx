"use client";

import { useActionState, useEffect, useRef } from "react";
import type { LookupState, Notice, Review, ReviewState } from "./flow";
import type { Recipient } from "./server";

const messages: Record<Notice, string> = {
  invalid_recipient: "Enter a membership ID or an email address.",
  recipient_unavailable:
    "No unique current membership matches that entry in this company.",
  choose_stakeholder:
    "Choose a stakeholder from this company's posted records.",
  confirm: "Confirm the exact decision before submitting.",
  changed: "The record or access changed. Look up the recipient again.",
  denied: "Holder access administration is unavailable for this session.",
  unavailable:
    "Holder access could not be checked. Look up the recipient again.",
  uncertain:
    "The decision could not be verified and may have been recorded. Look up the recipient again to check the current assignment.",
  assigned: "Holder access assigned.",
  revoked: "Holder access revoked.",
};

const inputStyle =
  "w-full rounded-md border border-outline-subtle bg-surface px-3 py-2";

function Result({ notice }: { notice: Notice }) {
  return <p role="status">{messages[notice]}</p>;
}

function StartAgain({ children }: { children: string }) {
  return (
    <form action="/equity/holder-access" method="get">
      <button type="submit" className="oc-button w-fit">
        {children}
      </button>
    </form>
  );
}

function StepHeading({ children }: { children: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold">
      {children}
    </h2>
  );
}

function RecipientDetails({ recipient }: { recipient: Recipient }) {
  return (
    <>
      <dt className="font-medium">Recipient</dt>
      <dd className="break-all">{recipient.email ?? "Email unavailable"}</dd>
      <dt className="font-medium">Role</dt>
      <dd>{recipient.role}</dd>
      <dt className="font-medium">User ID</dt>
      <dd className="break-all">{recipient.user_id}</dd>
      <dt className="font-medium">Membership ID</dt>
      <dd className="break-all">{recipient.id}</dd>
    </>
  );
}

function ConfirmDecision({ review }: { review: Review }) {
  const [result, submit, pending] = useActionState(review.confirm, null);
  if (result && result !== "confirm") {
    return (
      <>
        <StepHeading>Decision result</StepHeading>
        <Result notice={result} />
        <StartAgain>Look up a recipient</StartAgain>
      </>
    );
  }

  const assigning = review.action === "assign";
  const button = assigning ? "Assign holder access" : "Revoke holder access";
  return (
    <>
      <StepHeading>
        {assigning ? "Review assignment" : "Review revocation"}
      </StepHeading>
      <dl className="grid gap-1">
        <RecipientDetails recipient={review.recipient} />
        <dt className="font-medium">Posted stakeholder</dt>
        <dd>{review.stakeholder.name}</dd>
        <dt className="font-medium">Stakeholder OCF ID</dt>
        <dd className="break-all">{review.stakeholder.ocfId}</dd>
        <dt className="font-medium">Posted stakeholder row ID</dt>
        <dd className="break-all">{review.stakeholder.id}</dd>
        <dt className="font-medium">Current assignment</dt>
        <dd>
          {review.mappingId
            ? review.recipientVerified
              ? "Assigned"
              : "Reserved. Recipient verification is unavailable."
            : "None"}
        </dd>
        {review.mappingId && (
          <>
            <dt className="font-medium">Mapping ID</dt>
            <dd className="break-all">{review.mappingId}</dd>
          </>
        )}
      </dl>
      <p>
        {assigning
          ? "The verified recipient will be able to view this stakeholder's holdings."
          : "The recipient will lose holder access for this stakeholder."}
      </p>
      <form action={submit} className="grid gap-3">
        <fieldset className="grid gap-3" disabled={pending}>
          <label className="flex items-start gap-2">
            <input type="checkbox" name="approved" value="yes" required />
            <span>I approve this exact holder access decision.</span>
          </label>
          <button
            type="submit"
            className="oc-button w-fit"
            data-variant="primary"
          >
            {button}
          </button>
        </fieldset>
        {pending && <p role="status">Verifying the decision…</p>}
        {result && <Result notice={result} />}
      </form>
      {!pending && <StartAgain>Cancel</StartAgain>}
    </>
  );
}

function ChooseStakeholder({
  lookup,
}: {
  lookup: Extract<LookupState, { kind: "choose" }>;
}) {
  const [review, submit, pending] = useActionState<ReviewState, FormData>(
    lookup.review,
    null,
  );
  if (review?.kind === "review") return <ConfirmDecision review={review} />;
  if (review?.kind === "notice" && review.notice !== "choose_stakeholder") {
    return (
      <>
        <StepHeading>Lookup result</StepHeading>
        <Result notice={review.notice} />
        <StartAgain>Look up a recipient</StartAgain>
      </>
    );
  }

  return (
    <>
      <StepHeading>Choose a posted stakeholder</StepHeading>
      <dl className="grid gap-1">
        <RecipientDetails recipient={lookup.recipient} />
        <dt className="font-medium">Current assignment</dt>
        <dd>None</dd>
      </dl>
      {lookup.stakeholders.length ? (
        <form action={submit} className="grid gap-3">
          <fieldset disabled={pending} className="grid gap-3">
            <div className="grid gap-1">
              <label htmlFor="holder-stakeholder">Posted stakeholder</label>
              <select
                id="holder-stakeholder"
                name="stakeholder"
                className={inputStyle}
                defaultValue=""
                required
              >
                <option value="" disabled>
                  Choose a stakeholder
                </option>
                {lookup.stakeholders.map(({ id, ocfId, name }) => (
                  <option key={id} value={id}>
                    {name} ({ocfId})
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="oc-button w-fit">
              Review assignment
            </button>
          </fieldset>
          {pending && <p role="status">Checking the stakeholder…</p>}
          {review?.kind === "notice" && <Result notice={review.notice} />}
        </form>
      ) : (
        <p>This company has no posted stakeholders.</p>
      )}
      {!pending && <StartAgain>Cancel</StartAgain>}
    </>
  );
}

export function HolderAccessForm({
  lookup,
}: {
  lookup: (previous: LookupState, form: FormData) => Promise<LookupState>;
}) {
  const [state, submit, pending] = useActionState(lookup, null);

  return (
    <section
      aria-label="Holder access decisions"
      className="grid max-w-xl gap-4"
    >
      {state?.kind === "choose" ? (
        <ChooseStakeholder lookup={state} />
      ) : state?.kind === "review" ? (
        <ConfirmDecision review={state} />
      ) : (
        <form action={submit} className="grid gap-3">
          <fieldset className="grid gap-3" disabled={pending}>
            <label className="grid gap-1">
              Recipient membership ID or email
              <input
                name="recipient"
                className={inputStyle}
                autoComplete="off"
                maxLength={320}
                required
              />
            </label>
            <button type="submit" className="oc-button w-fit">
              Look up recipient
            </button>
          </fieldset>
          {pending && <p role="status">Checking the current membership…</p>}
          {state?.kind === "notice" && <Result notice={state.notice} />}
        </form>
      )}
    </section>
  );
}
