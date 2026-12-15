import { ExactValue } from "./exact-value.ts";
import { textField, textList } from "./ocf/relationship-types.ts";
import type { OcfTransaction } from "./ocf/relationship-types.ts";
import type { replayStock } from "./stock-replay.ts";
import { legacyVestingTerms } from "./vesting-replay.ts";

type Stock = Extract<ReturnType<typeof replayStock>, { ok: true }>["value"];

const one = ExactValue.fromInteger(1n);
// Schedules with bounded precision retain the ten-place reporting limit.
const decimalDenominator = 10n ** 10n;

type Basis = {
  readonly classId: string;
  readonly fractionalTerms: boolean;
  ratio: ExactValue;
};

/** Express accelerations in the units of their original schedules. */
export function normalizeStockAccelerations(
  stock: Stock,
  securityIds: ReadonlySet<string>,
) {
  const { history } = stock;
  const { snapshot } = history;
  const adjustments = new Map<string, ExactValue | null>();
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
        const { issuance } = snapshot.securityById(id)!;
        const terms = legacyVestingTerms(snapshot, issuance);
        const basis = {
          classId,
          fractionalTerms: terms?.allocation_type === "FRACTIONAL",
          ratio: one,
        };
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
        if (!securityIds.has(id)) break;
        const basis = active.get(id);
        if (!basis) {
          if (!unresolved.has(id)) unresolved.set(id, transaction);
          adjustments.set(transaction.id, null);
          break;
        }
        if (basis.ratio.compare(one) === 0) break;
        const quantity = ExactValue.fromDecimal(
          textField(transaction, "quantity")!,
        ).divide(basis.ratio);
        if (
          !basis.fractionalTerms &&
          decimalDenominator % quantity.denominator !== 0n &&
          !unresolved.has(id)
        )
          unresolved.set(id, transaction);
        // Use exact donor math even for a basis the stock report cannot expose.
        adjustments.set(transaction.id, quantity);
        break;
      }
    }
  }
  return { adjustments, unresolved };
}
