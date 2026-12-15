import { isDeepStrictEqual } from "node:util";
import { ExactValue } from "./exact-value.ts";
import type { buildOcfIndex } from "./ocf/reference-index.ts";
import { compareText } from "./ocf/replay-order.ts";
import {
  recordField,
  recordList,
  textField,
  textList,
} from "./ocf/relationship-types.ts";
import type {
  OcfIssuance,
  OcfObjectId,
  OcfSecurityId,
  OcfTransaction,
} from "./ocf/relationship-types.ts";

type OcfSnapshot = Extract<
  ReturnType<typeof buildOcfIndex>,
  { ok: true }
>["value"];

interface Principal {
  readonly amount: ExactValue;
  readonly currency: string;
}

interface ConvertiblePosition {
  readonly issuance: OcfIssuance;
  readonly originalIssuance: OcfIssuance;
  readonly principal: Principal;
}

interface StockResult {
  readonly securityId: OcfSecurityId;
  readonly issuanceId: OcfObjectId;
}

type Movement = Readonly<{
  transaction: OcfTransaction;
  source: ConvertiblePosition;
  principal: Principal;
  balance: ConvertiblePosition | undefined;
}> &
  (
    | {
        readonly kind: "transfer";
        readonly recipients: readonly ConvertiblePosition[];
      }
    | { readonly kind: "cancellation" }
    | {
        readonly kind: "conversion";
        readonly stockResults: readonly StockResult[];
      }
  );

const messages = {
  numeric_limit: "A convertible amount exceeds the exact numeric limit.",
  invalid_principal: "Convertible principal must be positive.",
  inactive_convertible: "The source convertible is no longer outstanding.",
  currency_mismatch: "A convertible operation changes the principal currency.",
  principal_mismatch: "A convertible operation does not reconcile principal.",
  terms_mismatch: "A convertible successor changes recorded terms.",
  ambiguous_conversion:
    "A quantity alone cannot determine converted principal.",
  ambiguous_fixed_lineage:
    "A fixed convertible amount cannot be allocated after a split transfer.",
  invalid_conversion_quantity:
    "A recorded convertible conversion quantity must be positive.",
} as const;

class ReplayError extends Error {
  readonly code: keyof typeof messages;
  readonly sourceId: OcfObjectId;

  constructor(
    code: keyof typeof messages,
    sourceId: OcfObjectId,
    message: string = messages[code],
  ) {
    super(message);
    this.code = code;
    this.sourceId = sourceId;
  }
}

const zero = ExactValue.fromInteger(0n);
const termFields = [
  "convertible_type",
  "conversion_triggers",
  "pro_rata",
  "seniority",
] as const;

function positiveAmount(
  text: string,
  sourceId: OcfObjectId,
  code: "invalid_principal" | "invalid_conversion_quantity",
): ExactValue {
  let amount: ExactValue;
  try {
    amount = ExactValue.fromDecimal(text);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new ReplayError("numeric_limit", sourceId);
  }
  if (amount.compare(zero) <= 0) throw new ReplayError(code, sourceId);
  return amount;
}

function readPrincipal(
  record: OcfTransaction,
  field: "investment_amount" | "amount",
): Principal {
  const money = recordField(record, field)!;
  return Object.freeze({
    amount: positiveAmount(
      textField(money, "amount")!,
      record.id,
      "invalid_principal",
    ),
    currency: textField(money, "currency")!,
  });
}

function requireCurrency(
  principal: Principal,
  source: ConvertiblePosition,
  transaction: OcfTransaction,
) {
  if (principal.currency !== source.principal.currency)
    throw new ReplayError("currency_mismatch", transaction.id);
}

function successor(
  issuance: OcfIssuance,
  source: ConvertiblePosition,
  transaction: OcfTransaction,
): ConvertiblePosition {
  const principal = readPrincipal(issuance, "investment_amount");
  requireCurrency(principal, source, transaction);
  for (const field of termFields) {
    if (!isDeepStrictEqual(issuance[field], source.issuance[field]))
      throw new ReplayError("terms_mismatch", transaction.id);
  }
  return Object.freeze({
    issuance,
    originalIssuance: source.originalIssuance,
    principal,
  });
}

function reconcileFixedConversion(
  transaction: OcfTransaction,
  source: OcfIssuance,
  stockIssuances: readonly OcfIssuance[],
  hasSplitLineage: boolean,
) {
  const triggerId = textField(transaction, "trigger_id");
  const trigger = recordList(source, "conversion_triggers").find(
    (candidate) => candidate.trigger_id === triggerId,
  )!;
  const right = recordField(trigger, "conversion_right")!;
  const mechanism = recordField(right, "conversion_mechanism")!;
  if (mechanism.type !== "FIXED_AMOUNT_CONVERSION") return;

  if (hasSplitLineage)
    throw new ReplayError("ambiguous_fixed_lineage", transaction.id);
  if (textField(transaction, "balance_security_id") !== undefined)
    throw new ReplayError(
      "ambiguous_conversion",
      transaction.id,
      "A fixed convertible amount cannot be allocated to a partial conversion.",
    );
  const stockClass = stockIssuances[0]!.stock_class_id;
  if (stockIssuances.some((issuance) => issuance.stock_class_id !== stockClass))
    throw new ReplayError(
      "ambiguous_conversion",
      transaction.id,
      "A fixed convertible amount must settle into one stock class.",
    );

  const expected = positiveAmount(
    textField(mechanism, "converts_to_quantity")!,
    transaction.id,
    "invalid_conversion_quantity",
  );
  const actual = stockIssuances.reduce(
    (sum, issuance) =>
      sum.add(
        positiveAmount(
          textField(issuance, "quantity")!,
          transaction.id,
          "invalid_conversion_quantity",
        ),
      ),
    zero,
  );
  if (actual.compare(expected) !== 0)
    throw new ReplayError(
      "invalid_conversion_quantity",
      transaction.id,
      "The resulting stock issuances do not match the fixed convertible amount.",
    );
}

function replayMovement(
  snapshot: OcfSnapshot,
  transaction: OcfTransaction,
  source: ConvertiblePosition,
  hasSplitLineage: boolean,
): Movement {
  // T15 has checked relation kinds, holders, dates, and unique parentage.
  const issue = (id: string) => snapshot.securityById(id)!.issuance;
  const balanceId = textField(transaction, "balance_security_id");
  const balance =
    balanceId === undefined
      ? undefined
      : successor(issue(balanceId), source, transaction);
  const remaining = balance?.principal.amount ?? zero;
  const resultIds = textList(transaction, "resulting_security_ids");

  if (transaction.object_type === "TX_CONVERTIBLE_CONVERSION") {
    const quantity = textField(transaction, "quantity_converted");
    if (quantity !== undefined) {
      positiveAmount(quantity, transaction.id, "invalid_conversion_quantity");
      if (!balance)
        throw new ReplayError("ambiguous_conversion", transaction.id);
    }
    const converted = source.principal.amount.subtract(remaining);
    if (converted.compare(zero) <= 0)
      throw new ReplayError("principal_mismatch", transaction.id);
    const stockIssuances = resultIds.map(issue);
    reconcileFixedConversion(
      transaction,
      source.issuance,
      stockIssuances,
      hasSplitLineage,
    );
    const stockResults = stockIssuances.map((issuance) => {
      const { security_id, id: issuanceId } = issuance;
      return Object.freeze({ securityId: security_id, issuanceId });
    });
    return Object.freeze({
      kind: "conversion",
      transaction,
      source,
      balance,
      principal: Object.freeze({
        amount: converted,
        currency: source.principal.currency,
      }),
      stockResults: Object.freeze(stockResults),
    });
  }

  const principal = readPrincipal(transaction, "amount");
  requireCurrency(principal, source, transaction);
  if (principal.amount.add(remaining).compare(source.principal.amount) !== 0)
    throw new ReplayError("principal_mismatch", transaction.id);

  if (transaction.object_type === "TX_CONVERTIBLE_CANCELLATION") {
    return Object.freeze({
      kind: "cancellation",
      transaction,
      source,
      balance,
      principal,
    });
  }

  const recipients = resultIds.map((id) =>
    successor(issue(id), source, transaction),
  );
  const transferred = recipients.reduce(
    (sum, position) => sum.add(position.principal.amount),
    zero,
  );
  if (transferred.compare(principal.amount) !== 0)
    throw new ReplayError("principal_mismatch", transaction.id);
  return Object.freeze({
    kind: "transfer",
    transaction,
    source,
    balance,
    principal,
    recipients: Object.freeze(recipients),
  });
}

/** Replay only the effective transactions in one authorized, checked T15 snapshot. */
export function replayConvertibles(snapshot: OcfSnapshot) {
  const outstanding = new Map<string, ConvertiblePosition>();
  // A split copies the same terms to each successor. Later retirements or
  // transfers supply no evidence allocating the original fixed amount.
  const splitLineages = new Set<OcfObjectId>();
  const movements: Movement[] = [];

  try {
    for (const transaction of snapshot.transactions) {
      switch (transaction.object_type) {
        case "TX_CONVERTIBLE_ISSUANCE": {
          const issuance = transaction as OcfIssuance;
          if (snapshot.resultParentBySecurityId(issuance.security_id)) break;
          outstanding.set(
            issuance.security_id,
            Object.freeze({
              issuance,
              originalIssuance: issuance,
              principal: readPrincipal(issuance, "investment_amount"),
            }),
          );
          break;
        }
        case "TX_CONVERTIBLE_CANCELLATION":
        case "TX_CONVERTIBLE_CONVERSION":
        case "TX_CONVERTIBLE_TRANSFER": {
          const id = textField(transaction, "security_id")!;
          const source = outstanding.get(id);
          if (!source)
            throw new ReplayError("inactive_convertible", transaction.id);
          const lineageId = source.originalIssuance.id;
          const movement = replayMovement(
            snapshot,
            transaction,
            source,
            splitLineages.has(lineageId),
          );
          movements.push(movement);
          outstanding.delete(id);
          if (movement.balance)
            outstanding.set(
              movement.balance.issuance.security_id,
              movement.balance,
            );
          if (movement.kind === "transfer") {
            if (movement.balance || movement.recipients.length > 1)
              splitLineages.add(lineageId);
            for (const recipient of movement.recipients)
              outstanding.set(recipient.issuance.security_id, recipient);
          }
          break;
        }
      }
    }
  } catch (error) {
    if (!(error instanceof ReplayError)) throw error;
    return {
      ok: false,
      code: error.code,
      message: error.message,
      sourceId: error.sourceId,
    } as const;
  }

  return {
    ok: true,
    value: Object.freeze({
      outstanding: Object.freeze(
        [...outstanding.values()].sort((left, right) =>
          compareText(left.issuance.security_id, right.issuance.security_id),
        ),
      ),
      movements: Object.freeze(movements),
    }),
  } as const;
}
