import { buildClassHistory } from "./class-history.ts";
import { ExactValue } from "./exact-value.ts";
import { compareText } from "./ocf/replay-order.ts";
import { textField, textList } from "./ocf/relationship-types.ts";
import type { OcfIssuance, OcfTransaction } from "./ocf/relationship-types.ts";

type ClassHistory = Extract<
  ReturnType<typeof buildClassHistory>,
  { ok: true }
>["value"];

type StockPosition = {
  readonly securityId: OcfIssuance["security_id"];
  readonly stakeholderId: string;
  readonly stockClassId: string;
  readonly issuance: OcfIssuance;
  readonly parent: OcfTransaction | undefined;
  quantity: bigint;
  split: OcfTransaction | undefined;
};

export type StockQuantityChange = {
  readonly date: string;
  readonly stockClassId: string;
  readonly delta: bigint;
  readonly sourceIds: readonly string[];
};

const failures = {
  invalid_stock_quantity: "Stock quantities must be positive whole shares.",
  numeric_limit: "A stock quantity exceeds the exact arithmetic limits.",
  retired_stock_security:
    "A stock transaction requires an outstanding source security.",
  stock_overspend: "The transaction exceeds the outstanding stock quantity.",
  stock_balance_mismatch:
    "The stock balance issuance must match the exact positive remainder.",
  stock_result_mismatch:
    "The resulting stock issuances do not match the required quantity.",
  unsupported_stock_conversion:
    "Stock conversion requires one target class and an unambiguous dated conversion right.",
  fractional_stock_split:
    "The stock split produces fractional shares without a rounding policy.",
  unsupported_split_reissuance:
    "The split reissuance requires the latest split applied to its source security.",
  stock_split_work_limit:
    "Stock split replay exceeds the position update limit.",
} as const;

// Like T15's dependent vesting graph, attempts to revisit securities have a separate work bound.
const MAX_SPLIT_POSITION_UPDATES = 100_000;

class StockReplayError extends Error {
  readonly code: keyof typeof failures;
  readonly sourceId: OcfTransaction["id"];

  constructor(code: keyof typeof failures, sourceId: OcfTransaction["id"]) {
    super(failures[code]);
    this.code = code;
    this.sourceId = sourceId;
  }
}

function reject(code: keyof typeof failures, source: OcfTransaction): never {
  throw new StockReplayError(code, source.id);
}

function exact(source: OcfTransaction, compute: () => ExactValue): ExactValue {
  try {
    return compute();
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    reject("numeric_limit", source);
  }
}

function stockQuantity(source: OcfTransaction, field = "quantity"): bigint {
  const quantity = exact(source, () =>
    ExactValue.fromDecimal(textField(source, field)!),
  );
  if (quantity.denominator !== 1n || quantity.numerator <= 0n)
    reject("invalid_stock_quantity", source);
  return quantity.numerator;
}

function replay(history: ClassHistory) {
  const { snapshot } = history;
  const outstanding = new Map<string, StockPosition>();
  const retiredOn = new Map<string, string>();
  const byClass = new Map<string, Set<StockPosition>>();
  const quantityChanges: StockQuantityChange[] = [];
  const dailyChanges = new Map<
    string,
    { delta: bigint; sourceIds: Set<string> }
  >();
  let splitUpdates = 0;

  function changeQuantity(
    stockClassId: string,
    delta: bigint,
    sourceId: string,
    parentId?: string,
  ) {
    if (delta === 0n) return;
    let change = dailyChanges.get(stockClassId);
    if (!change) {
      change = { delta: 0n, sourceIds: new Set() };
      dailyChanges.set(stockClassId, change);
    }
    change.delta += delta;
    change.sourceIds.add(sourceId);
    if (parentId !== undefined) change.sourceIds.add(parentId);
  }

  function closeDay(date: string) {
    for (const [stockClassId, { delta, sourceIds }] of dailyChanges) {
      if (delta !== 0n)
        quantityChanges.push(
          Object.freeze({
            date,
            stockClassId,
            delta,
            sourceIds: Object.freeze([...sourceIds].sort(compareText)),
          }),
        );
    }
    dailyChanges.clear();
  }

  function sourcePosition(
    id: string,
    transaction: OcfTransaction,
  ): StockPosition {
    const source = outstanding.get(id);
    if (!source) reject("retired_stock_security", transaction);
    return source;
  }

  // T15 verifies the object, type and date of every referenced stock issuance.
  function issuanceById(id: string): OcfIssuance {
    return snapshot.securityById(id)!.issuance;
  }

  function resultQuantity(results: readonly OcfIssuance[]): bigint {
    return results.reduce(
      (total, issuance) => total + stockQuantity(issuance),
      0n,
    );
  }

  function issue(issuance: OcfIssuance) {
    const securityId = issuance.security_id;
    const stockClassId = textField(issuance, "stock_class_id")!;
    const position: StockPosition = {
      securityId,
      stakeholderId: issuance.stakeholder_id,
      stockClassId,
      issuance,
      parent: snapshot.resultParentBySecurityId(securityId),
      quantity: stockQuantity(issuance),
      split: undefined,
    };
    outstanding.set(securityId, position);
    let classPositions = byClass.get(stockClassId);
    if (!classPositions) {
      classPositions = new Set();
      byClass.set(stockClassId, classPositions);
    }
    classPositions.add(position);
    changeQuantity(
      stockClassId,
      position.quantity,
      issuance.id,
      position.parent?.id,
    );
  }

  function retire(position: StockPosition, transaction: OcfTransaction) {
    outstanding.delete(position.securityId);
    retiredOn.set(position.securityId, transaction.date);
    byClass.get(position.stockClassId)!.delete(position);
    changeQuantity(position.stockClassId, -position.quantity, transaction.id);
  }

  function splitClass(transaction: OcfTransaction) {
    const split = history.splitById(transaction.id)!;
    const classPositions = byClass.get(split.stockClassId);
    if (!classPositions) return;
    splitUpdates += classPositions.size;
    if (splitUpdates > MAX_SPLIT_POSITION_UPDATES)
      reject("stock_split_work_limit", transaction);
    let delta = 0n;
    for (const position of classPositions) {
      const adjusted = exact(transaction, () =>
        ExactValue.fromInteger(position.quantity).multiply(split.ratio),
      );
      if (adjusted.denominator !== 1n)
        reject("fractional_stock_split", transaction);
      delta += adjusted.numerator - position.quantity;
      position.quantity = adjusted.numerator;
      position.split = transaction;
    }
    changeQuantity(split.stockClassId, delta, transaction.id);
  }

  function convertedQuantity(
    transaction: OcfTransaction,
    source: StockPosition,
    consumed: bigint,
    results: readonly OcfIssuance[],
  ): bigint {
    const target = textField(results[0], "stock_class_id")!;
    if (
      results.some(
        (issuance) => textField(issuance, "stock_class_id") !== target,
      )
    )
      reject("unsupported_stock_conversion", transaction);
    const conversion = history.conversionAt(source.stockClassId, target, {
      transactionId: transaction.id,
      boundary: "before",
    });
    if (conversion.kind !== "resolved")
      reject("unsupported_stock_conversion", transaction);
    const { ratio, rounding } = conversion.mechanism;
    return exact(transaction, () =>
      ExactValue.fromInteger(consumed).multiply(ratio),
    ).round(0, rounding);
  }

  function changeOwnership(transaction: OcfTransaction) {
    const source = sourcePosition(
      textField(transaction, "security_id")!,
      transaction,
    );
    const type = transaction.object_type;

    const consumed =
      type === "TX_STOCK_REISSUANCE"
        ? source.quantity
        : stockQuantity(
            transaction,
            type === "TX_STOCK_CONVERSION" ? "quantity_converted" : "quantity",
          );
    const remainder = source.quantity - consumed;
    if (remainder < 0n) reject("stock_overspend", transaction);
    const balanceId = textField(transaction, "balance_security_id");
    if (
      balanceId === undefined
        ? remainder !== 0n
        : remainder !== stockQuantity(issuanceById(balanceId))
    )
      reject("stock_balance_mismatch", transaction);

    const results = textList(transaction, "resulting_security_ids").map(
      issuanceById,
    );
    switch (type) {
      case "TX_STOCK_REISSUANCE": {
        const splitId = textField(transaction, "split_transaction_id");
        if (splitId !== undefined && source.split?.id !== splitId)
          reject("unsupported_split_reissuance", transaction);
        // The class split already changed the source quantity. Replace that balance once.
        if (resultQuantity(results) !== consumed)
          reject("stock_result_mismatch", transaction);
        break;
      }
      case "TX_STOCK_TRANSFER":
        if (resultQuantity(results) !== consumed)
          reject("stock_result_mismatch", transaction);
        break;
      case "TX_STOCK_CONVERSION":
        if (
          resultQuantity(results) !==
          convertedQuantity(transaction, source, consumed, results)
        )
          reject("stock_result_mismatch", transaction);
        break;
    }
    retire(source, transaction);
  }

  function consolidate(transaction: OcfTransaction) {
    const sources = textList(transaction, "security_ids").map((id) =>
      sourcePosition(id, transaction),
    );
    const total = sources.reduce(
      (sum, position) => sum + position.quantity,
      0n,
    );
    const result = issuanceById(
      textField(transaction, "resulting_security_id")!,
    );
    if (stockQuantity(result) !== total)
      reject("stock_result_mismatch", transaction);
    for (const position of sources) retire(position, transaction);
  }

  let date: string | undefined;
  for (const transaction of snapshot.transactions) {
    if (date !== undefined && date !== transaction.date) closeDay(date);
    date = transaction.date;
    switch (transaction.object_type) {
      case "TX_STOCK_ISSUANCE":
        issue(issuanceById(textField(transaction, "security_id")!));
        break;
      case "TX_STOCK_CLASS_SPLIT":
        splitClass(transaction);
        break;
      case "TX_STOCK_CONSOLIDATION":
        consolidate(transaction);
        break;
      case "TX_STOCK_ACCEPTANCE": {
        const id = textField(transaction, "security_id")!;
        // Acceptance is quantity-neutral, and the ID tie-break gives no time of day.
        if (!outstanding.has(id) && retiredOn.get(id) !== transaction.date)
          reject("retired_stock_security", transaction);
        break;
      }
      case "TX_STOCK_CANCELLATION":
      case "TX_STOCK_CONVERSION":
      case "TX_STOCK_REISSUANCE":
      case "TX_STOCK_REPURCHASE":
      case "TX_STOCK_TRANSFER":
        changeOwnership(transaction);
        break;
    }
  }
  if (date !== undefined) closeDay(date);
  const positions = [...outstanding.values()].sort((left, right) =>
    compareText(left.securityId, right.securityId),
  );
  return Object.freeze({
    history,
    positions: Object.freeze(
      positions.map((position) => Object.freeze(position)),
    ),
    quantityChanges: Object.freeze(quantityChanges),
  });
}

/** Replay issued stock for an authorized ledger revision through a civil date. */
export function replayStock(input: unknown, asOf: string) {
  const history = buildClassHistory(input, asOf);
  if (!history.ok) return history;
  try {
    return { ok: true, value: replay(history.value) } as const;
  } catch (error) {
    if (!(error instanceof StockReplayError)) throw error;
    return {
      ok: false,
      code: error.code,
      message: error.message,
      sourceId: error.sourceId,
    } as const;
  }
}
