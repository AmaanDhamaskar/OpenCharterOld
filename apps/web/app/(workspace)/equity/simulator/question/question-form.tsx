"use client";

import {
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { Button } from "@opencharter/ui";
import {
  maxQuestionLength,
  type QuestionProposal,
} from "../../../../../lib/equity/simulator-question";
import type { proposeSimulatorQuestion, QuestionConfirmation } from "./actions";

type ProposeAction = typeof proposeSimulatorQuestion;
type Review = Extract<
  Awaited<ReturnType<ProposeAction>>,
  { proposal: QuestionProposal }
>;

function AmountField({
  label,
  name,
  value,
}: {
  label: string;
  name: string;
  value: string | null;
}) {
  return (
    <label className="grid gap-1 text-sm font-semibold">
      {label}
      <input
        name={name}
        defaultValue={value ?? ""}
        inputMode="decimal"
        maxLength={43}
        required
        className="oc-input"
      />
    </label>
  );
}

function TimingField({
  label,
  name,
  value,
}: {
  label: string;
  name: string;
  value: QuestionProposal["valuationBasis"];
}) {
  return (
    <label className="grid gap-1 text-sm font-semibold">
      {label}
      <select
        name={name}
        defaultValue={value ?? ""}
        required
        className="oc-input"
      >
        <option value="">Choose timing</option>
        <option value="pre-money">Pre-money</option>
        <option value="post-money">Post-money</option>
      </select>
    </label>
  );
}

function focusReviewHeading(node: HTMLHeadingElement | null) {
  node?.focus();
}

function ReviewForm({
  review,
  opening,
  onCancel,
}: {
  review: Review;
  opening: ReactNode;
  onCancel: () => void;
}) {
  const { proposal, confirmAction } = review;
  const [poolKind, setPoolKind] = useState(proposal.poolKind ?? "");
  const [confirmed, setConfirmed] = useState(false);
  const [outcome, setOutcome] = useState<QuestionConfirmation | null>(null);
  const [pending, startTransition] = useTransition();
  const needsInput = Object.values(proposal).includes(null);

  function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmed || pending) return;
    const form = new FormData(event.currentTarget);
    startTransition(async () => {
      try {
        setOutcome(await confirmAction(form));
      } catch {
        setOutcome({
          message: "Simulation is unavailable. Review a fresh proposal.",
          reopen: true,
        });
      }
      setConfirmed(false);
    });
  }

  if (outcome && "result" in outcome) {
    return (
      <div className="grid gap-4">
        <div tabIndex={-1} ref={(node) => node?.focus()}>
          {outcome.result}
        </div>
        <div>
          <Button type="button" onClick={onCancel}>
            Return to question
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={run}
      className="grid gap-4"
      aria-labelledby="review-question-title"
      aria-busy={pending}
    >
      <h2
        id="review-question-title"
        className="text-lg font-semibold"
        tabIndex={-1}
        ref={focusReviewHeading}
      >
        Review proposed inputs
      </h2>
      {opening}
      <p>
        This priced round issues new preferred shares. The lead check comes from
        the round total. Other investors receive the remaining whole shares.
      </p>
      {needsInput && (
        <p role="status">
          Complete the blank fields to resolve missing or ambiguous terms.
        </p>
      )}
      <fieldset
        disabled={pending || outcome?.reopen}
        className="grid gap-3 sm:grid-cols-2"
        onChange={() => setConfirmed(false)}
      >
        <legend className="sr-only">Financing terms</legend>
        <AmountField
          label="Round size (USD)"
          name="cash"
          value={proposal.cash}
        />
        <AmountField
          label="Valuation (USD)"
          name="valuation"
          value={proposal.valuation}
        />
        <TimingField
          label="Valuation basis"
          name="valuationBasis"
          value={proposal.valuationBasis}
        />
        <AmountField
          label="Lead check (USD)"
          name="leadCash"
          value={proposal.leadCash}
        />
        <label className="grid gap-1 text-sm font-semibold">
          Pool adjustment
          <select
            name="poolKind"
            value={poolKind}
            onChange={(event) => setPoolKind(event.target.value)}
            required
            className="oc-input"
          >
            <option value="">Choose adjustment</option>
            <option value="fixed">Fixed share increase</option>
            <option value="minimum">
              Minimum available percentage at close
            </option>
          </select>
        </label>
        <AmountField
          key={poolKind}
          label={
            poolKind === "minimum"
              ? "Minimum available pool (%)"
              : "Pool shares to add"
          }
          name="poolValue"
          value={poolKind === proposal.poolKind ? proposal.poolValue : null}
        />
        <TimingField
          label="Pool top-up timing"
          name="poolTiming"
          value={proposal.poolTiming}
        />
        {poolKind === "minimum" && (
          <p className="sm:col-span-2">
            The simulator adds pool shares only if needed to meet the minimum at
            close. If the existing reserve already meets it, the simulator adds
            zero pool shares. The closing percentage can exceed the minimum.
          </p>
        )}
      </fieldset>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          name="confirmed"
          value="yes"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          disabled={pending || outcome?.reopen}
          required
        />
        I confirm these inputs for a hypothetical simulation.
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          disabled={!confirmed || pending || outcome?.reopen}
        >
          {pending ? "Running simulation…" : "Run confirmed simulation"}
        </Button>
        <Button type="button" onClick={onCancel} disabled={pending}>
          Cancel proposal
        </Button>
      </div>
      {outcome && <p role="alert">{outcome.message}</p>}
    </form>
  );
}

export function QuestionForm({
  proposeAction,
  agentAvailable,
  opening,
}: {
  proposeAction: ProposeAction;
  agentAvailable: boolean;
  opening: ReactNode;
}) {
  const [question, setQuestion] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const restoreFocus = useRef(false);

  function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setMessage("");
    const useAgent =
      new FormData(event.currentTarget).get("useAgent") === "yes";
    startTransition(async () => {
      try {
        const next = await proposeAction(question, useAgent);
        if ("message" in next) setMessage(next.message);
        else setReview(next);
      } catch {
        setMessage("Question interpretation is unavailable. Try again.");
      }
    });
  }

  if (review) {
    return (
      <ReviewForm
        review={review}
        opening={opening}
        onCancel={() => {
          restoreFocus.current = true;
          setReview(null);
        }}
      />
    );
  }

  return (
    <form
      onSubmit={propose}
      className="grid max-w-2xl gap-3"
      aria-label="Financing question"
      aria-busy={pending}
    >
      {opening}
      <label htmlFor="financing-question" className="text-sm font-semibold">
        Financing question
      </label>
      <textarea
        id="financing-question"
        className="oc-input"
        rows={4}
        required
        maxLength={maxQuestionLength}
        aria-describedby="financing-question-example"
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
        readOnly={pending}
        ref={(node) => {
          if (node && restoreFocus.current) {
            node.focus();
            restoreFocus.current = false;
          }
        }}
      />
      <p id="financing-question-example">
        Try “What happens if we raise $5m at $15m pre-money, add 500,000 pool
        shares pre-money, and allocate $4m to the lead investor?”
      </p>
      {agentAvailable && (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            name="useAgent"
            value="yes"
            disabled={pending}
          />
          Use the agent to propose inputs. The question may be sent to the
          configured model provider.
        </label>
      )}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Preparing inputs…" : "Propose inputs"}
        </Button>
      </div>
      {message && <p role="alert">{message}</p>}
    </form>
  );
}
