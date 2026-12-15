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
    | "unallocated_conversion"
    | "unsupported_acceleration_basis";
  readonly sourceId: string;
};

type ResolvedStockVesting = {
  readonly kind: "resolved";
  readonly vestedQuantity: ExactValue;
  readonly unvestedQuantity: ExactValue;
};

export type StockVestingAmounts = ResolvedStockVesting | UnresolvedStockVesting;

type Restriction = ExactValue | UnresolvedStockVesting;

type OriginSources = {
  readonly possibleSecurityIds: readonly string[];
  readonly mayIncludeUntrackedStock: boolean;
  readonly unresolvedMovementIds: readonly string[];
};

type StockOriginAllocation =
  | {
      readonly kind: "resolved";
      readonly originSecurityIds: readonly string[];
      readonly includesUntrackedStock: boolean;
    }
  | ({ readonly kind: "unresolved" } & OriginSources);

type Lot = {
  readonly quantity: ExactValue;
  readonly origins: OriginSources;
  readonly restriction: Restriction;
};

export type Seeds = ReadonlyMap<string, Restriction>;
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

    const origins = inherited?.origins ?? {
      possibleSecurityIds: original === undefined ? [] : [id],
      mayIncludeUntrackedStock: original === undefined,
      unresolvedMovementIds: [],
    };
    charge(
      1 +
        origins.possibleSecurityIds.length +
        origins.unresolvedMovementIds.length,
      transaction.id,
    );
    const quantity = quantityOf(id);
    active.set(id, { quantity, origins, restriction });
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
    const { origins } = source;
    const includesMultipleOrigins =
      origins.possibleSecurityIds.length > 1 ||
      (origins.possibleSecurityIds.length === 1 &&
        origins.mayIncludeUntrackedStock);
    // Stock replay validates that a movement without a balance consumes the
    // entire source, even when a conversion changes the share count.
    const wholeLot = balanceId === undefined && results.length === 1;
    const allocation =
      !wholeLot && includesMultipleOrigins
        ? {
            ...origins,
            unresolvedMovementIds: [
              ...origins.unresolvedMovementIds,
              transaction.id,
            ],
          }
        : origins;
    const receive = (id: string, converted: boolean) => {
      const quantity = quantityOf(id);
      incoming.set(id, {
        quantity,
        origins: allocation,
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
    const possibleSecurityIds = new Set<string>();
    const unresolvedMovementIds = new Set<string>();
    let mayIncludeUntrackedStock = false;
    let restriction: Restriction | undefined;
    for (const id of ids) {
      const lot = remove(id);
      if (!lot) {
        mayIncludeUntrackedStock = true;
        continue;
      }
      const { origins } = lot;
      charge(
        origins.possibleSecurityIds.length +
          origins.unresolvedMovementIds.length,
        transaction.id,
      );
      for (const origin of origins.possibleSecurityIds) {
        possibleSecurityIds.add(origin);
      }
      for (const movement of origins.unresolvedMovementIds) {
        unresolvedMovementIds.add(movement);
      }
      mayIncludeUntrackedStock ||= origins.mayIncludeUntrackedStock;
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
      origins: {
        possibleSecurityIds: [...possibleSecurityIds].sort(compareText),
        mayIncludeUntrackedStock,
        unresolvedMovementIds: [...unresolvedMovementIds].sort(compareText),
      },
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
    readonly originAllocation: StockOriginAllocation;
    readonly vesting: StockVestingAmounts;
  }[] = [];
  for (const position of stock.positions) {
    const lot = active.get(position.securityId);
    if (!lot) continue;
    const quantity = ExactValue.fromInteger(position.quantity);
    const { origins, restriction } = lot;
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
      originAllocation:
        origins.unresolvedMovementIds.length === 0
          ? {
              kind: "resolved",
              originSecurityIds: origins.possibleSecurityIds,
              includesUntrackedStock: origins.mayIncludeUntrackedStock,
            }
          : { kind: "unresolved", ...origins },
      vesting: vestingAmounts(quantity, restriction),
    });
  }
  if (current.length !== active.size || incoming.size !== 0) {
    throw new StockVestingLineageError("stock_vesting_quantity_mismatch");
  }
  return current;
}
