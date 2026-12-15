import { buildCapTable, type CapTable } from "./cap-table.ts";
import { inspectOcfJson } from "./ocf/json-input.ts";
import { compareText } from "./ocf/replay-order.ts";
import type { OcfRecord } from "./ocf/relationship-types.ts";
import {
  compareScenarioOwnership,
  type ScenarioOwnershipBalances,
} from "./scenario-ownership.ts";

export type ScenarioPoolChoice = {
  readonly holderId: string;
  readonly classId: string;
} & (
  | { readonly kind: "plan"; readonly planId: string }
  | { readonly kind: "existing-class" | "new-class" }
);

const messages = {
  invalid_pool_choice: "Choose one explicit scenario pool destination.",
  id_collision: "A scenario identifier would collide with another identifier.",
  issuer_unavailable: "The issuer is unavailable at the scenario cutoff.",
  ambiguous_pool: "The scenario requires one unambiguous available pool.",
  unsupported_pool_class: "The pool requires a supported class at the cutoff.",
  incomplete_cap_table: "The cap table does not establish a complete opening.",
  incompatible_units: "The opening requires one reporting share unit.",
  fractional_shares: "The opening requires exact whole share equivalents.",
  invalid_opening: "The opening does not reconcile within ownership limits.",
} as const;

class BaselineError extends Error {
  readonly code: keyof typeof messages;

  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.code = code;
  }
}

function deny(code: keyof typeof messages): never {
  throw new BaselineError(code);
}

function identifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 128 &&
    /\S/u.test(value) &&
    !/\p{Cc}/u.test(value)
  );
}

function capturePool(source: ScenarioPoolChoice): ScenarioPoolChoice {
  if (typeof source !== "object" || source === null || inspectOcfJson(source))
    deny("invalid_pool_choice");
  const fields = Object.getOwnPropertyDescriptors(source);
  const kind: unknown = fields.kind?.value;
  const holderId: unknown = fields.holderId?.value;
  const classId: unknown = fields.classId?.value;
  if (!identifier(holderId) || !identifier(classId))
    deny("invalid_pool_choice");
  if (kind === "plan" && Reflect.ownKeys(fields).length === 4) {
    const planId: unknown = fields.planId?.value;
    if (identifier(planId)) return { kind, holderId, classId, planId };
  }
  if (
    (kind === "existing-class" || kind === "new-class") &&
    Reflect.ownKeys(fields).length === 3
  ) {
    return { kind, holderId, classId };
  }
  return deny("invalid_pool_choice");
}

function wholeShares(equivalent: string) {
  if (equivalent.includes("/")) deny("fractional_shares");
  return BigInt(equivalent);
}

type Diluted = CapTable["fullyDiluted"];
type Axis = Diluted["byClass"];

function axisBalances(axis: Axis, basisClassId: string | null) {
  return axis.map(({ id, knownTotal }) => {
    if (knownTotal.kind === "empty") return { id, shares: 0n };
    if (knownTotal.kind !== "complete") deny("incomplete_cap_table");
    if (knownTotal.basisClassId !== basisClassId) deny("incompatible_units");
    return { id, shares: wholeShares(knownTotal.equivalent) };
  });
}

function poolAt(
  table: CapTable,
  records: readonly OcfRecord[],
  pool: ScenarioPoolChoice,
) {
  if (
    pool.holderId === pool.classId ||
    records.some(
      ({ id, security_id }) =>
        id === pool.holderId ||
        security_id === pool.holderId ||
        (pool.kind === "new-class" &&
          (id === pool.classId || security_id === pool.classId)),
    )
  ) {
    deny("id_collision");
  }

  const reserves = table.fullyDiluted.entries.filter(
    (entry) => entry.kind === "available-reserve",
  );
  const selected =
    pool.kind === "plan"
      ? reserves.find(({ id }) => id === pool.planId)
      : undefined;
  if (
    (pool.kind === "plan" &&
      (!selected || selected.candidateClassIds.length !== 1)) ||
    reserves.some((entry) => entry !== selected && entry.shares !== "0")
  ) {
    deny("ambiguous_pool");
  }

  if (
    pool.kind !== "new-class" &&
    (!table.stockClasses.some(
      ({ id, classType }) => id === pool.classId && classType === "COMMON",
    ) ||
      (selected && selected.stockClassId !== pool.classId))
  ) {
    deny("unsupported_pool_class");
  }
  return selected;
}

function verifiedOpening(
  table: CapTable,
  records: readonly OcfRecord[],
  pool: ScenarioPoolChoice,
) {
  if (table.issuerAuthorization === null) deny("issuer_unavailable");
  const { fullyDiluted, vesting } = table;
  if (!table.plans.ok) deny("incomplete_cap_table");
  const selected = poolAt(table, records, pool);
  const { total } = fullyDiluted;
  if (fullyDiluted.problems.includes("incompatible-bases"))
    deny("incompatible_units");
  if (total.kind !== "complete" || !vesting.ok) deny("incomplete_cap_table");

  const basisClassId = total.basisClassId ?? pool.classId;
  if (pool.kind !== "new-class" && pool.classId !== basisClassId)
    deny("incompatible_units");

  const positions = fullyDiluted.entries.map((entry) => {
    const quantity = entry.reportingQuantity;
    if (entry.shares === "0")
      return Object.freeze({ ...entry, reportingShares: 0n });
    if (quantity?.kind !== "known") deny("incomplete_cap_table");
    if (quantity.basisClassId !== basisClassId) deny("incompatible_units");
    return Object.freeze({
      ...entry,
      reportingShares: wholeShares(quantity.equivalent),
    });
  });
  const byHolder = axisBalances(fullyDiluted.byHolder, total.basisClassId);
  const shares = selected ? BigInt(selected.shares!) : 0n;
  if ((byHolder.find(({ id }) => id === null)?.shares ?? 0n) !== shares)
    deny("invalid_opening");

  const classes = axisBalances(
    fullyDiluted.byClass,
    total.basisClassId,
  ).flatMap(({ id, shares }) => (id === null ? [] : [{ id, shares }]));
  if (!classes.some(({ id }) => id === pool.classId))
    classes.push({ id: pool.classId, shares: 0n });

  const balances: ScenarioOwnershipBalances = {
    fullyDilutedShares: wholeShares(total.equivalent),
    holders: byHolder.flatMap(({ id, shares }) =>
      id === null ? [] : [{ id, shares }],
    ),
    classes,
    availablePool: { holderId: pool.holderId, classId: pool.classId, shares },
  };
  let opening: ScenarioOwnershipBalances;
  try {
    opening = compareScenarioOwnership(balances, balances).before;
  } catch (error) {
    if (!(error instanceof TypeError || error instanceof RangeError))
      throw error;
    return deny("invalid_opening");
  }

  const selectedGrants = new Set<string>(
    vesting.value.awards.outstanding
      .filter(({ award }) => selected && award.stockPlanId === selected.id)
      .map(({ award }) => award.issuance.id),
  );
  let grantedShares = 0n;
  const stockEquivalents = new Map<string, bigint>();
  for (const position of positions) {
    if (position.kind === "stock")
      stockEquivalents.set(position.securityId, position.reportingShares);
    if (position.kind === "award" && selectedGrants.has(position.id)) {
      if (position.stockClassId !== pool.classId)
        deny("unsupported_pool_class");
      grantedShares += position.reportingShares;
    }
  }

  const outstanding = table.outstanding.entries.map(
    ({ securityId, holderId, stockClassId, shares, sourceIds }) => {
      const reportingShares = stockEquivalents.get(securityId);
      if (reportingShares === undefined) deny("invalid_opening");
      return Object.freeze({
        securityId,
        holderId,
        stockClassId,
        shares: BigInt(shares),
        reportingShares,
        sourceIds,
      });
    },
  );

  return Object.freeze({
    asOf: table.asOf,
    basisClassId,
    pool: Object.freeze(pool),
    opening,
    grantedShares,
    dilutedPositions: Object.freeze(positions),
    outstanding: Object.freeze({
      totalShares: BigInt(table.outstanding.totalShares),
      positions: Object.freeze(outstanding),
    }),
    unpricedInstruments: Object.freeze(
      [...table.unpricedInstruments].sort((left, right) =>
        compareText(left.securityId, right.securityId),
      ),
    ),
  });
}

/** Recompute the scenario opening from one complete, approved OCF revision. */
export function deriveScenarioBaseline(
  records: unknown,
  asOf: string,
  pool: ScenarioPoolChoice,
) {
  const checked = buildCapTable(records, asOf, "include-available-reserves");
  if (!checked.ok) return checked;

  try {
    // T20 has validated the full array, including records after the cutoff.
    const value = verifiedOpening(
      checked.value,
      records as readonly OcfRecord[],
      capturePool(pool),
    );
    return Object.freeze({ ok: true, value } as const);
  } catch (error) {
    if (!(error instanceof BaselineError)) throw error;
    return { ok: false, code: error.code, message: error.message } as const;
  }
}
