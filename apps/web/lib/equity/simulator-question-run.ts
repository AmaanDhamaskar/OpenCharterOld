import "server-only";

import {
  SCENARIO_ENGINE_VERSION,
  type SimulationEnvelope,
} from "@opencharter/equity/server";
import type { EquityLedgerTransport } from "./ledger-read.ts";
import {
  parseQuestionConfirmation,
  shiftQuestionDecimal,
} from "./simulator-question.ts";
import {
  runSimulatorSession,
  type SimulatorBinding,
} from "./simulator-session.ts";

export const questionOpening = {
  kind: "hypothetical",
  basisClassId: "common",
  fullyDilutedShares: "10000000",
  holders: [{ id: "founders", shares: "9000000" }],
  classes: [
    { id: "common", shares: "9000000" },
    { id: "option-plan", shares: "1000000" },
  ],
  availablePool: {
    holderId: "available-options",
    classId: "option-plan",
    shares: "1000000",
  },
  grantedShares: "0",
  outstanding: [
    { classId: "common", shares: "9000000", reportingShares: "9000000" },
  ],
} satisfies SimulationEnvelope["inputs"]["baseline"];

export async function confirmSimulatorQuestion(
  binding: SimulatorBinding,
  form: unknown,
  signal?: AbortSignal,
  transport?: EquityLedgerTransport,
) {
  const terms = parseQuestionConfirmation(form);
  if (!terms) return { ok: false, code: "invalid_scenario_input" } as const;

  const envelope: SimulationEnvelope = {
    version: 1,
    engine_version: SCENARIO_ENGINE_VERSION,
    inputs: {
      currency: "USD",
      baseline: questionOpening,
      financing: {
        kind: "priced",
        round: {
          valuation: { basis: terms.valuationBasis, amount: terms.valuation },
          baseCash: terms.cash,
          checks: /[1-9]/u.test(terms.leadCash)
            ? [{ holderId: "lead-investor", cash: terms.leadCash }]
            : [],
          remainderHolderId: "other-investors",
          classId: "round-preferred",
        },
        // T40 calls its increase-only minimum a target.
        pool:
          terms.poolKind === "fixed"
            ? {
                kind: "fixed",
                timing: terms.poolTiming,
                increaseShares: terms.poolValue,
              }
            : {
                kind: "target",
                timing: terms.poolTiming,
                targetAvailableFraction: shiftQuestionDecimal(
                  terms.poolValue,
                  -2,
                ),
              },
      },
    },
  };
  return runSimulatorSession(binding, envelope, signal, transport);
}
