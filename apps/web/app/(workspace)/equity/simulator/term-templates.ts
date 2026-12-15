import { ExactValue, MAX_SCALE } from "@opencharter/equity";
import type { OpeningChoices } from "./opening-fields";

type Instruments = OpeningChoices["instruments"];

function principalDecimal(amount: string) {
  const [numerator, denominator] = amount.split("/");
  if (denominator === undefined) return amount;

  // The ledger principal started as a bounded decimal.
  return ExactValue.fromRatio(BigInt(numerator), BigInt(denominator))
    .format(MAX_SCALE, "exact")
    .replace(/\.?0+$/u, "");
}

export function safeTerms(instruments: Instruments, currency: string) {
  const safes = instruments.filter(
    ({ instrumentType }) => instrumentType === "SAFE",
  );
  return (safes.length > 0 ? safes : [null]).map((safe) => ({
    holderId: safe?.holderId ?? "",
    currency: safe?.principal.currency ?? currency,
    capClassId: "",
    safe: {
      id: safe?.securityId ?? "",
      purchaseAmount: safe ? principalDecimal(safe.principal.amount) : "",
      terms: {
        cap: {
          valuation: "",
          basis: "post-money",
          poolIncreaseIncludedShares: "0",
        },
        discountRate: null,
      },
      mfn: null,
    },
  }));
}

export function noteTerms(instruments: Instruments, currency: string) {
  const notes = instruments.filter(
    ({ instrumentType }) => instrumentType === "NOTE",
  );
  return (notes.length > 0 ? notes : [null]).map((note) => ({
    noteId: note?.securityId ?? "",
    holderId: note?.holderId ?? "",
    classId: "",
    terms: {
      principal: {
        currency: note?.principal.currency ?? currency,
        amount: note ? principalDecimal(note.principal.amount) : "",
      },
      annualRate: "",
      accrualStart: "",
      dayCount: { convention: "ACTUAL_365" },
      accrual: { method: "SIMPLE" },
      interestTreatment: "convert",
      cap: null,
      discountRate: null,
      priceChoice: "round",
      shareRounding: "floor",
    },
  }));
}
