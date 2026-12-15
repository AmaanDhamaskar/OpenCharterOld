import { ExactValue } from "./exact-value.ts";
import { textField, textList } from "./ocf/relationship-types.ts";
import type { OcfTransaction } from "./ocf/relationship-types.ts";
import type { replayStock } from "./stock-replay.ts";

type Stock = Extract<ReturnType<typeof replayStock>, { ok: true }>["value"];

const one = ExactValue.fromInteger(1n);
// T18 schedule precision is at most ten decimal places.
const scheduleScale = 10;
const scheduleDenominator = 10n ** BigInt(scheduleScale);

type Basis = {
  readonly classId: string;
  ratio: ExactValue;
};

/** Express accelerations in the units of their original schedules. */
export function normalizeStockAccelerations(
  stock: Stock,
  securityIds: ReadonlySet<string>,
) {
  const { history } = stock;
  const { snapshot } = history;
  const adjustments = new Map<string, OcfTransaction>();
  const unresolved = new Map<string, OcfTransaction>();
  if (securityIds.size === 0) return { adjustments, unresolved };

  const active = new Map<string, Basis>();
  const byClass = new Map<string, Set<Basis>>();

  function retire(id: string) {
    const basis = active.get(id);
    if (!basis) return;
    active.delete(id);
    byClass.get(basis.classId)!.delete(basis);
  }

  // These lots are a subset of those in the checked T16 replay, so split
  // updates are bounded by its position update limit.
  for (const transaction of snapshot.transactions) {
    const id = textField(transaction, "security_id")!;
    switch (transaction.object_type) {
      case "TX_STOCK_ISSUANCE": {
        if (!securityIds.has(id)) break;
        const classId = textField(transaction, "stock_class_id")!;
        const basis = { classId, ratio: one };
        active.set(id, basis);
        const positions = byClass.get(classId);
        if (positions) positions.add(basis);
        else byClass.set(classId, new Set([basis]));
        break;
      }
      case "TX_STOCK_CLASS_SPLIT": {
        const { stockClassId, ratio } = history.splitById(transaction.id)!;
        for (const basis of byClass.get(stockClassId) ?? []) {
          basis.ratio = basis.ratio.multiply(ratio);
        }
        break;
      }
      case "TX_STOCK_CONSOLIDATION":
        for (const source of textList(transaction, "security_ids"))
          retire(source);
        break;
      case "TX_STOCK_CANCELLATION":
      case "TX_STOCK_CONVERSION":
      case "TX_STOCK_REISSUANCE":
      case "TX_STOCK_REPURCHASE":
      case "TX_STOCK_TRANSFER":
        retire(id);
        break;
      case "TX_VESTING_ACCELERATION": {
        if (!securityIds.has(id) || unresolved.has(id)) break;
        const basis = active.get(id);
        if (!basis) {
          unresolved.set(id, transaction);
          break;
        }
        if (basis.ratio.compare(one) === 0) break;
        const quantity = ExactValue.fromDecimal(
          textField(transaction, "quantity")!,
        ).divide(basis.ratio);
        if (scheduleDenominator % quantity.denominator !== 0n) {
          unresolved.set(id, transaction);
          break;
        }
        // Supply the exact amount only to schedule replay. The checked stock
        // snapshot retains the original transaction and recorded quantity.
        adjustments.set(transaction.id, {
          ...transaction,
          quantity: quantity
            .format(scheduleScale, "exact")
            .replace(/\.?0+$/, ""),
        });
        break;
      }
    }
  }
  return { adjustments, unresolved };
}
