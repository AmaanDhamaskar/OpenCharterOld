"use server";

import type { ReactNode } from "react";
import { SimulationResults } from "../../../../../components/equity/simulation-results";
import { getEquityLedgerSession } from "../../../../../lib/auth/session";
import {
  interpretFinancingQuestion,
  type QuestionProposal,
} from "../../../../../lib/equity/simulator-question";
import { confirmSimulatorQuestion } from "../../../../../lib/equity/simulator-question-run";
import { openSimulatorSession } from "../../../../../lib/equity/simulator-session";

const accessMessage =
  "Equity simulation is unavailable for your current session.";
const unsupportedMessage =
  "Use a priced-round question in the supported format. Remove any unrelated instructions.";

type QuestionFailure = { message: string; reopen?: boolean };
export type QuestionConfirmation = { result: ReactNode } | QuestionFailure;

type QuestionReview =
  | { message: string }
  | {
      proposal: QuestionProposal;
      confirmAction: (form: FormData) => Promise<QuestionConfirmation>;
    };

export async function proposeSimulatorQuestion(
  input: unknown,
): Promise<QuestionReview> {
  const signal = AbortSignal.timeout(10_000);
  let opened;
  try {
    const actor = await getEquityLedgerSession(signal, () =>
      signal.throwIfAborted(),
    );
    if (actor.status !== "authorized") return { message: accessMessage };
    opened = await openSimulatorSession(actor, null, signal);
  } catch {
    return { message: accessMessage };
  }
  if (!opened.ok) return { message: accessMessage };

  const interpreted = await interpretFinancingQuestion(input);
  if (interpreted.status === "unsupported")
    return { message: unsupportedMessage };
  const { binding } = opened;

  async function confirmAction(form: FormData): Promise<QuestionConfirmation> {
    "use server";
    const run = await confirmSimulatorQuestion(
      binding,
      form,
      AbortSignal.timeout(10_000),
    );
    if (run.ok) return { result: <SimulationResults result={run.result} /> };
    if (run.code === "changed") {
      return {
        message: "The Equity opening changed. Review a fresh proposal.",
        reopen: true,
      };
    }
    if (run.code === "invalid_scenario_input") {
      return {
        message: "Complete and confirm the terms using the stated units.",
      };
    }
    if (run.code === "invalid_scenario_terms") {
      return {
        message:
          "The engine could not reconcile these terms. Review the valuation, pool and allocation.",
      };
    }
    return { message: accessMessage, reopen: true };
  }

  return { proposal: interpreted.proposal, confirmAction };
}
