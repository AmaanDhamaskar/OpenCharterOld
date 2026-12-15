export type ConvertibleKind = "safe" | "note";

export type ConvertibleClassChoice = {
  id: string;
  label: string;
};

export const prefix = "convertible.";
export const classPrefix = "class:";
export const maxRights = 8;
export const maxPeriods = 12;
export const maxClauseLength = 4096;

// Printable ASCII keeps the same identity in option text and form values.
export function classIdentity(id: string) {
  return JSON.stringify(id).replace(/[^!-~]/gu, (character) =>
    character
      .split("")
      .map((unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"))
      .join(""),
  );
}

export const capitalizationRules = [
  ["include_outstanding_shares", "Outstanding shares"],
  ["include_outstanding_options", "Outstanding options"],
  ["include_outstanding_unissued_options", "Reserved, unissued options"],
  ["include_this_security", "Shares from converting this security"],
  [
    "include_other_converting_securities",
    "Shares from other converting securities",
  ],
  [
    "include_option_pool_topup_for_promised_options",
    "Pool top-up for promised options",
  ],
  ["include_additional_option_pool_topup", "Additional option pool top-up"],
  ["include_new_money", "Shares from new subscriptions"],
] as const;
