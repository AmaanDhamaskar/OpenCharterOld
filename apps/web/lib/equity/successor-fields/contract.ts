export type StockChoice = { id: string; label: string };

export type StockChoices = {
  holders: readonly StockChoice[];
  classes: readonly StockChoice[];
  legends: readonly StockChoice[];
  plans: readonly StockChoice[];
  vestingTerms: readonly StockChoice[];
};

export type SuccessorFieldsContext = {
  eventDate: string;
  includeResult: boolean;
  allowBalance: boolean;
  choices: StockChoices;
};

export type StockSlot = "result" | "balance";

export const includeBalanceField = "stock.includeBalance";
export const maxExemptions = 32;
export const maxLegends = 128;

export function stockField(slot: StockSlot, field: string) {
  return "stock." + slot + "." + field;
}

function escapeCharacter(character: string) {
  return "\\u{" + character.codePointAt(0)!.toString(16) + "}";
}

// Use an ASCII representation for identifiers so form transport preserves even
// unusual IDs and native option labels cannot collapse whitespace in IDs.
export function stockChoiceKey(id: string) {
  return JSON.stringify(id).replace(/[^\x21-\x7e]/gu, escapeCharacter);
}

// Use ASCII letters, digits and punctuation that multipart leaves intact.
export function stockLegendField(slot: StockSlot, id: string) {
  const key = stockChoiceKey(id).replace(
    /[^A-Za-z0-9.-]/g,
    (character) => "_" + character.charCodeAt(0).toString(16),
  );
  return stockField(slot, "legend." + key);
}

export function stockChoiceLabel(choice: StockChoice) {
  const label = choice.label.replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    escapeCharacter,
  );
  return stockChoiceKey(choice.id) + " · " + label;
}
