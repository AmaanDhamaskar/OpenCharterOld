"use server";

import type { ReactNode } from "react";
import { SimulationResults } from "../../../../../components/equity/simulation-results/index.tsx";
import {
  financingQuestionMode,
  withAgentPageTransport,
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

  let opened;
  try {
    opened = await withAgentPageTransport(
      undefined,
      new AbortController().signal,
      async ({ signal, ...transport }) => {
        const actor = await getEquityLedgerSession(
          signal,
          transport.checkBeforeFetch,
          transport.requestFetch,
        );
        transport.checkBeforeFetch();
        if (actor.status !== "authorized") return null;
        return openSimulatorSession(
          actor,
          null,
          signal,
          simulatorSessionFingerprint(actor.bearer),
          transport,
        );
      },
      mode,
    );
  } catch {
    return { message: accessMessage };
  }
  if (!opened?.ok) return { message: accessMessage };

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
      if (mode !== financingQuestionMode()) {
        return {
          message:
            "The financing question mode changed. Review a fresh proposal.",
          reopen: true,
        };
      }
      run = await withAgentPageTransport(
        undefined,
        new AbortController().signal,
        ({ signal, ...transport }) =>
          confirmSimulatorQuestion(binding, form, signal, transport),
        mode,
      );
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
