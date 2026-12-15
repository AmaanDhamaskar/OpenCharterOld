import { isDeepStrictEqual } from "node:util";
import { ExactValue } from "./exact-value.ts";
import { compareText } from "./ocf/replay-order.ts";
import {
  recordField,
  recordList,
  textField,
  textList,
} from "./ocf/relationship-types.ts";
import type {
  JsonFields,
  OcfIssuance,
  OcfObjectId,
  OcfSecurityId,
  OcfTransaction,
} from "./ocf/relationship-types.ts";
import type { replayStock } from "./stock-replay.ts";

type StockReplay = Extract<
  ReturnType<typeof replayStock>,
  { ok: true }
>["value"];

type WarrantQuantity =
  | { readonly kind: "exact"; readonly shares: bigint }
  | {
      readonly kind: "reported";
      readonly source: string;
      readonly decimal: string;
    }
  | { readonly kind: "missing"; readonly source: string | undefined };

interface ExerciseWindow {
  readonly startsOn?: string;
  readonly endsOn?: string;
}

interface Trigger {
  readonly record: JsonFields;
  readonly mechanism: JsonFields;
  readonly window: ExerciseWindow;
  readonly fixedShares: bigint | undefined;
  readonly stockClassId: string | undefined;
}

interface WarrantPosition {
  readonly issuance: OcfIssuance;
  readonly originalIssuance: OcfIssuance;
  readonly holderId: string;
  readonly quantity: WarrantQuantity;
  readonly targetStockClassId: string | undefined;
  readonly eligibleThrough: string | undefined;
}

export interface UnresolvedWarrantSettlement {
  readonly position: WarrantPosition;
  readonly settlementDate: string;
}

interface WarrantTerms {
  readonly position: WarrantPosition;
  readonly triggers: ReadonlyMap<string, Trigger>;
  readonly automaticDate: string | undefined;
}

interface ExerciseResult {
  readonly securityId: OcfSecurityId;
  readonly issuanceId: OcfObjectId;
  readonly shares: bigint;
}

type Movement = Readonly<{
  transaction: OcfTransaction;
  source: WarrantPosition;
  shares: bigint;
}> &
  (
    | {
        readonly kind: "transfer";
        readonly balance: WarrantPosition | undefined;
        readonly recipients: readonly WarrantPosition[];
      }
    | {
        readonly kind: "cancellation";
        readonly balance: WarrantPosition | undefined;
      }
    | {
        readonly kind: "exercise";
        readonly trigger: JsonFields;
        readonly stockClassId: string;
        readonly stockResults: readonly ExerciseResult[];
      }
  );

const messages = {
  numeric_limit: "A warrant quantity exceeds the exact numeric limit.",
  invalid_warrant_quantity:
    "A reported warrant quantity must be nonnegative and an exact quantity must be positive whole shares.",
  invalid_warrant_dates: "Warrant terms conflict with their effective dates.",
  inactive_warrant: "The source warrant is no longer outstanding.",
  expired_warrant: "The source warrant has expired.",
  unresolved_warrant_quantity:
    "This warrant operation requires a fixed quantity.",
  warrant_balance_mismatch:
    "The warrant balance does not match the required remainder.",
  warrant_result_mismatch:
    "The resulting issuances do not match the required warrant quantity.",
  warrant_terms_mismatch:
    "A warrant successor changes its recorded rights or restrictions.",
  unsupported_warrant_trigger:
    "The recorded trigger cannot establish an exact warrant exercise.",
  warrant_trigger_date_mismatch:
    "The exercise date falls outside the recorded trigger.",
  unresolved_automatic_warrant_settlement:
    "A dated automatic warrant trigger lacks recorded settlement.",
  unsupported_warrant_division:
    "Dividing a warrant requires fixed exercise rights.",
  unsupported_warrant_vesting:
    "The operation requires reconciliation of warrant vesting.",
  inconsistent_warrant_quantity:
    "The warrant quantity conflicts with a fixed exercise right.",
} as const;

class WarrantReplayError extends Error {
  readonly code: keyof typeof messages;
  readonly sourceId: OcfObjectId;

  constructor(code: keyof typeof messages, sourceId: OcfObjectId) {
    super(messages[code]);
    this.code = code;
    this.sourceId = sourceId;
  }
}

function reject(code: keyof typeof messages, record: OcfTransaction): never {
  throw new WarrantReplayError(code, record.id);
}

function decimal(input: string, record: OcfTransaction): ExactValue {
  try {
    return ExactValue.fromDecimal(input);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    reject("numeric_limit", record);
  }
}

function wholeShares(input: string, record: OcfTransaction): bigint {
  const value = decimal(input, record);
  if (value.denominator !== 1n || value.numerator <= 0n)
    reject("invalid_warrant_quantity", record);
  return value.numerator;
}

function readQuantity(issuance: OcfIssuance): WarrantQuantity {
  const amount = textField(issuance, "quantity");
  const source = textField(issuance, "quantity_source");
  if (amount === undefined) return Object.freeze({ kind: "missing", source });
  if (source === "INSTRUMENT_FIXED")
    return Object.freeze({
      kind: "exact",
      shares: wholeShares(amount, issuance),
    });

  if (decimal(amount, issuance).numerator < 0n)
    reject("invalid_warrant_quantity", issuance);
  return Object.freeze({
    kind: "reported",
    source: source ?? "UNSPECIFIED",
    decimal: amount,
  });
}

function knownTarget(right: JsonFields): string | undefined {
  return right.type === "WARRANT_CONVERSION_RIGHT" &&
    right.converts_to_future_round !== true
    ? textField(right, "converts_to_stock_class_id")
    : undefined;
}

function resolveTarget(
  targets: ReadonlySet<string | undefined>,
  stock: StockReplay,
  asOf: string,
): string | undefined {
  const [target] = targets;
  return targets.size === 1 &&
    target !== undefined &&
    stock.history.stockClassAt(target, { date: asOf })
    ? target
    : undefined;
}

function overlapsExerciseWindow(
  window: ExerciseWindow,
  from: string,
  through: string | undefined,
): boolean {
  return (
    (window.endsOn === undefined || window.endsOn >= from) &&
    (window.startsOn === undefined ||
      through === undefined ||
      window.startsOn <= through)
  );
}

function readTerms(
  issuance: OcfIssuance,
  stock: StockReplay,
  asOf: string,
  originalIssuance = issuance,
): WarrantTerms {
  const quantity = readQuantity(issuance);
  const quantityBound =
    quantity.kind === "reported" &&
    (quantity.source === "INSTRUMENT_MIN" ||
      quantity.source === "INSTRUMENT_MAX")
      ? decimal(quantity.decimal, issuance)
      : undefined;
  const triggers = new Map<string, Trigger>();
  const targets = new Set<string | undefined>();
  const expiration = textField(issuance, "warrant_expiration_date");
  // Successors carry the original terms, including any elapsed elective window.
  const startOfLifetime = originalIssuance.date;
  let finalRangeEnd: string | undefined;
  let unbounded = false;
  let automaticDate: string | undefined;
  for (const record of recordList(issuance, "exercise_triggers")) {
    const right = recordField(record, "conversion_right")!;
    const mechanism = recordField(right, "conversion_mechanism")!;
    const stockClassId = knownTarget(right);
    let window: ExerciseWindow = {};
    targets.add(stockClassId);
    const fixedShares =
      right.type === "WARRANT_CONVERSION_RIGHT" &&
      mechanism.type === "FIXED_AMOUNT_CONVERSION"
        ? wholeShares(textField(mechanism, "converts_to_quantity")!, issuance)
        : undefined;
    if (fixedShares !== undefined) {
      if (quantity.kind === "exact" && fixedShares !== quantity.shares)
        reject("inconsistent_warrant_quantity", issuance);
      if (quantity.kind === "reported" && quantityBound !== undefined) {
        const comparison = quantityBound.compare(
          ExactValue.fromInteger(fixedShares),
        );
        if (
          (quantity.source === "INSTRUMENT_MIN" && comparison > 0) ||
          (quantity.source === "INSTRUMENT_MAX" && comparison < 0)
        )
          reject("inconsistent_warrant_quantity", issuance);
      }
    }

    if (record.type === "ELECTIVE_IN_RANGE") {
      const start = textField(record, "start_date")!;
      const end = textField(record, "end_date")!;
      if (start > end) reject("invalid_warrant_dates", issuance);
      window = { startsOn: start, endsOn: end };
      if (finalRangeEnd === undefined || end > finalRangeEnd)
        finalRangeEnd = end;
    } else {
      unbounded = true;
    }

    if (record.type === "AUTOMATIC_ON_DATE") {
      const date = textField(record, "trigger_date")!;
      window = { startsOn: date, endsOn: date };
      if (automaticDate === undefined || date < automaticDate)
        automaticDate = date;
    }
    if (!overlapsExerciseWindow(window, startOfLifetime, expiration))
      reject("invalid_warrant_dates", issuance);

    triggers.set(textField(record, "trigger_id")!, {
      record,
      mechanism,
      window,
      stockClassId,
      fixedShares,
    });
  }

  let eligibleThrough = expiration;
  if (
    !unbounded &&
    finalRangeEnd !== undefined &&
    (eligibleThrough === undefined || finalRangeEnd < eligibleThrough)
  )
    eligibleThrough = finalRangeEnd;
  if (eligibleThrough !== undefined && eligibleThrough < issuance.date)
    reject("invalid_warrant_dates", issuance);

  return {
    position: Object.freeze({
      issuance,
      originalIssuance,
      holderId: issuance.stakeholder_id,
      quantity,
      targetStockClassId: resolveTarget(targets, stock, asOf),
      eligibleThrough,
    }),
    triggers,
    automaticDate,
  };
}

function isExpired(position: WarrantPosition, date: string): boolean {
  return (
    position.eligibleThrough !== undefined && date > position.eligibleThrough
  );
}

function hasVesting(issuance: OcfIssuance): boolean {
  return (
    issuance.vesting_terms_id !== undefined || issuance.vestings !== undefined
  );
}

// Compare the trigger by ID and retain all terms apart from the divided fixed amount.
function triggerTerms(trigger: Trigger): JsonFields {
  if (trigger.fixedShares === undefined) return trigger.record;
  const right = recordField(trigger.record, "conversion_right")!;
  return {
    ...trigger.record,
    conversion_right: {
      ...right,
      conversion_mechanism: {
        ...trigger.mechanism,
        converts_to_quantity: null,
      },
    },
  };
}

function checkSuccessor(
  source: WarrantTerms,
  successor: WarrantTerms,
  transaction: OcfTransaction,
) {
  const original = source.position.issuance;
  const next = successor.position.issuance;
  const originalPrice = recordField(original, "exercise_price");
  const nextPrice = recordField(next, "exercise_price");
  if (originalPrice && nextPrice) {
    if (
      originalPrice.currency !== nextPrice.currency ||
      decimal(textField(originalPrice, "amount")!, original).compare(
        decimal(textField(nextPrice, "amount")!, next),
      ) !== 0
    )
      reject("warrant_terms_mismatch", transaction);
  } else if (originalPrice !== nextPrice) {
    reject("warrant_terms_mismatch", transaction);
  }
  for (const field of [
    "warrant_expiration_date",
    "vesting_terms_id",
    "vestings",
  ]) {
    if (!isDeepStrictEqual(original[field], next[field]))
      reject("warrant_terms_mismatch", transaction);
  }
  if (source.triggers.size !== successor.triggers.size)
    reject("warrant_terms_mismatch", transaction);
  for (const [id, trigger] of source.triggers) {
    const nextTrigger = successor.triggers.get(id);
    if (
      !nextTrigger ||
      !isDeepStrictEqual(triggerTerms(trigger), triggerTerms(nextTrigger))
    )
      reject("warrant_terms_mismatch", transaction);
  }
}

function exercise(
  stock: StockReplay,
  source: WarrantTerms,
  transaction: OcfTransaction,
): Movement {
  const { snapshot } = stock.history;
  const { position } = source;
  if (hasVesting(position.issuance))
    reject("unsupported_warrant_vesting", transaction);

  const trigger = source.triggers.get(textField(transaction, "trigger_id")!)!;
  const { record, fixedShares, stockClassId } = trigger;
  if (
    stockClassId === undefined ||
    fixedShares === undefined ||
    (record.type !== "ELECTIVE_IN_RANGE" &&
      record.type !== "AUTOMATIC_ON_DATE" &&
      record.type !== "ELECTIVE_AT_WILL")
  )
    reject("unsupported_warrant_trigger", transaction);
  if (
    !overlapsExerciseWindow(trigger.window, transaction.date, transaction.date)
  )
    reject("warrant_trigger_date_mismatch", transaction);

  // T15 checks exclusive parentage and settlement date. T16 has already replayed
  // each linked issuance exactly once, which may have moved since settlement.
  const stockResults = textList(transaction, "resulting_security_ids").map(
    (id) => {
      const { issuance } = snapshot.securityById(id)!;
      return Object.freeze({
        securityId: issuance.security_id,
        issuanceId: issuance.id,
        shares: wholeShares(textField(issuance, "quantity")!, issuance),
      });
    },
  );
  if (
    stockResults.reduce((sum, result) => sum + result.shares, 0n) !==
    fixedShares
  )
    reject("warrant_result_mismatch", transaction);
  return Object.freeze({
    kind: "exercise",
    transaction,
    source: position,
    shares: fixedShares,
    stockClassId,
    trigger: record,
    stockResults: Object.freeze(stockResults),
  });
}

function exactQuantity(
  position: WarrantPosition,
  transaction: OcfTransaction,
): bigint {
  if (position.quantity.kind !== "exact")
    reject("unresolved_warrant_quantity", transaction);
  return position.quantity.shares;
}

function changeWarrants(
  stock: StockReplay,
  source: WarrantTerms,
  transaction: OcfTransaction,
  asOf: string,
): { movement: Movement; successors: WarrantTerms[] } {
  const position = source.position;
  const available = exactQuantity(position, transaction);
  const shares = wholeShares(textField(transaction, "quantity")!, transaction);
  const remaining = available - shares;
  const successors: WarrantTerms[] = [];
  const balanceId = textField(transaction, "balance_security_id");
  if (remaining < 0n || (remaining === 0n) !== (balanceId === undefined))
    reject("warrant_balance_mismatch", transaction);
  const transferring = transaction.object_type === "TX_WARRANT_TRANSFER";
  const resultIds = textList(transaction, "resulting_security_ids");
  if (
    hasVesting(position.issuance) &&
    (transferring || balanceId !== undefined)
  )
    reject("unsupported_warrant_vesting", transaction);
  if (
    (balanceId !== undefined || resultIds.length > 1) &&
    (source.triggers.size === 0 ||
      [...source.triggers.values()].some(
        (trigger) => trigger.fixedShares === undefined,
      ))
  )
    reject("unsupported_warrant_division", transaction);

  const balance = balanceId === undefined ? undefined : successor(balanceId);
  if (balance && exactQuantity(balance, transaction) !== remaining)
    reject("warrant_balance_mismatch", transaction);
  const recipients = resultIds.map(successor);
  if (
    transferring &&
    recipients.reduce(
      (sum, recipient) => sum + exactQuantity(recipient, transaction),
      0n,
    ) !== shares
  )
    reject("warrant_result_mismatch", transaction);

  const base = { transaction, source: position, shares, balance };
  const movement = transferring
    ? Object.freeze({
        ...base,
        kind: "transfer" as const,
        recipients: Object.freeze(recipients),
      })
    : Object.freeze({ ...base, kind: "cancellation" as const });
  return { movement, successors };

  function successor(id: string): WarrantPosition {
    const issuance = stock.history.snapshot.securityById(id)!.issuance;
    const terms = readTerms(issuance, stock, asOf, position.originalIssuance);
    checkSuccessor(source, terms, transaction);
    successors.push(terms);
    return terms.position;
  }
}

function replay(
  stock: StockReplay,
  asOf: string,
  priorUnresolved: UnresolvedWarrantSettlement[] | undefined,
) {
  const { snapshot } = stock.history;
  const active = new Map<string, WarrantTerms>();
  const retired = new Map<
    string,
    { position: WarrantPosition; date: string }
  >();
  const acceptances: {
    readonly position: WarrantPosition;
    readonly transaction: OcfTransaction;
  }[] = [];
  const movements: Movement[] = [];

  for (const transaction of snapshot.transactions) {
    switch (transaction.object_type) {
      case "TX_WARRANT_ISSUANCE": {
        const issuance = transaction as OcfIssuance;
        if (!snapshot.resultParentBySecurityId(issuance.security_id))
          active.set(issuance.security_id, readTerms(issuance, stock, asOf));
        break;
      }
      case "TX_WARRANT_ACCEPTANCE": {
        const id = textField(transaction, "security_id")!;
        const prior = retired.get(id);
        // Like stock acceptance, same-day retirement has no known time of day.
        const position =
          active.get(id)?.position ??
          (prior?.date === transaction.date ? prior.position : undefined);
        if (!position) reject("inactive_warrant", transaction);
        if (isExpired(position, transaction.date))
          reject("expired_warrant", transaction);
        acceptances.push(Object.freeze({ position, transaction }));
        break;
      }
      case "TX_WARRANT_CANCELLATION":
      case "TX_WARRANT_EXERCISE":
      case "TX_WARRANT_TRANSFER": {
        const id = textField(transaction, "security_id")!;
        const terms = active.get(id);
        if (!terms) reject("inactive_warrant", transaction);
        if (
          terms.automaticDate !== undefined &&
          transaction.date > terms.automaticDate
        )
          reject("unresolved_automatic_warrant_settlement", transaction);
        if (isExpired(terms.position, transaction.date))
          reject("expired_warrant", transaction);

        if (transaction.object_type === "TX_WARRANT_EXERCISE") {
          movements.push(exercise(stock, terms, transaction));
        } else {
          const { movement, successors } = changeWarrants(
            stock,
            terms,
            transaction,
            asOf,
          );
          movements.push(movement);
          for (const successor of successors)
            active.set(successor.position.issuance.security_id, successor);
        }
        active.delete(id);
        retired.set(id, { position: terms.position, date: transaction.date });
        break;
      }
    }
  }

  const outstanding: WarrantPosition[] = [];
  const expired: WarrantPosition[] = [];
  for (const id of [...active.keys()].sort(compareText)) {
    const { position, triggers, automaticDate } = active.get(id)!;
    // All recorded movements on the cutoff day have now been applied.
    if (automaticDate !== undefined && automaticDate <= asOf) {
      if (!priorUnresolved)
        reject("unresolved_automatic_warrant_settlement", position.issuance);
      priorUnresolved.push(
        Object.freeze({ position, settlementDate: automaticDate }),
      );
      continue;
    }
    if (isExpired(position, asOf)) {
      expired.push(position);
      continue;
    }

    // A dated automatic trigger is within the original lifetime and takes
    // precedence over any later expiration for the remaining rights.
    const lastExerciseDay = automaticDate ?? position.eligibleThrough;
    const targets = new Set<string | undefined>();
    for (const { window, stockClassId } of triggers.values()) {
      if (overlapsExerciseWindow(window, asOf, lastExerciseDay))
        targets.add(stockClassId);
    }
    const targetStockClassId = resolveTarget(targets, stock, asOf);
    outstanding.push(
      targetStockClassId === position.targetStockClassId
        ? position
        : Object.freeze({ ...position, targetStockClassId }),
    );
  }
  return Object.freeze({
    outstanding: Object.freeze(outstanding),
    expired: Object.freeze(expired),
    acceptances: Object.freeze(acceptances),
    movements: Object.freeze(movements),
  });
}

/**
 * Replay warrants and linked stock through an inclusive civil date.
 * A posting baseline may collect open settlements after all recorded movements.
 */
export function replayWarrants(
  stock: StockReplay,
  asOf: string,
  priorUnresolved?: UnresolvedWarrantSettlement[],
) {
  if (stock.history.asOf !== asOf) {
    return {
      ok: false,
      code: "invalid_cutoff",
      message: "The warrant cutoff must agree with the stock replay.",
    } as const;
  }

  try {
    return { ok: true, value: replay(stock, asOf, priorUnresolved) } as const;
  } catch (error) {
    if (!(error instanceof WarrantReplayError)) throw error;
    return {
      ok: false,
      code: error.code,
      message: error.message,
      sourceId: error.sourceId,
    } as const;
  }
}
