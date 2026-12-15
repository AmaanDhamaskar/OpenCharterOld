import { ExactValue, MAX_DECIMAL_DIGITS, MAX_SCALE } from "./exact-value.ts";

const maxRows = 10_000;
const shareLimit = 10n ** BigInt(MAX_DECIMAL_DIGITS);
const displayPrecision = 4;

type Balance = {
  readonly id: string;
  readonly shares: bigint;
  readonly label?: string;
};

export type ScenarioOwnershipBalances = {
  readonly fullyDilutedShares: bigint;
  readonly holders: readonly Balance[];
  readonly classes: readonly Balance[];
  readonly availablePool: {
    readonly holderId: string;
    readonly classId: string;
    readonly shares: bigint;
  };
};

export type ScenarioOwnershipStage = {
  readonly holderDeltas: readonly {
    readonly holderId: string;
    readonly shares: bigint;
  }[];
  readonly classDeltas: readonly {
    readonly classId: string;
    readonly shares: bigint;
  }[];
  readonly closingFullyDilutedShares: bigint;
  readonly poolIncrease?: ScenarioOwnershipBalances["availablePool"];
};

function data(source: unknown, key: string, optional = false): unknown {
  if (typeof source !== "object" || source === null) {
    throw new TypeError("Expected a scenario ownership record");
  }
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  if (!descriptor && optional) return undefined;
  if (!descriptor || !Object.hasOwn(descriptor, "value")) {
    throw new TypeError("Expected an own data field for scenario ownership");
  }
  return descriptor.value;
}

function text(value: unknown, limit: number): string {
  if (
    typeof value !== "string" ||
    value.length > limit ||
    !/\S/u.test(value) ||
    /\p{Cc}/u.test(value)
  ) {
    throw new TypeError("Invalid scenario ownership identifier or label");
  }
  return value;
}

function wholeShares(value: unknown, signed = false): bigint {
  if (typeof value !== "bigint") {
    throw new TypeError("Scenario ownership requires whole bigint shares");
  }
  if (value >= shareLimit || value <= -shareLimit || (!signed && value < 0n)) {
    throw new RangeError("Scenario ownership share count is out of range");
  }
  return value;
}

function compareIds(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function captureRows(
  source: unknown,
  idKey: "id" | "holderId" | "classId",
): Map<string, Balance> {
  if (!Array.isArray(source)) {
    throw new TypeError("Expected a scenario ownership list");
  }
  const count = data(source, "length");
  if (
    typeof count !== "number" ||
    !Number.isInteger(count) ||
    count < 0 ||
    count > maxRows
  ) {
    throw new RangeError("Scenario ownership list exceeds its size limit");
  }
  const rows = new Map<string, Balance>();
  for (let index = 0; index < count; index++) {
    const entry = data(source, String(index));
    const id = text(data(entry, idKey), 128);
    if (rows.has(id)) {
      throw new RangeError("Duplicate scenario ownership identifier");
    }
    const shares = wholeShares(data(entry, "shares"), idKey !== "id");
    const label = idKey === "id" ? data(entry, "label", true) : undefined;
    const row = { id, shares };
    const name = label === undefined ? undefined : text(label, 256);
    rows.set(id, name === undefined ? row : { ...row, label: name });
  }
  return rows;
}

function poolBalance(source: unknown) {
  return {
    holderId: text(data(source, "holderId"), 128),
    classId: text(data(source, "classId"), 128),
    shares: wholeShares(data(source, "shares")),
  };
}

function verifyTotals(
  fullyDilutedShares: bigint,
  holders: Map<string, Balance>,
  classes: Map<string, Balance>,
  availablePool: ScenarioOwnershipBalances["availablePool"],
) {
  if (holders.has(availablePool.holderId)) {
    throw new RangeError("The available pool must be separate from holders");
  }
  const poolClass = classes.get(availablePool.classId)?.shares ?? 0n;
  if (availablePool.shares > poolClass) {
    throw new RangeError("The available pool exceeds its class balance");
  }
  let holderTotal = availablePool.shares;
  for (const { shares } of holders.values()) holderTotal += shares;
  let classTotal = 0n;
  for (const { shares } of classes.values()) classTotal += shares;
  if (holderTotal !== fullyDilutedShares || classTotal !== fullyDilutedShares) {
    throw new RangeError("Ownership axes must match the fully diluted total");
  }
}

type CapturedBalances = ReturnType<typeof captureBalances>;

function captureBalances(source: ScenarioOwnershipBalances) {
  const fullyDilutedShares = wholeShares(data(source, "fullyDilutedShares"));
  const holders = captureRows(data(source, "holders"), "id");
  const classes = captureRows(data(source, "classes"), "id");
  const availablePool = poolBalance(data(source, "availablePool"));
  verifyTotals(fullyDilutedShares, holders, classes, availablePool);
  return { fullyDilutedShares, holders, classes, availablePool };
}

function applyDeltas(base: Map<string, Balance>, deltas: Map<string, Balance>) {
  const next = new Map(base);
  for (const { id, shares } of deltas.values()) {
    const existing = base.get(id);
    next.set(id, {
      ...existing,
      id,
      shares: wholeShares((existing?.shares ?? 0n) + shares),
    });
  }
  if (next.size > maxRows) {
    throw new RangeError("Scenario ownership balance exceeds its size limit");
  }
  return next;
}

function snapshot(source: CapturedBalances): ScenarioOwnershipBalances {
  function orderedRows(rows: Map<string, Balance>) {
    return Object.freeze(
      [...rows.values()]
        .sort((left, right) => compareIds(left.id, right.id))
        .map((row) => Object.freeze(row)),
    );
  }
  return Object.freeze({
    fullyDilutedShares: source.fullyDilutedShares,
    holders: orderedRows(source.holders),
    classes: orderedRows(source.classes),
    availablePool: Object.freeze(source.availablePool),
  });
}

function signedDisplay(value: string) {
  return !value.startsWith("-") && /[1-9]/u.test(value) ? `+${value}` : value;
}

function position(row: Balance | undefined, total: bigint, precision: number) {
  const shares = row?.shares ?? 0n;
  const scaled = 100n * shares;
  const percent = total === 0n ? null : ExactValue.fromRatio(scaled, total);
  const formatted = percent?.format(precision, "half-even");
  return {
    present: row !== undefined,
    label: row?.label ?? null,
    shares,
    percentage: percent,
    display: {
      shares: shares.toString(),
      percentage: formatted === undefined ? null : `${formatted}%`,
    },
  };
}

function compareRow(
  id: string,
  before: ReturnType<typeof position>,
  after: ReturnType<typeof position>,
  precision: number,
) {
  const shareChange = after.shares - before.shares;
  const percentagePointChange =
    before.percentage === null || after.percentage === null
      ? null
      : after.percentage.subtract(before.percentage);
  const formatted = percentagePointChange?.format(precision, "half-even");
  const points = formatted === undefined ? null : signedDisplay(formatted);
  return {
    id,
    before,
    after,
    shareChange,
    percentagePointChange,
    display: {
      shareChange: signedDisplay(shareChange.toString()),
      percentagePointChange: points === null ? null : `${points} pp`,
    },
  };
}

function compareBalances(
  before: CapturedBalances,
  after: CapturedBalances,
  precision: number,
) {
  if (!Number.isInteger(precision) || precision < 0 || precision > MAX_SCALE) {
    throw new RangeError("Ownership display precision is out of range");
  }
  if (before.availablePool.holderId !== after.availablePool.holderId) {
    throw new RangeError(
      "Compared snapshots must use the same available pool identifier",
    );
  }
  function rows(left: Map<string, Balance>, right: Map<string, Balance>) {
    return [...new Set([...left.keys(), ...right.keys()])]
      .sort(compareIds)
      .map((id) =>
        compareRow(
          id,
          position(left.get(id), before.fullyDilutedShares, precision),
          position(right.get(id), after.fullyDilutedShares, precision),
          precision,
        ),
      );
  }
  const poolId = before.availablePool.holderId;
  return {
    before: snapshot(before),
    after: snapshot(after),
    holders: rows(before.holders, after.holders),
    classes: rows(before.classes, after.classes),
    availablePool: compareRow(
      poolId,
      position(
        { id: poolId, shares: before.availablePool.shares },
        before.fullyDilutedShares,
        precision,
      ),
      position(
        { id: poolId, shares: after.availablePool.shares },
        after.fullyDilutedShares,
        precision,
      ),
      precision,
    ),
  };
}

/** Compare completed balances on a caller-confirmed common share basis. */
export function compareScenarioOwnership(
  before: ScenarioOwnershipBalances,
  after: ScenarioOwnershipBalances,
  precision = displayPrecision,
) {
  return compareBalances(
    captureBalances(before),
    captureBalances(after),
    precision,
  );
}

/** Reconcile a stage against confirmed opening and closing totals. */
export function applyScenarioOwnershipStage(
  balances: ScenarioOwnershipBalances,
  stage: ScenarioOwnershipStage,
  precision = displayPrecision,
) {
  const before = captureBalances(balances);
  const closingTotal = data(stage, "closingFullyDilutedShares");
  const fullyDilutedShares = wholeShares(closingTotal);
  const holderDeltas = captureRows(data(stage, "holderDeltas"), "holderId");
  const classDeltas = captureRows(data(stage, "classDeltas"), "classId");
  const suppliedPool = data(stage, "poolIncrease", true);
  const poolIncrease =
    suppliedPool === undefined ? undefined : poolBalance(suppliedPool);
  const { holderId, classId, shares } = before.availablePool;
  const poolShares = poolIncrease?.shares ?? 0n;
  const holderChange = holderDeltas.get(holderId)?.shares ?? 0n;
  const classChange = classDeltas.get(classId)?.shares ?? 0n;
  const matchingPool =
    poolIncrease === undefined ||
    (poolIncrease.holderId === holderId && poolIncrease.classId === classId);
  if (
    !matchingPool ||
    holderChange !== poolShares ||
    (poolShares > 0n && classChange < poolShares)
  ) {
    throw new RangeError("Available pool increase must reconcile on both axes");
  }
  holderDeltas.delete(holderId);
  const holders = applyDeltas(before.holders, holderDeltas);
  const classes = applyDeltas(before.classes, classDeltas);
  const availablePool = {
    holderId,
    classId,
    shares: wholeShares(shares + poolShares),
  };
  verifyTotals(fullyDilutedShares, holders, classes, availablePool);
  return compareBalances(
    before,
    { fullyDilutedShares, holders, classes, availablePool },
    precision,
  );
}
