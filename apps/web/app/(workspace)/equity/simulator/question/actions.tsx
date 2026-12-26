"use server";

import type { ReactNode } from "react";
import { SimulationResults } from "../../../../../components/equity/simulation-results/index.tsx";
import {
  createFinancingQuestionTransport,
  financingQuestionMode,
} from "../../../../../lib/agent/workspace-entry.ts";
import { getEquityLedgerSession } from "../../../../../lib/auth/session.ts";
import { proposeFinancingInputs } from "../../../../../lib/equity/simulator-question-interpretation.ts";
import type { QuestionProposal } from "../../../../../lib/equity/simulator-question.ts";
import { confirmSimulatorQuestion } from "../../../../../lib/equity/simulator-question-run.ts";
import {
  openSimulatorSession,
  simulatorSessionFingerprint,
} from "../../../../../lib/equity/simulator-session.ts";

const accessMessage =
  "Equity simulation is unavailable for your current session.";
const unsupportedMessage =
  "Use a priced-round question in the supported format. Remove any unrelated instructions.";
const agentMessage =
  "The agent could not propose inputs. Clear the agent option to use offline interpretation.";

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
  useAgent = false,
): Promise<QuestionReview> {
  const fromAgent = useAgent === true;
  const mode = financingQuestionMode();
  if (fromAgent && mode === "offline") return { message: agentMessage };

  const signal = AbortSignal.timeout(10_000);
  let opened;
  try {
    const transport = createFinancingQuestionTransport(mode);
    const actor = await getEquityLedgerSession(
      signal,
      () => {
        signal.throwIfAborted();
        transport.checkBeforeFetch();
      },
      transport.requestFetch,
    );
    if (actor.status !== "authorized") return { message: accessMessage };
    opened = await openSimulatorSession(
      actor,
      null,
      signal,
      simulatorSessionFingerprint(actor.bearer),
      transport,
    );
    signal.throwIfAborted();
    transport.checkBeforeFetch();
  } catch {
    return { message: accessMessage };
  }
  if (!opened.ok) return { message: accessMessage };

  const { binding } = opened;
  const interpreted = await proposeFinancingInputs(
    input,
    fromAgent,
    binding,
    AbortSignal.timeout(45_000),
  );
  if (interpreted.status === "unsupported")
    return { message: unsupportedMessage };
  if (interpreted.status === "agent_unavailable")
    return { message: agentMessage };
  if (interpreted.status === "denied") return { message: accessMessage };

  async function confirmAction(form: FormData): Promise<QuestionConfirmation> {
    "use server";
    let run;
    try {
      if (mode !== financingQuestionMode())
        return { message: accessMessage, reopen: true };
      const signal = AbortSignal.timeout(10_000);
      const transport = createFinancingQuestionTransport(mode);
      run = await confirmSimulatorQuestion(binding, form, signal, transport);
      signal.throwIfAborted();
      transport.checkBeforeFetch();
    } catch {
      return { message: accessMessage, reopen: true };
    }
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
