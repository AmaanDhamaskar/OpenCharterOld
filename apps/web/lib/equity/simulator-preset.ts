import "server-only";

import {
  SCENARIO_ENGINE_VERSION,
  type SimulationEnvelope,
} from "@opencharter/equity/server";

/** Input facts from the fictional Series A case described in docs/equity-safe-examples.md. */
export function createSeriesAPreset(): SimulationEnvelope {
  const currency = "USD";
  const commonShares = "9250000";
  const grantedShares = "300000";
  return {
    version: 1,
    engine_version: SCENARIO_ENGINE_VERSION,
    inputs: {
      currency,
      baseline: {
        kind: "hypothetical",
        basisClassId: "common",
        fullyDilutedShares: "10000000",
        holders: [
          { id: "founders", shares: commonShares },
          { id: "granted-options", shares: grantedShares },
          { id: "promised-options", shares: "350000" },
        ],
        classes: [
          { id: "common", shares: commonShares },
          { id: "option-plan", shares: "750000" },
        ],
        availablePool: {
          holderId: "available-options",
          classId: "option-plan",
          shares: "100000",
        },
        grantedShares,
        outstanding: [
          {
            classId: "common",
            shares: commonShares,
            reportingShares: commonShares,
          },
        ],
      },
      financing: {
        kind: "safes",
        includeSafeConversions: true,
        pool: { kind: "fixed", timing: "pre-money", increaseShares: "1695000" },
        round: {
          valuation: { basis: "pre-money", amount: "15000000" },
          baseCash: "5000000",
          checks: [{ holderId: "lead", cash: "4000000" }],
          participation: { mode: "included", holderIds: ["safe-b"] },
          remainderHolderId: "other-new",
          classId: "round-preferred",
        },
        rounding: "floor",
        tieBreak: "cap",
        instruments: [
          { id: "safe-a", purchaseAmount: "200000", valuation: "4000000" },
          { id: "safe-b", purchaseAmount: "800000", valuation: "8000000" },
        ].map(({ id, purchaseAmount, valuation }) => ({
          currency,
          holderId: id,
          capClassId: id + "-preferred",
          safe: {
            id,
            purchaseAmount,
            terms: {
              cap: {
                basis: "post-money",
                valuation,
                poolIncreaseIncludedShares: "0",
              },
              discountRate: null,
            },
            mfn: null,
          },
        })),
      },
    },
  };
}
