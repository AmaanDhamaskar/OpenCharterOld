import { types } from "node:util";
import { ExactValue } from "./exact-value.ts";
import type { OcfRecord } from "./ocf/relationship-types.ts";
import { deriveScenarioBaseline } from "./scenario-baseline.ts";
import { ScenarioTermsError, type SimulationInputs } from "./scenario-input.ts";
import { compareScenarioOwnership } from "./scenario-ownership.ts";

export type SimulationLedger = {
  readonly revision: string;
  readonly records: unknown;
};

type BaselineInput = SimulationInputs["baseline"];
type Position = { classId: string; shares: bigint; reportingShares: bigint };

export function captureScenarioOpening(
  baseline: BaselineInput,
  ledger: SimulationLedger | undefined,
) {
  if (baseline.kind === "ledger") {
    if (
      typeof ledger !== "object" ||
      ledger === null ||
      types.isProxy(ledger)
    ) {
      throw new ScenarioTermsError(
        "Supply the exact confirmed ledger revision",
      );
    }
    const revision = Object.getOwnPropertyDescriptor(ledger, "revision");
    const source = Object.getOwnPropertyDescriptor(ledger, "records");
    if (
      !revision ||
      !("value" in revision) ||
      revision.value !== baseline.revision ||
      !source ||
      !("value" in source)
    ) {
      throw new ScenarioTermsError(
        "Supply the exact confirmed ledger revision",
      );
    }
    const records: unknown = source.value;
    const checked = deriveScenarioBaseline(
      records,
      baseline.asOf,
      baseline.pool,
    );
    if (!checked.ok) {
      throw new ScenarioTermsError(
        "Could not derive the approved scenario opening: " + checked.code,
      );
    }
    const { opening, grantedShares, basisClassId, outstanding } = checked.value;
    // T120 checked the complete revision, including unissued and future classes.
    const ledgerClassKinds = new Map<string, "common" | "preferred">();
    for (const record of records as readonly OcfRecord[]) {
      if (record.object_type === "STOCK_CLASS") {
        ledgerClassKinds.set(
          record.id,
          record.class_type === "PREFERRED" ? "preferred" : "common",
        );
      }
    }
    return {
      source: baseline,
      opening,
      basisClassId,
      ledgerClassKinds,
      otherOpeningClassIds: new Set(
        [...ledgerClassKinds.keys()].filter((id) => id !== basisClassId),
      ),
      grantedShares,
      positions: outstanding.positions.map(({ stockClassId, ...position }) => ({
        classId: stockClassId,
        ...position,
      })),
      unpricedInstruments: checked.value.unpricedInstruments,
    };
  }

  if (ledger !== undefined) {
    throw new ScenarioTermsError(
      "Hypothetical scenarios require an explicit opening",
    );
  }
  const { availablePool, basisClassId } = baseline;
  const convertRows = (rows: typeof baseline.holders) =>
    rows.map((row) => ({ ...row, shares: BigInt(row.shares) }));
  const balances = {
    fullyDilutedShares: BigInt(baseline.fullyDilutedShares),
    holders: convertRows(baseline.holders),
    classes: convertRows(baseline.classes),
    availablePool: { ...availablePool, shares: BigInt(availablePool.shares) },
  };
  const { before: opening } = compareScenarioOwnership(balances, balances);
  const positions = baseline.outstanding.map<Position>((position) => ({
    classId: position.classId,
    shares: BigInt(position.shares),
    reportingShares: BigInt(position.reportingShares),
  }));
  const classBalances = new Map(
    opening.classes.map((row) => [row.id, row.shares]),
  );
  const grants = BigInt(baseline.grantedShares);
  const poolClass = availablePool.classId;
  const seen = new Set<string>();
  for (const position of positions) {
    const { classId, shares, reportingShares } = position;
    const balance = classBalances.get(classId) ?? 0n;
    if (
      seen.has(classId) ||
      shares <= 0n ||
      reportingShares <= 0n ||
      reportingShares > balance ||
      (classId === basisClassId && shares !== reportingShares)
    ) {
      throw new ScenarioTermsError(
        "Hypothetical outstanding stock must reconcile",
      );
    }
    seen.add(classId);
  }
  const poolStock = positions.find(({ classId }) => classId === poolClass);
  const committed = (poolStock?.reportingShares ?? 0n) + grants;
  if (
    availablePool.holderId === poolClass ||
    !classBalances.has(basisClassId) ||
    committed + opening.availablePool.shares >
      (classBalances.get(poolClass) ?? 0n)
  ) {
    throw new ScenarioTermsError(
      "Hypothetical pool and reporting basis must reconcile",
    );
  }
  return {
    source: { kind: baseline.kind },
    opening,
    basisClassId,
    ledgerClassKinds: null,
    otherOpeningClassIds: new Set<string>(
      opening.classes
        .filter(({ id, shares }) => id !== basisClassId && shares > 0n)
        .map(({ id }) => id),
    ),
    grantedShares: grants,
    positions: positions.sort((left, right) =>
      left.classId < right.classId ? -1 : left.classId > right.classId ? 1 : 0,
    ),
    unpricedInstruments: null,
  };
}

type Instrument = {
  id: string;
  type: "SAFE" | "NOTE";
  holderId: string;
  amount: string;
  currency: string;
};

export function verifyScenarioInstruments(
  baseline: ReturnType<typeof captureScenarioOpening>,
  inputs: SimulationInputs,
) {
  const { financing, currency } = inputs;
  const instruments: Instrument[] = [];
  if (financing.kind === "safes") {
    for (const { safe, holderId, currency } of financing.instruments) {
      instruments.push({
        id: safe.id,
        type: "SAFE",
        holderId,
        amount: safe.purchaseAmount,
        currency,
      });
    }
  }
  if (financing.kind === "notes") {
    const { source } = baseline;
    if (source.kind === "ledger" && financing.conversionDate < source.asOf) {
      throw new ScenarioTermsError(
        "Note conversion cannot precede the approved opening cutoff",
      );
    }
    for (const { noteId: id, holderId, terms } of financing.notes) {
      if (terms.cap && terms.cap.valuation.currency !== currency) {
        throw new ScenarioTermsError(
          "All scenario money must use one currency",
        );
      }
      instruments.push({ id, type: "NOTE", holderId, ...terms.principal });
    }
  }
  if (instruments.some((instrument) => instrument.currency !== currency)) {
    throw new ScenarioTermsError("All scenario money must use one currency");
  }

  const byId = new Map(
    instruments.map((instrument) => [instrument.id, instrument]),
  );
  const recorded = baseline.unpricedInstruments;
  if (
    byId.size !== instruments.length ||
    (recorded &&
      (recorded.length !== byId.size ||
        recorded.some(({ securityId, holderId, instrumentType, principal }) => {
          const instrument = byId.get(securityId);
          if (
            !instrument ||
            holderId !== instrument.holderId ||
            instrumentType !== instrument.type ||
            principal.currency !== instrument.currency
          ) {
            return true;
          }
          const [units, divisor = "1"] = principal.amount.split("/");
          const recordedAmount = ExactValue.fromRatio(
            BigInt(units),
            BigInt(divisor),
          );
          const confirmedAmount = ExactValue.fromDecimal(instrument.amount);
          return recordedAmount.compare(confirmedAmount) !== 0;
        })))
  ) {
    throw new ScenarioTermsError(
      "Confirm each outstanding instrument with its recorded holder and principal",
    );
  }
}
