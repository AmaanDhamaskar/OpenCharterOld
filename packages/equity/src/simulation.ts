import { ExactValue } from "./exact-value.ts";
import { applyNoteOwnership } from "./note-ownership.ts";
import { compareText } from "./ocf/replay-order.ts";
import { financeWithPool } from "./pool-financing.ts";
import { simulateSafeOwnership } from "./safe-ownership.ts";
import {
  parseSimulationEnvelope,
  SCENARIO_ENGINE_VERSION,
  ScenarioTermsError,
  type SimulationInputs,
} from "./scenario-input.ts";
import {
  applyScenarioOwnershipStage,
  compareScenarioOwnership,
  type ScenarioOwnershipBalances,
} from "./scenario-ownership.ts";
import { scenarioExit, type ScenarioIssuance } from "./simulation-exit.ts";
import {
  captureScenarioOpening,
  verifyScenarioInstruments,
  type SimulationLedger,
} from "./simulation-opening.ts";

type Display<T> = T extends bigint | ExactValue
  ? string
  : T extends object
    ? { readonly [Key in keyof T]: Display<T[Key]> }
    : T;

function toDisplay<T>(input: T): Display<T> {
  function convert(value: unknown): unknown {
    if (typeof value === "bigint") return value.toString();
    if (value instanceof ExactValue) {
      const { numerator, denominator } = value;
      return denominator === 1n
        ? numerator.toString()
        : numerator.toString() + "/" + denominator.toString();
    }
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) return Object.freeze(value.map(convert));
    return Object.freeze(
      Object.fromEntries(
        Object.entries(value)
          .filter(([, child]) => child !== undefined)
          .map(([key, child]) => [key, convert(child)]),
      ),
    );
  }
  return convert(input) as Display<T>;
}

type Opening = ReturnType<typeof captureScenarioOpening>;
type Comparison = ReturnType<typeof compareScenarioOwnership>;
type Stage = {
  kind: "conversion" | "pool" | "cash";
  ownership: Comparison;
};

function runFinancing(baseline: Opening, inputs: SimulationInputs) {
  const { opening, grantedShares } = baseline;
  const { currency, financing } = inputs;
  const { valuation, ...cash } = financing.round;
  if (financing.kind === "safes") {
    const { instruments, rounding, tieBreak, includeSafeConversions } =
      financing;
    const result = simulateSafeOwnership({
      opening,
      currency,
      round: {
        valuation,
        includeSafeConversions,
        poolIncreaseShares: BigInt(financing.pool.increaseShares),
      },
      financing: cash,
      instruments: instruments.map(
        ({ safe, holderId, capClassId, discountClassId }) => ({
          safe,
          holderId,
          capClassId,
          discountClassId,
        }),
      ),
      rounding,
      tieBreak,
    });
    const { financing: cashRound, ...conversion } = result.financing;
    return {
      pricingShares: conversion.roundCapitalizationShares,
      trace: {
        kind: financing.kind,
        round: cashRound,
        conversion: { ...conversion, rounding, tieBreak },
        instrumentTerms: [...instruments].sort((left, right) =>
          compareText(left.safe.id, right.safe.id),
        ),
      },
      stages: [
        { kind: "conversion", ownership: result.stages.conversion },
        { kind: "pool", ownership: result.stages.pool },
        { kind: "cash", ownership: result.stages.cash },
      ] satisfies Stage[],
      issuances: conversion.conversions.map<ScenarioIssuance>((row) => ({
        classId: row.classId,
        shares: row.wholeShares,
        price: row.price,
        source: { kind: "safe", id: row.id },
      })),
    };
  }

  const { pool } = financing;
  const result = financeWithPool({
    opening,
    currency,
    grantedShares,
    pool:
      pool.kind === "target"
        ? pool
        : { ...pool, increaseShares: BigInt(pool.increaseShares) },
    round: financing.round,
  });
  const round = result.financing;
  const stages: Stage[] = [];
  let current = opening;
  let conversion = null;
  const issuances: ScenarioIssuance[] = [];
  if (financing.kind === "notes") {
    conversion = applyNoteOwnership(
      opening,
      {
        basis: financing.pricingBasis,
        currency,
        conversionDate: financing.conversionDate,
        round,
      },
      financing.notes.map(({ terms, ...note }) => ({
        ...note,
        terms: {
          ...terms,
          conversionDate: financing.conversionDate,
          cap: terms.cap && {
            ...terms.cap,
            capitalizationShares: BigInt(terms.cap.capitalizationShares),
          },
        },
      })),
    );
    stages.push({ kind: "conversion", ownership: conversion.ownership });
    current = conversion.ownership.after;
    for (const row of conversion.conversions) {
      issuances.push({
        classId: row.classId,
        shares: row.shares,
        price: row.conversionPrice.amount,
        source: { kind: "note", id: row.noteId },
      });
    }
  }

  const poolIncrease = result.stage.poolIncrease;
  function applyPool() {
    if (!poolIncrease) return;
    const { holderId, classId, shares } = poolIncrease;
    const ownership = applyScenarioOwnershipStage(current, {
      holderDeltas: [{ holderId, shares }],
      classDeltas: [{ classId, shares }],
      closingFullyDilutedShares: current.fullyDilutedShares + shares,
      poolIncrease,
    });
    stages.push({ kind: "pool", ownership });
    current = ownership.after;
  }
  if (pool.timing === "pre-money") applyPool();
  const { classDelta, holderDeltas } = round;
  const cashOwnership = applyScenarioOwnershipStage(current, {
    holderDeltas: holderDeltas.filter(({ shares }) => shares > 0n),
    classDeltas: classDelta.shares > 0n ? [classDelta] : [],
    closingFullyDilutedShares: current.fullyDilutedShares + classDelta.shares,
  });
  stages.push({ kind: "cash", ownership: cashOwnership });
  current = cashOwnership.after;
  if (pool.timing === "post-money") applyPool();
  return {
    pricingShares: result.assumptions.pricingShares,
    trace: {
      kind: financing.kind,
      round,
      conversion,
      instrumentTerms:
        financing.kind === "notes"
          ? [...financing.notes].sort((left, right) =>
              compareText(left.noteId, right.noteId),
            )
          : [],
    },
    stages,
    issuances,
  };
}

function simulate(inputs: SimulationInputs, ledger?: SimulationLedger) {
  const baseline = captureScenarioOpening(inputs.baseline, ledger);
  verifyScenarioInstruments(baseline, inputs);
  const financing = runFinancing(baseline, inputs);
  const { stages, trace } = financing;
  const { round } = trace;
  const closing = stages[stages.length - 1].ownership.after;
  const ownership = compareScenarioOwnership(baseline.opening, closing);
  const issuances: ScenarioIssuance[] = [
    ...financing.issuances,
    { ...round.classDelta, price: round.price, source: { kind: "cash" } },
  ];
  const participation =
    "participation" in inputs.financing.round
      ? inputs.financing.round.participation
      : undefined;
  const exit = scenarioExit(baseline, issuances, inputs.currency, inputs.exit);
  return toDisplay({
    engineVersion: SCENARIO_ENGINE_VERSION,
    baseline: {
      source: baseline.source,
      basisClassId: baseline.basisClassId,
      grantedShares: baseline.grantedShares,
      outstanding: baseline.positions,
      unpricedInstruments: baseline.unpricedInstruments,
    },
    assumptions: {
      currency: inputs.currency,
      valuation: inputs.financing.round.valuation,
      pool: inputs.financing.pool,
      participation: participation && {
        mode: participation.mode,
        holderIds: [...participation.holderIds].sort(compareText),
        capitalization:
          trace.kind === "safes"
            ? trace.conversion.conversionCapitalizationShares
            : baseline.opening.fullyDilutedShares,
      },
      pricingShares: financing.pricingShares,
      includeSafeConversions:
        inputs.financing.kind === "safes"
          ? inputs.financing.includeSafeConversions
          : null,
    },
    financing: {
      ...trace,
      priceDisplay: round.price.format(8, "half-even"),
      issuances,
    },
    pool: {
      increaseShares:
        closing.availablePool.shares - baseline.opening.availablePool.shares,
      availableFraction: ExactValue.fromRatio(
        closing.availablePool.shares,
        closing.fullyDilutedShares,
      ),
    },
    stages,
    ownership,
    ...exit,
  });
}

export type SimulationResult = ReturnType<typeof simulate>;

/** Run confirmed inputs against an explicit hypothetical or exact approved opening. */
export function simulateScenario(input: unknown, ledger?: SimulationLedger) {
  const checked = parseSimulationEnvelope(input);
  if (!checked.ok) return checked;
  try {
    return { ok: true, value: simulate(checked.value.inputs, ledger) } as const;
  } catch (error) {
    const expectedError =
      error instanceof RangeError ||
      error instanceof TypeError ||
      error instanceof SyntaxError;
    if (!expectedError) throw error;
    return {
      ok: false,
      code: "invalid_scenario_terms",
      message:
        error instanceof ScenarioTermsError
          ? error.message
          : "The confirmed financing or exit terms could not be reconciled.",
    } as const;
  }
}

/** Compare two recomputed results from the same authorized share basis. */
export function compareSimulatedOwnership(
  before: SimulationResult,
  after: SimulationResult,
) {
  const left = before.ownership.after;
  const right = after.ownership.after;
  if (
    before.baseline.source.kind !== after.baseline.source.kind ||
    before.baseline.basisClassId !== after.baseline.basisClassId ||
    left.availablePool.classId !== right.availablePool.classId
  ) {
    throw new RangeError(
      "Scenario comparisons require the same share basis and pool",
    );
  }

  function fromDisplay(snapshot: typeof left): ScenarioOwnershipBalances {
    const rows = (source: typeof left.holders) =>
      source.map((row) => ({ ...row, shares: BigInt(row.shares) }));
    return {
      fullyDilutedShares: BigInt(snapshot.fullyDilutedShares),
      holders: rows(snapshot.holders),
      classes: rows(snapshot.classes),
      availablePool: {
        ...snapshot.availablePool,
        shares: BigInt(snapshot.availablePool.shares),
      },
    };
  }
  return toDisplay(
    compareScenarioOwnership(fromDisplay(left), fromDisplay(right)),
  );
}
