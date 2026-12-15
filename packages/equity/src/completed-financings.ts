import { ExactValue } from "./exact-value.ts";
import type { replayInstruments } from "./instrument-replay.ts";
import { compareText } from "./ocf/replay-order.ts";
import { recordField, textField, textList } from "./ocf/relationship-types.ts";
import type { OcfIssuance, OcfTransaction } from "./ocf/relationship-types.ts";
import { transactionPolicies } from "./ocf/security-relationships.ts";

type Snapshot = Extract<
  ReturnType<typeof replayInstruments>,
  { ok: true }
>["value"]["stock"]["history"]["snapshot"];

const moneyFields = [
  "investment_amount",
  "share_price",
  "cost_basis",
  "purchase_price",
  "exercise_price",
  "base_price",
] as const;

function issuedIdentity(issuance: OcfIssuance) {
  return {
    issuanceId: issuance.id,
    securityId: issuance.security_id,
    date: issuance.date,
  } as const;
}

function stockValue(
  quantity: string | undefined,
  price: ReturnType<typeof money>,
) {
  if (quantity === undefined || price === undefined) return;
  const scale = price.amount.split(".")[1]?.length ?? 0;
  return {
    amount: ExactValue.fromDecimal(quantity)
      .multiply(ExactValue.fromDecimal(price.amount))
      .format(scale, "exact"),
    currency: price.currency,
  } as const;
}

function money(issuance: OcfIssuance, field: (typeof moneyFields)[number]) {
  const value = recordField(issuance, field);
  if (value === undefined) return;
  return {
    amount: textField(value, "amount")!,
    currency: textField(value, "currency")!,
  } as const;
}

function describeIssuance(snapshot: Snapshot, issuance: OcfIssuance) {
  const investor = snapshot.objectById(issuance.stakeholder_id)!;
  const stockClassId = textField(issuance, "stock_class_id");
  const stockClass = stockClassId
    ? snapshot.objectById(stockClassId)
    : undefined;
  const parent = snapshot.resultParentBySecurityId(issuance.security_id);
  const quantity = textField(issuance, "quantity");

  return {
    ...issuedIdentity(issuance),
    objectType: issuance.object_type,
    investor: {
      id: investor.id,
      legalName: textField(recordField(investor, "name")!, "legal_name")!,
    },
    instrument: {
      convertibleType: textField(issuance, "convertible_type"),
      issuanceType: textField(issuance, "issuance_type"),
      compensationType: textField(issuance, "compensation_type"),
      optionGrantType: textField(issuance, "option_grant_type"),
      stockPlanId: textField(issuance, "stock_plan_id"),
      stockClass: stockClass && {
        id: stockClass.id,
        name: textField(stockClass, "name")!,
        type: textField(stockClass, "class_type")!,
      },
    },
    quantity,
    quantitySource: textField(issuance, "quantity_source"),
    considerationText: textField(issuance, "consideration_text"),
    recordedAmounts: moneyFields.flatMap((field) => {
      const value = money(issuance, field);
      return value ? [{ field, ...value }] : [];
    }),
    sharePriceTimesQuantity: stockValue(
      quantity,
      money(issuance, "share_price"),
    ),
    parent: parent && {
      transactionId: parent.id,
      objectType: parent.object_type,
      role:
        parent.balance_security_id === issuance.security_id
          ? "balance"
          : "result",
    },
  } as const;
}

function securityIds(transaction: OcfTransaction, one: string, many: string) {
  const id = textField(transaction, one);
  return id === undefined ? textList(transaction, many) : [id];
}

function describeLinks(snapshot: Snapshot, roots: Iterable<OcfIssuance>) {
  const reachable = new Set<string>();
  const parents = new Set<OcfTransaction>();
  for (const issuance of roots) {
    reachable.add(issuance.security_id);
    const parent = snapshot.resultParentBySecurityId(issuance.security_id);
    if (parent) parents.add(parent);
  }

  function identities(ids: readonly string[]) {
    return ids
      .flatMap((id) => {
        const issued = snapshot.securityById(id);
        return issued ? [issuedIdentity(issued.issuance)] : [];
      })
      .sort((left, right) => compareText(left.issuanceId, right.issuanceId));
  }

  // T15 puts sources before the operation and results after it, even on the same day.
  return snapshot.transactions.flatMap((transaction) => {
    const type = transaction.object_type;
    if (
      !transactionPolicies[type]?.result &&
      !type.endsWith("_CANCELLATION") &&
      type !== "TX_STOCK_REPURCHASE"
    )
      return [];

    const sourceIds = securityIds(transaction, "security_id", "security_ids");
    const fromFinancing = sourceIds.some((id) => reachable.has(id));
    if (!fromFinancing && !parents.has(transaction)) return [];

    const resultIds = securityIds(
      transaction,
      "resulting_security_id",
      "resulting_security_ids",
    );
    const balanceId = textField(transaction, "balance_security_id");
    if (fromFinancing) {
      for (const id of resultIds) reachable.add(id);
      if (balanceId !== undefined) reachable.add(balanceId);
    }
    return [
      {
        transactionId: transaction.id,
        objectType: type,
        date: transaction.date,
        settlementDate: textField(transaction, "settlement_date"),
        sources: identities(sourceIds),
        results: identities(resultIds),
        balance:
          balanceId === undefined ? undefined : identities([balanceId])[0],
      } as const,
    ];
  });
}

/** Describe recorded evidence from the checked T15 snapshot carried by T17. */
export function describeCompletedFinancings(snapshot: Snapshot) {
  const roots = new Map<string, OcfIssuance>();
  const financings = snapshot.records
    .flatMap((record) => {
      if (record.object_type !== "FINANCING") return [];
      const issuanceIds = [...textList(record, "issuance_ids")].sort(
        compareText,
      );
      for (const id of issuanceIds) {
        if (roots.has(id)) continue;
        const issuance = snapshot.objectById(id) as OcfIssuance;
        roots.set(id, issuance);
      }
      return [
        {
          financingId: record.id,
          name: textField(record, "name")!,
          date: textField(record, "date")!,
          issuanceIds,
        } as const,
      ];
    })
    .sort(
      (left, right) =>
        compareText(left.date, right.date) ||
        compareText(left.financingId, right.financingId),
    );

  const issuances = [];
  for (const root of [...roots.values()].sort((left, right) =>
    compareText(left.id, right.id),
  )) {
    try {
      issuances.push(describeIssuance(snapshot, root));
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return {
        ok: false,
        code: "financing_value_limit",
        message:
          "The stock price and quantity exceed the exact financing value limits.",
        sourceId: root.id,
      } as const;
    }
  }

  return {
    ok: true,
    value: {
      financings,
      issuances,
      linkedTransactions: describeLinks(snapshot, roots.values()),
    },
  } as const;
}
