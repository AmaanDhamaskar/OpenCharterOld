import type { OpeningChoices } from "./opening-fields";

type Instruments = OpeningChoices["instruments"];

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
      purchaseAmount: safe?.principal.amount ?? "",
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
      principal: note?.principal ?? { currency, amount: "" },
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
