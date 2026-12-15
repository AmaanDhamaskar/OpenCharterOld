import { isDeepStrictEqual } from "node:util";
import { replayConvertibles } from "./convertible-replay.ts";
import { ExactValue } from "./exact-value.ts";
import { effectiveDate } from "./ocf/object-relationships.ts";
import { compareText, orderByDependencies } from "./ocf/replay-order.ts";
import {
  addDependency,
  recordField,
  textField,
  textList,
} from "./ocf/relationship-types.ts";
import type { OcfIssuance, OcfTransaction } from "./ocf/relationship-types.ts";
import { replayStock } from "./stock-replay.ts";

type StockReplay = Extract<ReturnType<typeof replayStock>, { ok: true }>;
type OcfSnapshot = StockReplay["value"]["history"]["snapshot"];

type AwardPosition = Readonly<{
  issuance: OcfIssuance;
  originalIssuance: OcfIssuance;
  quantity: bigint;
  kind: "option" | "rsu";
  stockPlanId: string | undefined;
  stockClassId: string | undefined;
  expiresOn: string | undefined;
}>;

type StockSettlement =
  | Readonly<{ kind: "pending"; date: string; securityIds: readonly string[] }>
  | Readonly<{
      kind: "issued";
      date: string;
      issuances: readonly OcfIssuance[];
    }>;

type AwardMovement = Readonly<{
  transaction: OcfTransaction;
  source: AwardPosition;
  quantity: bigint;
  balance: AwardPosition | undefined;
}> &
  (
    | Readonly<{ kind: "transfer"; recipients: readonly AwardPosition[] }>
    | Readonly<{ kind: "cancellation" }>
    | Readonly<{ kind: "exercise" | "release"; settlement: StockSettlement }>
  );

const messages = {
  numeric_limit: "An award amount exceeds the exact numeric limit.",
  invalid_award_quantity: "Award quantities must be positive whole shares.",
  invalid_exercise_price: "An option requires a nonnegative exercise price.",
  invalid_award_expiration: "An award cannot expire before its issuance.",
  invalid_date_order:
    "An award cannot reference a class approved after its issuance.",
  unsupported_award_type: "The equity compensation type is unsupported.",
  unsupported_award_operation: "The transaction does not apply to this award.",
  unsupported_award_allocation:
    "An award with recorded vesting amounts cannot be partitioned into new securities.",
  expired_award: "The award has expired before this transaction.",
  inactive_award: "The source award is no longer outstanding.",
  award_overspend: "The transaction exceeds the remaining award quantity.",
  award_balance_mismatch: "The award balance must match the exact remainder.",
  award_result_mismatch:
    "The resulting issuances do not match the award quantity.",
  award_terms_mismatch: "An award successor changes recorded terms.",
  unavailable_award_class: "Settlement requires an unambiguous award class.",
} as const;

class ReplayError extends Error {
  readonly code: keyof typeof messages;
  readonly sourceId: OcfTransaction["id"];

  constructor(code: keyof typeof messages, sourceId: OcfTransaction["id"]) {
    super(messages[code]);
    this.code = code;
    this.sourceId = sourceId;
  }
}

function reject(code: keyof typeof messages, source: OcfTransaction): never {
  throw new ReplayError(code, source.id);
}

function exact(record: OcfTransaction, value: string): ExactValue {
  try {
    return ExactValue.fromDecimal(value);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    reject("numeric_limit", record);
  }
}

function quantityOf(record: OcfTransaction): bigint {
  const quantity = exact(record, textField(record, "quantity")!);
  if (quantity.denominator !== 1n || quantity.numerator <= 0n)
    reject("invalid_award_quantity", record);
  return quantity.numerator;
}

function effectiveAwardType(issuance: OcfIssuance): string | undefined {
  const legacyType = textField(issuance, "option_grant_type");
  switch (textField(issuance, "compensation_type")) {
    case "RSU":
      if (legacyType === undefined) return "RSU";
      break;
    case "OPTION_ISO":
      if (legacyType === undefined || legacyType === "ISO") return "ISO";
      break;
    case "OPTION_NSO":
      if (legacyType === undefined || legacyType === "NSO") return "NSO";
      break;
    case "OPTION":
      return legacyType ?? "OPTION";
  }
}

function effectiveClass(
  snapshot: OcfSnapshot,
  issuance: OcfIssuance,
  stockPlanId: string | undefined,
): string | undefined {
  const explicitClass = textField(issuance, "stock_class_id");
  if (explicitClass !== undefined || stockPlanId === undefined)
    return explicitClass;
  const plan = snapshot.objectById(stockPlanId);
  if (!plan) return;
  const classes = textList(plan, "stock_class_ids");
  const classId =
    classes.length === 1 ? classes[0] : textField(plan, "stock_class_id");
  if (classId === undefined) return;

  // The reference is checked, so a class absent from the snapshot is still future-dated.
  const stockClass = snapshot.objectById(classId);
  if (
    !stockClass ||
    (effectiveDate(stockClass) ?? issuance.date) > issuance.date
  )
    reject("invalid_date_order", issuance);
  return classId;
}

function initialPosition(
  snapshot: OcfSnapshot,
  issuance: OcfIssuance,
): AwardPosition {
  const type = effectiveAwardType(issuance);
  if (type === undefined) reject("unsupported_award_type", issuance);
  const kind = type === "RSU" ? "rsu" : "option";
  if (kind === "option") {
    const price = recordField(issuance, "exercise_price");
    if (!price || exact(issuance, textField(price, "amount")!).numerator < 0n)
      reject("invalid_exercise_price", issuance);
  }
  const expiresOn = textField(issuance, "expiration_date") ?? undefined;
  if (expiresOn !== undefined && expiresOn < issuance.date)
    reject("invalid_award_expiration", issuance);

  const stockPlanId = textField(issuance, "stock_plan_id");
  return Object.freeze({
    issuance,
    originalIssuance: issuance,
    quantity: quantityOf(issuance),
    kind,
    stockPlanId,
    stockClassId: effectiveClass(snapshot, issuance, stockPlanId),
    expiresOn,
  });
}

const termFields = [
  "early_exercisable",
  "vesting_terms_id",
  "vesting_template_id",
  "vesting_start_date",
  "vestings",
  "expiration_date",
  "termination_exercise_windows",
  "security_law_exemptions",
] as const;

function samePrice(
  source: OcfIssuance,
  successor: OcfIssuance,
  field: "exercise_price" | "base_price",
): boolean {
  const previous = recordField(source, field);
  const next = recordField(successor, field);
  if (!previous || !next) return previous === next;
  return (
    textField(previous, "currency") === textField(next, "currency") &&
    exact(source, textField(previous, "amount")!).compare(
      exact(successor, textField(next, "amount")!),
    ) === 0
  );
}

function successor(
  snapshot: OcfSnapshot,
  issuance: OcfIssuance,
  source: AwardPosition,
  transaction: OcfTransaction,
): AwardPosition {
  if (
    effectiveAwardType(issuance) !== effectiveAwardType(source.issuance) ||
    effectiveClass(snapshot, issuance, source.stockPlanId) !==
      source.stockClassId ||
    !samePrice(source.issuance, issuance, "exercise_price") ||
    !samePrice(source.issuance, issuance, "base_price") ||
    termFields.some(
      (field) => !isDeepStrictEqual(issuance[field], source.issuance[field]),
    )
  )
    reject("award_terms_mismatch", transaction);
  return Object.freeze({ ...source, issuance, quantity: quantityOf(issuance) });
}

function expired(position: AwardPosition, date: string) {
  return position.expiresOn !== undefined && date > position.expiresOn;
}

function settleStock(
  snapshot: OcfSnapshot,
  asOf: string,
  transaction: OcfTransaction,
  source: AwardPosition,
  quantity: bigint,
): StockSettlement {
  if (source.stockClassId === undefined)
    reject("unavailable_award_class", transaction);
  const securityIds = textList(transaction, "resulting_security_ids");
  const date = textField(transaction, "settlement_date") ?? transaction.date;
  // Future issuances are intentionally invisible in the T15 view.
  if (date > asOf) return Object.freeze({ kind: "pending", date, securityIds });

  // T15 has verified result identity, holder, class and plan relationships.
  const issuances = securityIds.map(
    (id) => snapshot.securityById(id)!.issuance,
  );
  const total = issuances.reduce(
    (sum, issuance) => sum + quantityOf(issuance),
    0n,
  );
  if (total !== quantity) reject("award_result_mismatch", transaction);
  return Object.freeze({
    kind: "issued",
    date,
    issuances: Object.freeze(issuances),
  });
}

function replayMovement(
  snapshot: OcfSnapshot,
  asOf: string,
  transaction: OcfTransaction,
  source: AwardPosition,
  kind: AwardMovement["kind"],
): AwardMovement {
  if (kind !== "cancellation" && expired(source, transaction.date))
    reject("expired_award", transaction);
  const quantity = quantityOf(transaction);
  const remainder = source.quantity - quantity;
  if (remainder < 0n) reject("award_overspend", transaction);

  if (kind === "exercise" || kind === "release") {
    if (source.kind !== (kind === "exercise" ? "option" : "rsu"))
      reject("unsupported_award_operation", transaction);
    const balance =
      remainder === 0n
        ? undefined
        : Object.freeze({ ...source, quantity: remainder });
    const settlement = settleStock(
      snapshot,
      asOf,
      transaction,
      source,
      quantity,
    );
    return Object.freeze({
      kind,
      transaction,
      source,
      quantity,
      balance,
      settlement,
    });
  }

  const balanceId = textField(transaction, "balance_security_id");
  if ((balanceId === undefined) !== (remainder === 0n))
    reject("award_balance_mismatch", transaction);
  if (
    source.issuance.vestings !== undefined &&
    (remainder > 0n || kind === "transfer")
  )
    reject("unsupported_award_allocation", transaction);

  const replacement = (id: string) =>
    successor(
      snapshot,
      snapshot.securityById(id)!.issuance,
      source,
      transaction,
    );
  const balance = balanceId === undefined ? undefined : replacement(balanceId);
  if (balance && balance.quantity !== remainder)
    reject("award_balance_mismatch", transaction);
  if (kind === "cancellation")
    return Object.freeze({ kind, transaction, source, quantity, balance });

  const recipients = textList(transaction, "resulting_security_ids").map(
    replacement,
  );
  if (
    recipients.reduce((total, position) => total + position.quantity, 0n) !==
    quantity
  )
    reject("award_result_mismatch", transaction);
  return Object.freeze({
    kind,
    transaction,
    source,
    quantity,
    balance,
    recipients: Object.freeze(recipients),
  });
}

const movementKinds = new Map<
  OcfTransaction["object_type"],
  AwardMovement["kind"]
>([
  ["TX_PLAN_SECURITY_EXERCISE", "exercise"],
  ["TX_EQUITY_COMPENSATION_EXERCISE", "exercise"],
  ["TX_PLAN_SECURITY_RELEASE", "release"],
  ["TX_EQUITY_COMPENSATION_RELEASE", "release"],
  ["TX_PLAN_SECURITY_CANCELLATION", "cancellation"],
  ["TX_EQUITY_COMPENSATION_CANCELLATION", "cancellation"],
  ["TX_PLAN_SECURITY_TRANSFER", "transfer"],
  ["TX_EQUITY_COMPENSATION_TRANSFER", "transfer"],
]);

function orderAwards(snapshot: OcfSnapshot): readonly OcfTransaction[] {
  const preferred = snapshot.transactions.filter(
    ({ object_type }) =>
      object_type.startsWith("TX_PLAN_SECURITY_") ||
      object_type.startsWith("TX_EQUITY_COMPENSATION_"),
  );
  const prerequisites = new Map<OcfTransaction, Set<OcfTransaction>>();
  const retirements = new Map<OcfTransaction, string>();
  const lastRetention = new Map<string, OcfTransaction>();

  for (const transaction of preferred) {
    const id = textField(transaction, "security_id")!;
    const predecessor = transaction.object_type.endsWith("_ISSUANCE")
      ? snapshot.resultParentBySecurityId(id)
      : snapshot.securityById(id)!.issuance;
    if (predecessor?.date === transaction.date)
      addDependency(prerequisites, transaction, predecessor);

    const kind = movementKinds.get(transaction.object_type);
    if (!kind) continue;
    const key = `${transaction.date}/${id}`;
    if (kind === "exercise" || kind === "release") {
      // A chain preserves their relative order with one edge per movement.
      const previous = lastRetention.get(key);
      if (previous) addDependency(prerequisites, transaction, previous);
      lastRetention.set(key, transaction);
    } else {
      retirements.set(transaction, key);
    }
  }
  for (const [retirement, key] of retirements) {
    const retention = lastRetention.get(key);
    if (retention) addDependency(prerequisites, retirement, retention);
  }
  // T15 checks award lineage for cycles. The extra edges share a source and
  // lead from operations that create only stock to award retirements.
  return orderByDependencies(preferred, prerequisites)!;
}

function replayAwards(snapshot: OcfSnapshot, asOf: string) {
  const active = new Map<string, AwardPosition>();
  const retiredOn = new Map<string, string>();
  const movements: AwardMovement[] = [];

  for (const transaction of orderAwards(snapshot)) {
    switch (transaction.object_type) {
      case "TX_PLAN_SECURITY_ISSUANCE":
      case "TX_EQUITY_COMPENSATION_ISSUANCE": {
        const issuance = transaction as OcfIssuance;
        if (!snapshot.resultParentBySecurityId(issuance.security_id))
          active.set(issuance.security_id, initialPosition(snapshot, issuance));
        break;
      }
      case "TX_PLAN_SECURITY_ACCEPTANCE":
      case "TX_EQUITY_COMPENSATION_ACCEPTANCE": {
        const id = textField(transaction, "security_id")!;
        if (!active.has(id) && retiredOn.get(id) !== transaction.date)
          reject("inactive_award", transaction);
        break;
      }
      default: {
        const kind = movementKinds.get(transaction.object_type);
        if (!kind) break;
        const id = textField(transaction, "security_id")!;
        const source = active.get(id);
        if (!source) reject("inactive_award", transaction);
        const movement = replayMovement(
          snapshot,
          asOf,
          transaction,
          source,
          kind,
        );
        movements.push(movement);
        if (movement.balance?.issuance.security_id !== id) {
          active.delete(id);
          retiredOn.set(id, transaction.date);
        }
        if (movement.balance)
          active.set(movement.balance.issuance.security_id, movement.balance);
        if (movement.kind === "transfer") {
          for (const recipient of movement.recipients)
            active.set(recipient.issuance.security_id, recipient);
        }
      }
    }
  }

  const outstanding: AwardPosition[] = [];
  const expiredPositions: AwardPosition[] = [];
  for (const id of [...active.keys()].sort(compareText)) {
    const position = active.get(id)!;
    (expired(position, asOf) ? expiredPositions : outstanding).push(position);
  }
  return Object.freeze({
    outstanding: Object.freeze(outstanding),
    expired: Object.freeze(expiredPositions),
    movements: Object.freeze(movements),
  });
}

/** Compose issued stock, share awards and convertible principal for a single checked revision. */
export function replayInstruments(input: unknown, asOf: string) {
  const stock = replayStock(input, asOf);
  if (!stock.ok) return stock;
  return replayInstrumentsFromStock(stock.value);
}

/** Reuse a checked stock replay for the same revision and cutoff. */
export function replayInstrumentsFromStock(stock: StockReplay["value"]) {
  const { snapshot } = stock.history;
  const convertibles = replayConvertibles(snapshot);
  if (!convertibles.ok) return convertibles;
  try {
    const awards = replayAwards(snapshot, snapshot.asOf);
    return {
      ok: true,
      value: Object.freeze({
        stock,
        awards,
        convertibles: convertibles.value,
      }),
    } as const;
  } catch (error) {
    if (!(error instanceof ReplayError)) throw error;
    return {
      ok: false,
      code: error.code,
      message: error.message,
      sourceId: error.sourceId,
    } as const;
  }
}
