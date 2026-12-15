import { ExactValue } from "./exact-value.ts";
import { compareText } from "./ocf/replay-order.ts";
import { textField, textList } from "./ocf/relationship-types.ts";
import type { OcfTransaction } from "./ocf/relationship-types.ts";
import type { replayStock } from "./stock-replay.ts";

type Stock = Extract<ReturnType<typeof replayStock>, { ok: true }>["value"];

const zero = ExactValue.fromInteger(0n);
const MAX_LINEAGE_WORK = 100_000;

export type UnresolvedStockVesting = {
  readonly kind: "unresolved";
  readonly reason:
    | "missing_schedule"
    | "competing_schedule"
    | "unallocated_movement"
    | "unallocated_conversion";
  readonly sourceId: string;
};

type ResolvedStockVesting = {
  readonly kind: "resolved";
  readonly vestedQuantity: ExactValue;
  readonly unvestedQuantity: ExactValue;
};

export type StockVestingAmounts = ResolvedStockVesting | UnresolvedStockVesting;

type Restriction = ExactValue | UnresolvedStockVesting;

type Lot = {
  readonly quantity: ExactValue;
  readonly originSecurityIds: readonly string[];
  readonly restriction: Restriction;
};

export type Seeds = ReadonlyMap<string, ExactValue>;
export type LocalEvidence = ReadonlyMap<string, UnresolvedStockVesting>;

const messages = {
  stock_vesting_lineage_limit: "Stock vesting exceeds the lineage work limit.",
  stock_vesting_quantity_mismatch:
    "Stock vesting quantities do not agree with stock replay.",
} as const;

export class StockVestingLineageError extends Error {
  readonly code: keyof typeof messages;
  readonly sourceId: string | undefined;

  constructor(code: keyof typeof messages, sourceId?: string) {
    super(messages[code]);
    this.code = code;
    this.sourceId = sourceId;
  }
}

export function vestingAmounts(
  quantity: ExactValue,
  restriction: Restriction,
): StockVestingAmounts {
  if (!(restriction instanceof ExactValue)) return restriction;
  return {
    kind: "resolved",
    vestedQuantity: quantity.subtract(restriction),
    unvestedQuantity: restriction,
  };
}

function allocate(
  source: Lot,
  quantity: ExactValue,
  transaction: OcfTransaction,
  converted: boolean,
): Restriction {
  const { restriction } = source;
  if (!(restriction instanceof ExactValue)) return restriction;
  if (restriction.compare(zero) === 0) return restriction;
  if (converted) {
    return {
      kind: "unresolved",
      reason: "unallocated_conversion",
      sourceId: transaction.id,
    };
  }
  if (quantity.compare(source.quantity) === 0) return restriction;
  if (restriction.compare(source.quantity) === 0) return quantity;
  return {
    kind: "unresolved",
    reason: "unallocated_movement",
    sourceId: transaction.id,
  };
}

export function traceStockVesting(
  stock: Stock,
  originals: Seeds,
  localEvidence: LocalEvidence,
) {
  const { history } = stock;
  const { snapshot } = history;
  const active = new Map<string, Lot>();
  const activeByClass = new Map<string, Set<string>>();
  const incoming = new Map<string, Lot>();
  let work = 0;

  function charge(amount: number, sourceId: string) {
    work += amount;
    if (work > MAX_LINEAGE_WORK) {
      throw new StockVestingLineageError(
        "stock_vesting_lineage_limit",
        sourceId,
      );
    }
  }

  function remove(id: string) {
    const lot = active.get(id);
    if (lot) {
      active.delete(id);
      const issuance = snapshot.securityById(id)!.issuance;
      const classId = textField(issuance, "stock_class_id")!;
      activeByClass.get(classId)!.delete(id);
    }
    return lot;
  }

  function quantityOf(id: string) {
    const issuance = snapshot.securityById(id)!.issuance;
    return ExactValue.fromDecimal(textField(issuance, "quantity")!);
  }

  function issue(transaction: OcfTransaction) {
    const id = textField(transaction, "security_id")!;
    const inherited = incoming.get(id);
    incoming.delete(id);
    const original = originals.get(id);
    const local = localEvidence.get(id);
    let restriction = inherited?.restriction ?? original ?? local;
    if (local?.reason === "competing_schedule") restriction = local;
    if (restriction === undefined) return;

    const origin = original === undefined ? [] : [id];
    const originSecurityIds = inherited?.originSecurityIds ?? origin;
    charge(1 + originSecurityIds.length, transaction.id);
    const quantity = quantityOf(id);
    active.set(id, { quantity, originSecurityIds, restriction });
    const classId = textField(transaction, "stock_class_id")!;
    const ids = activeByClass.get(classId);
    if (ids) ids.add(id);
    else activeByClass.set(classId, new Set([id]));
  }

  function split(transaction: OcfTransaction) {
    const { stockClassId, ratio } = history.splitById(transaction.id)!;
    const ids = activeByClass.get(stockClassId);
    if (!ids) return;
    charge(ids.size, transaction.id);
    for (const id of ids) {
      const lot = active.get(id)!;
      let { restriction } = lot;
      if (restriction instanceof ExactValue) {
        restriction = restriction.multiply(ratio);
      }
      const quantity = lot.quantity.multiply(ratio);
      active.set(id, { ...lot, quantity, restriction });
    }
  }

  function move(transaction: OcfTransaction) {
    const source = remove(textField(transaction, "security_id")!);
    if (!source) return;
    const results = textList(transaction, "resulting_security_ids");
    const balanceId = textField(transaction, "balance_security_id");
    charge(1 + results.length, transaction.id);
    const receive = (id: string, converted: boolean) => {
      const quantity = quantityOf(id);
      incoming.set(id, {
        quantity,
        originSecurityIds: source.originSecurityIds,
        restriction: allocate(source, quantity, transaction, converted),
      });
    };

    if (balanceId !== undefined) receive(balanceId, false);
    const isConversion = transaction.object_type === "TX_STOCK_CONVERSION";
    for (const id of results) receive(id, isConversion);
  }

  function consolidate(transaction: OcfTransaction) {
    const ids = textList(transaction, "security_ids");
    charge(ids.length, transaction.id);
    const origins = new Set<string>();
    let restriction: Restriction | undefined;
    for (const id of ids) {
      const lot = remove(id);
      if (!lot) continue;
      charge(lot.originSecurityIds.length, transaction.id);
      for (const origin of lot.originSecurityIds) origins.add(origin);
      const next = lot.restriction;
      if (!(restriction instanceof ExactValue)) {
        restriction ??= next;
        continue;
      }
      if (next instanceof ExactValue) restriction = restriction.add(next);
      else restriction = next;
    }
    if (restriction === undefined) return;
    const id = textField(transaction, "resulting_security_id")!;
    incoming.set(id, {
      quantity: quantityOf(id),
      originSecurityIds: [...origins].sort(compareText),
      restriction,
    });
  }

  for (const transaction of snapshot.transactions) {
    switch (transaction.object_type) {
      case "TX_STOCK_ISSUANCE":
        issue(transaction);
        break;
      case "TX_STOCK_CLASS_SPLIT":
        split(transaction);
        break;
      case "TX_STOCK_CONSOLIDATION":
        consolidate(transaction);
        break;
      case "TX_STOCK_CANCELLATION":
      case "TX_STOCK_CONVERSION":
      case "TX_STOCK_REISSUANCE":
      case "TX_STOCK_REPURCHASE":
      case "TX_STOCK_TRANSFER":
        move(transaction);
        break;
    }
  }

  const current: {
    readonly position: Stock["positions"][number];
    readonly originSecurityIds: readonly string[];
    readonly vesting: StockVestingAmounts;
  }[] = [];
  for (const position of stock.positions) {
    const lot = active.get(position.securityId);
    if (!lot) continue;
    const quantity = ExactValue.fromInteger(position.quantity);
    const { restriction } = lot;
    const invalidRestriction =
      restriction instanceof ExactValue && restriction.compare(quantity) > 0;
    if (quantity.compare(lot.quantity) !== 0 || invalidRestriction) {
      throw new StockVestingLineageError(
        "stock_vesting_quantity_mismatch",
        position.issuance.id,
      );
    }
    current.push({
      position,
      originSecurityIds: lot.originSecurityIds,
      vesting: vestingAmounts(quantity, restriction),
    });
  }
  if (current.length !== active.size || incoming.size !== 0) {
    throw new StockVestingLineageError("stock_vesting_quantity_mismatch");
  }
  return current;
}
