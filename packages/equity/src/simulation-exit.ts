import { ExactValue } from "./exact-value.ts";
import { waterfallWithFinancingPrices } from "./liquidation-waterfall.ts";
import { compareText } from "./ocf/replay-order.ts";
import { ScenarioTermsError, type SimulationInputs } from "./scenario-input.ts";
import type { captureScenarioOpening } from "./simulation-opening.ts";

export type ScenarioIssuance = {
  classId: string;
  shares: bigint;
  price: ExactValue;
  source: { kind: "safe" | "note"; id: string } | { kind: "cash" };
};

type Position = {
  classId: string;
  shares: bigint;
  reportingShares: bigint;
};

export function scenarioExit(
  baseline: ReturnType<typeof captureScenarioOpening>,
  issuances: readonly ScenarioIssuance[],
  currency: string,
  exit: SimulationInputs["exit"],
) {
  const byClass = new Map<string, Position>();
  function add({ classId, shares, reportingShares }: Position) {
    if (shares === 0n) return;
    const row = byClass.get(classId) ?? {
      classId,
      shares: 0n,
      reportingShares: 0n,
    };
    row.shares += shares;
    row.reportingShares += reportingShares;
    byClass.set(classId, row);
  }

  for (const position of baseline.positions) add(position);
  const openingClasses = new Set(byClass.keys());
  const sources = new Map<string, ScenarioIssuance[]>();
  for (const issuance of issuances) {
    const { classId, shares } = issuance;
    if (shares === 0n) continue;
    if (baseline.otherOpeningClassIds.has(classId)) {
      throw new ScenarioTermsError(
        "Simulated issuances require a new class or the reporting class",
      );
    }
    add({ classId, shares, reportingShares: shares });
    const existing = sources.get(classId) ?? [];
    existing.push(issuance);
    sources.set(classId, existing);
  }
  const outstanding = [...byClass.values()].sort((left, right) =>
    compareText(left.classId, right.classId),
  );
  if (!exit) return { outstanding, waterfall: null };
  if (exit.proceeds.currency !== currency) {
    throw new ScenarioTermsError("All scenario money must use one currency");
  }

  const confirmed = new Map(exit.classes.map((row) => [row.classId, row]));
  if (
    confirmed.size !== exit.classes.length ||
    confirmed.size !== outstanding.length
  ) {
    throw new ScenarioTermsError(
      "Confirm terms for every positive outstanding exit class",
    );
  }
  const prices: Parameters<typeof waterfallWithFinancingPrices>[1][number][] =
    [];
  const classes = outstanding.map(({ classId, shares, reportingShares }) => {
    const terms = confirmed.get(classId);
    if (!terms) {
      throw new ScenarioTermsError(
        "Confirm terms for every positive outstanding exit class",
      );
    }
    const recordedKind = baseline.ledgerClassKinds?.get(classId);
    if (recordedKind && terms.kind !== recordedKind) {
      throw new ScenarioTermsError(
        "Exit class kind must match the approved opening",
      );
    }
    const row = { classId, outstandingShares: shares };
    if (terms.kind === "common") {
      if (shares !== reportingShares) {
        throw new ScenarioTermsError(
          "Common exit shares must use the reporting unit",
        );
      }
      return { ...row, kind: terms.kind };
    }

    const { preferred } = terms;
    const issues = sources.get(classId);
    if (issues) {
      const [{ price }] = issues;
      if (
        openingClasses.has(classId) ||
        issues.some(({ price: other }) => price.compare(other) !== 0)
      ) {
        throw new ScenarioTermsError(
          "A preferred exit class needs one supported issue price",
        );
      }
      prices.push({ classId, currency, amount: price });
    }
    const needsEquivalents =
      preferred.conversionAllowed ||
      preferred.participation === "participating";
    return {
      ...row,
      kind: terms.kind,
      preferred: {
        ...preferred,
        commonEquivalentShares: needsEquivalents ? reportingShares : undefined,
      },
    };
  });

  const result = waterfallWithFinancingPrices({ ...exit, classes }, prices);
  const payoutUnit = 10n ** BigInt(exit.payoutScale);
  return {
    outstanding,
    waterfall: {
      ...result,
      allocations: result.allocations.map((row) => ({
        ...row,
        payoutDisplay: ExactValue.fromRatio(row.payoutUnits, payoutUnit).format(
          exit.payoutScale,
          "exact",
        ),
      })),
    },
  };
}
