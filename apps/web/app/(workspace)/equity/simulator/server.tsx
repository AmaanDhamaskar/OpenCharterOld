import "server-only";

import { SCENARIO_ENGINE_VERSION } from "@opencharter/equity/server";
import { SimulationResults } from "../../../../components/equity/simulation-results";
import {
  runSimulatorSession,
  type SimulatorBinding,
} from "../../../../lib/equity/simulator-session";

const maxInputBytes = 64 * 1024;

function readInput(form: FormData, binding: SimulatorBinding) {
  let bytes = 0;
  for (const [name, value] of form) {
    if (typeof value !== "string") return null;
    bytes += Buffer.byteLength(name) + Buffer.byteLength(value);
    if (bytes > maxInputBytes) return null;
  }

  const read = (name: string) => form.get(name);
  const json = (name: string): unknown => JSON.parse(String(read(name)));
  const currency = read("currency");
  const poolKind = read("poolKind");
  const destination = {
    kind: read("destinationKind"),
    holderId: read("poolHolder"),
    classId: read("poolClass"),
  };
  const baseline =
    binding.asOf === null
      ? json("opening")
      : {
          kind: "ledger",
          asOf: binding.asOf,
          revision: binding.selection.revision,
          pool:
            destination.kind === "plan"
              ? { ...destination, planId: read("poolPlan") }
              : destination,
        };
  const holderIds = form.getAll("investor");
  const investments = form.getAll("investment");
  if (holderIds.length !== investments.length) return null;
  const remainderHolderId = read("remainder");
  const participation = read("participation");
  const round = {
    classId: read("roundClass"),
    baseCash: read("cash"),
    valuation: { basis: read("valuationBasis"), amount: read("valuation") },
    checks: holderIds.map((holderId, index) => ({
      holderId,
      cash: investments[index],
    })),
    ...(remainderHolderId && { remainderHolderId }),
    ...(participation !== "" &&
      participation !== null && {
        participation: {
          mode: participation,
          holderIds: json("participants"),
        },
      }),
  };
  const timing = read("poolTiming");
  const pool = {
    kind: poolKind,
    timing,
    ...(poolKind === "fixed"
      ? { increaseShares: read("poolAmount") }
      : { targetAvailableFraction: read("poolAmount") }),
  };
  const kind = read("financing");
  const financing = {
    kind,
    pool,
    round,
    ...(kind === "safes" && {
      includeSafeConversions: read("includeSafes") === "on",
      rounding: read("rounding"),
      tieBreak: read("tieBreak"),
      instruments: json("instruments"),
    }),
    ...(kind === "notes" && {
      pricingBasis: "independent-of-notes",
      conversionDate: read("conversionDate"),
      notes: json("instruments"),
    }),
  };
  const proceeds = read("proceeds");
  const scale = String(read("payoutScale"));
  const exit = proceeds
    ? {
        proceeds: { currency, amount: proceeds },
        payoutScale: /^[0-9]{1,2}$/u.test(scale) ? Number(scale) : null,
        classes: json("exitClasses"),
      }
    : undefined;
  return {
    version: 1,
    engine_version: SCENARIO_ENGINE_VERSION,
    inputs: { baseline, currency, financing, ...(exit && { exit }) },
  };
}

const invalidInput =
  "Enter complete scenario inputs. Check identifiers, whole shares, decimal amounts and structured terms.";

export function confirmSimulation(binding: SimulatorBinding) {
  return async function simulateAction(form: FormData) {
    "use server";

    if (!(form instanceof FormData)) return { error: invalidInput };
    let input: unknown;
    try {
      input = readInput(form, binding);
    } catch {
      return { error: invalidInput };
    }
    const outcome = await runSimulatorSession(
      binding,
      input,
      AbortSignal.timeout(10_000),
    );
    if (outcome.ok) {
      return { results: <SimulationResults result={outcome.result} /> };
    }
    switch (outcome.code) {
      case "invalid_scenario_input":
        return { error: invalidInput };
      case "invalid_scenario_terms":
        return {
          error:
            "The scenario terms do not reconcile. Check the opening, allocations, conversion terms and pool or exit assumptions.",
        };
      case "changed":
        return {
          error: "The opening changed. Reload it before confirming again.",
        };
      case "unauthenticated":
      case "forbidden":
        return { error: "Your current access does not allow this simulation." };
      default:
        return {
          error: "Simulation is unavailable. Reopen the opening and retry.",
        };
    }
  };
}
