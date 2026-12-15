import { percentageOfRatio } from "./diluted-positions.ts";
import { ExactValue } from "./exact-value.ts";
import { compareText } from "./ocf/replay-order.ts";
import { textField } from "./ocf/relationship-types.ts";
import type { OcfIssuance, OcfTransaction } from "./ocf/relationship-types.ts";
import type { replayStock } from "./stock-replay.ts";

type Stock = Extract<ReturnType<typeof replayStock>, { ok: true }>["value"];

function stockEntry(
  issuance: OcfIssuance,
  shares: bigint,
  parent?: OcfTransaction,
  split?: OcfTransaction,
) {
  return {
    securityId: issuance.security_id,
    holderId: issuance.stakeholder_id,
    stockClassId: textField(issuance, "stock_class_id")!,
    shares,
    issuance,
    sourceIds: [issuance.id, parent?.id, split?.id].filter(
      (id) => id !== undefined,
    ),
  };
}

function issuedStock(stock: Stock) {
  const { snapshot } = stock.history;
  return snapshot.transactions
    .flatMap((transaction) => {
      if (transaction.object_type !== "TX_STOCK_ISSUANCE") return [];
      const id = textField(transaction, "security_id")!;
      const parent = snapshot.resultParentBySecurityId(id);
      if (parent?.balance_security_id === id) return [];
      switch (parent?.object_type) {
        case "TX_STOCK_TRANSFER":
        case "TX_STOCK_REISSUANCE":
        case "TX_STOCK_CONSOLIDATION":
          return [];
      }
      const { issuance } = snapshot.securityById(id)!;
      const shares = ExactValue.fromDecimal(
        textField(issuance, "quantity")!,
      ).numerator;
      return [stockEntry(issuance, shares, parent)];
    })
    .sort((left, right) => compareText(left.securityId, right.securityId));
}

type ClassHolding = {
  holderId: string;
  stockClassId: string;
  shares: bigint;
  percentageOfClass: ExactValue | null;
};

function summarizeStock(
  entries: readonly ReturnType<typeof stockEntry>[],
  classIds: readonly string[],
) {
  const classes = new Map(
    classIds.map((id) => [id, new Map<string, bigint>()]),
  );
  for (const { holderId, stockClassId, shares } of entries) {
    const holders = classes.get(stockClassId)!;
    holders.set(holderId, (holders.get(holderId) ?? 0n) + shares);
  }

  const holdingsByHolder = new Map<string, ClassHolding[]>();
  let totalShares = 0n;
  const byClass = [...classes].map(([id, holders]) => {
    const shares = [...holders.values()].reduce(
      (sum, value) => sum + value,
      0n,
    );
    totalShares += shares;
    const holdings: ClassHolding[] = [...holders]
      .sort(([left], [right]) => compareText(left, right))
      .map(([holderId, quantity]) => ({
        holderId,
        stockClassId: id,
        shares: quantity,
        percentageOfClass: null,
      }));

    let percentageProblem: "numeric-limit" | null = null;
    try {
      for (const holding of holdings)
        holding.percentageOfClass = percentageOfRatio(holding.shares, shares);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      percentageProblem = "numeric-limit";
      for (const holding of holdings) holding.percentageOfClass = null;
    }
    for (const holding of holdings) {
      const group = holdingsByHolder.get(holding.holderId);
      if (group) group.push(holding);
      else holdingsByHolder.set(holding.holderId, [holding]);
    }
    return { id, shares, holdings, percentageProblem };
  });

  const byHolder = [...holdingsByHolder]
    .sort(([left], [right]) => compareText(left, right))
    .map(([id, holdings]) => ({
      id,
      shares: holdings.reduce((sum, holding) => sum + holding.shares, 0n),
      holdings,
    }));
  return { entries, totalShares, byClass, byHolder };
}

export function buildStockViews(stock: Stock, classIds: readonly string[]) {
  return {
    issued: summarizeStock(issuedStock(stock), classIds),
    outstanding: summarizeStock(
      stock.positions.map(({ issuance, quantity, parent, split }) =>
        stockEntry(issuance, quantity, parent, split),
      ),
      classIds,
    ),
  };
}
