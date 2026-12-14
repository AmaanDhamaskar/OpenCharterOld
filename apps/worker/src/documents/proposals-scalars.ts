import { z } from "zod";

export type ScalarKind = "date" | "money";

type ScalarPage = { text: string; offsets: Uint32Array };

const months = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const dateSchema = z.iso.date();
const currencyCodes = "USD|EUR|GBP|CAD|AUD|JPY";
const moneyQuote = new RegExp(
  String.raw`^(${currencyCodes})[ \t]+(-?(?:0|[1-9]\d{0,23}|[1-9]\d{0,2}(?:,\d{3}){1,7})(?:\.\d{1,12})?)$`,
  "u",
);

export function normalizeScalar(
  kind: ScalarKind,
  quote: string,
): string | undefined {
  if (kind === "money") {
    const amount = moneyQuote.exec(quote);
    if (amount) return amount[1] + " " + amount[2].replaceAll(",", "");
    return;
  }

  const named = /^([a-z]{3,9})[ \t]+(\d{1,2}),[ \t]+(\d{4})$/iu.exec(quote);
  let isoDate = quote;
  if (named) {
    const month = months.indexOf(named[1].toLowerCase()) + 1;
    if (month === 0) return;
    isoDate = [
      named[3],
      String(month).padStart(2, "0"),
      named[2].padStart(2, "0"),
    ].join("-");
  }
  if (!isoDate.startsWith("0000") && dateSchema.safeParse(isoDate).success) {
    return isoDate;
  }
}

const invisible = /\p{Default_Ignorable_Code_Point}/u;
const whitespace = /[\s\u0085]/u;
const lineBreak = /[\r\n\v\f\u0085\u2028\u2029]/u;
const zeroWidthSpace = "\u200b";

// Fold separator runs to a line break, an ordinary space, or a zero-width space.
// Skip other invisible formatting. Citations retain original offsets.
export function scalarPage(source: string): ScalarPage {
  const offsets = new Uint32Array(source.length + 1);
  const points: string[] = [];
  let original = 0;
  let visible = 0;
  let separator: number | undefined;
  for (const point of source) {
    offsets[original] = visible;
    original += point.length;
    if (point !== zeroWidthSpace && invisible.test(point)) continue;
    if (point === zeroWidthSpace || whitespace.test(point)) {
      if (separator === undefined) {
        separator = points.length;
        points.push(point === zeroWidthSpace ? point : " ");
        visible++;
      }
      if (lineBreak.test(point)) {
        points[separator] = "\n";
      } else if (
        point !== zeroWidthSpace &&
        points[separator] === zeroWidthSpace
      ) {
        points[separator] = " ";
      }
    } else {
      separator = undefined;
      points.push(point);
      visible += point.length;
    }
  }
  offsets[original] = visible;
  return { text: points.join(""), offsets };
}

const neighborUnits = 256;
const inlineSpace = `[ ${zeroWidthSpace}]`;
const space = String.raw`[ \n${zeroWidthSpace}]`;
const gap = `${space}?`;
const compactGap = `${zeroWidthSpace}?`;
const commaGap = `${gap}(?:,${gap})?`;
const dash = String.raw`[\p{Pd}−]`;
const dashGap = `${gap}(?:${dash}${gap})?`;
const word = String.raw`[\p{L}\p{M}\p{N}_]`;

// Match a known spelling across invisible formatting. At token boundaries the
// same character can still serve as a separator in the surrounding grammar.
function formattedWords(spellings: string[]): string {
  const patterns = spellings.map((spelling) =>
    [...spelling.toLowerCase()]
      .map((letter) => {
        // Keep the non-ASCII simple folds of the ASCII letters k and s.
        if (letter === "k") return "[kKK]";
        if (letter === "s") return "[sSſ]";
        return `[${letter}${letter.toUpperCase()}]`;
      })
      .join(compactGap),
  );
  return `(?:${patterns.join("|")})`;
}

const to = formattedWords(["to"]);
const and = formattedWords(["and"]);
const including = formattedWords(["including"]);
const wordConnectorHead = `(?:${formattedWords(["through", "until"])}|${to}|${formattedWords(["up"])}${gap}${to})`;
const compactWordEnd = `(?!${compactGap}${word})`;
const scaleWords = [
  "hundred",
  "thousand",
  "million",
  "billion",
  "trillion",
  "quadrillion",
  "quintillion",
];
const scaleName = formattedWords([
  ...scaleWords.flatMap((scale) => [scale + "s", scale]),
  ..."k|m|mn|mm|mln|mil|b|bn|bln|bil|t|tn".split("|"),
]);
const monthName = formattedWords([
  ...months.flatMap((month) => [month, month.slice(0, 3)]),
  "sept",
]);
const foldedPeriod = String.raw`${gap}\.`;
const namedMonth = `${monthName}(?:${foldedPeriod})?`;

// Counterparts need only look like an endpoint. Their format may be unsupported
// for proposals, such as an amount written with a currency symbol or a bare day.
const symbolPrefix = `(?:[A-Za-z](?:${compactGap}[A-Za-z]){0,2})?`;
const currencySymbol = String.raw`${symbolPrefix}${gap}\p{Sc}`;
const compactCurrencySymbol = String.raw`${symbolPrefix}${compactGap}\p{Sc}`;
const knownCode = formattedWords([...currencyCodes.split("|"), "CHF"]);
const genericCode = `[A-Z](?:${compactGap}[A-Z]){2}`;
const currencyName = formattedWords([
  "dollars",
  "dollar",
  "euros",
  "euro",
  "pounds",
  "pound",
  "yen",
]);
const currency = `(?:${currencySymbol}|${knownCode}|${genericCode})`;
const nondashSign = "[+±∓⁺⁻₊₋﹢＋]";
const sign = `(?:${dash}|${nondashSign})`;
const wordSign = formattedWords(["plus", "minus", "positive", "negative"]);
const wordSignPrefix = `${wordSign}${space}`;
const initialSign = `(?:${sign}${gap}|${wordSignPrefix})?`;
const currencyPrefix = `(?:${currency}(?:${space}${wordSignPrefix}|${gap}))?`;
const moneyPrefix = String.raw`(?:\(${gap})?${initialSign}${currencyPrefix}(?:${sign}${gap})?(?:[.,]${gap})?`;
const inclusive = `(?:${and}${commaGap})?${including}`;
const wordConnector = `${wordConnectorHead}(?:${commaGap}${inclusive})?`;
const andConnector = `${and}(?:${commaGap}${including})?`;
// A connector can itself end at a zero-width separator when a numeric
// counterpart follows. Include the prefix forms needed to see that boundary.
const counterpartStart = String.raw`(?:${moneyPrefix}|['’‘]${gap}|${namedMonth}${dashGap}(?:['’‘]${gap})?)\p{Nd}`;
const beforeConnector = `(?=${zeroWidthSpace}(?:${wordConnector}|${andConnector})(?:${compactWordEnd}|${commaGap}${counterpartStart}))`;
const suffixEnd = `(?:${compactWordEnd}|${beforeConnector})`;
const currencySuffix = `(?:${currency}|${currencyName})${suffixEnd}`;
const monthToken = new RegExp(
  String.raw`^${monthName}(?:${suffixEnd}|(?=${zeroWidthSpace}\p{Nd}))`,
  "u",
);

// Keep a complete scale or a scale followed by currency. A zero-width space
// inside an unrelated word cannot turn its prefix into a scale.
const attachedCurrency = `(?:${compactCurrencySymbol}|${knownCode}${suffixEnd})`;
const scaleToken = `${scaleName}(?:${suffixEnd}|(?=${compactGap}${attachedCurrency})|(?=${zeroWidthSpace}${currencySuffix}))`;
const scaleSuffix = `${dashGap}${scaleToken}`;

// Adjacent letters after a compact joiner can make a scale prefix part of a
// prose bullet. Keep the scale interpretation when the joined token is currency.
const joinedCurrency = `(?:${attachedCurrency}|(?:${genericCode}|${currencyName})${suffixEnd})`;
const scaleCompound = String.raw`${scaleToken}${compactGap}(?:${dash}|&)${compactGap}(?!${joinedCurrency})\p{L}`;
const dashBullet = String.raw`\n${dash}`;
const scaledMoney = new RegExp(
  `^(?!${dashBullet}${gap}${scaleCompound})${scaleSuffix}`,
  "u",
);
const numericPart = String.raw`\p{Nd}+(?:${gap}[.,'’]${gap}\p{Nd}+|${space}\p{Nd}+)*`;
const accountingSign = `${gap}${sign}`;
const closeAccounting = String.raw`${gap}\)`;
const moneyEnding = `(?:${accountingSign}(?:${closeAccounting})?|${closeAccounting}(?:${accountingSign})?)?`;
const moneyEndpoint = `${moneyPrefix}${numericPart}(?:${scaleSuffix})?(?:${dashGap}${currencySuffix})?${moneyEnding}`;
const digitRun = String.raw`\p{Nd}+(?:${zeroWidthSpace}\p{Nd}+)*`;
const wrappedDigit = String.raw`${gap}\p{Nd}`;
// Each repetition consumes one digit with its optional separator and punctuation.
const dateNumber = String.raw`\p{Nd}(?:${gap}(?:(?:[./]|${dash})${gap})?\p{Nd})*`;
const dayOrdinal = formattedWords(["st", "nd", "rd", "th"]);
const dateDay = `${dateNumber}${dayOrdinal}?`;
const abbreviatedYear = String.raw`['’‘]${gap}\p{Nd}${wrappedDigit}`;
const dateYear = `(?:${abbreviatedYear}|${dateNumber})`;
const dayYearSeparator = String.raw`(?:${gap}(?:,|${dash})${gap}|${space})`;
const monthYearSeparator = `${gap}(?:(?:,|${dash})${gap})?`;
// Without an ordinal, dateNumber already covers a year joined by space or dash.
// The remaining year forms have an explicit comma, apostrophe or ordinal.
const monthFirstDay = `${dateNumber}(?:(?:${dayOrdinal}${dayYearSeparator}|${gap},${gap})${dateYear}|${dayYearSeparator}${abbreviatedYear}|${dayOrdinal})?`;
const dottedDayDate = String.raw`\p{Nd}(?:${wrappedDigit})?${foldedPeriod}${gap}${namedMonth}${dayYearSeparator}(?:${abbreviatedYear}|\p{Nd}(?:${wrappedDigit}){3})(?!${word}|${zeroWidthSpace}\p{Nd})`;
const dateEndpoint = `(?:${dottedDayDate}|${namedMonth}${dashGap}(?:${monthFirstDay}|${abbreviatedYear})|${dateDay}(?:${dashGap}${namedMonth}(?:${monthYearSeparator}${dateYear})?)?|${abbreviatedYear})`;
const symbolConnector = `${gap}(?:${dash}|~)${gap}`;
const connector = `(?:${symbolConnector}|${commaGap}${wordConnector}${commaGap})`;
const conjunction = `${commaGap}${andConnector}${commaGap}`;
const between = `(?<!${word})${formattedWords(["between"])}`;

function rangeGrammar(endpoint: string) {
  return {
    next: new RegExp(`^${connector}${endpoint}`, "u"),
    previous: new RegExp(`(?<!${word})${endpoint}${connector}$`, "u"),
    betweenNext: new RegExp(`^${conjunction}${endpoint}`, "u"),
    betweenPrevious: new RegExp(
      `${between}${gap}${endpoint}${conjunction}$`,
      "u",
    ),
    // The opening "between" may lie outside the window of a long numeric endpoint.
    clippedBetween: new RegExp(
      String.raw`^${gap}[\p{Pd}.,/'’]?${gap}${endpoint}${conjunction}$`,
      "u",
    ),
  };
}

const moneyRanges = rangeGrammar(moneyEndpoint);
const dateRanges = rangeGrammar(dateEndpoint);
const rangeConnectors = `(?:${connector}|${conjunction})`;
const rangeEnding = new RegExp(`${rangeConnectors}$`, "u");
const rangeStarting = new RegExp(`^${rangeConnectors}`, "u");
const betweenBefore = new RegExp(`${between}$`, "u");
const openingProsePunctuation = String.raw`[\p{Pi}\p{Ps}"']`;
const ordinalStart = String.raw`\n(?:${dash}${gap})?`;
const ordinalPrefix = `^(?:${foldedPeriod})?${ordinalStart}${digitRun}`;
const ordinalProse = String.raw`(?:${space}|${openingProsePunctuation}${gap})(?:${openingProsePunctuation}${gap})*\p{L}`;
const ordinalBullet = {
  date: new RegExp(
    String.raw`${ordinalPrefix}(?:${foldedPeriod}|\))${ordinalProse}`,
    "u",
  ),
  money: new RegExp(`${ordinalPrefix}[.)]${ordinalProse}`, "u"),
};
const adjacentDottedDay = new RegExp(`^${ordinalStart}${dottedDayDate}`, "u");
const dashProse = new RegExp(
  String.raw`^${dashBullet}${gap}${digitRun}(${inlineSpace}|${inlineSpace}?${dash}${inlineSpace}?)((?:${openingProsePunctuation}${inlineSpace}?)*)(?=\p{L})`,
  "u",
);
const bulletMoneyQualifier = new RegExp(
  `^(?!${scaleCompound})(?:(?:${currencySymbol}|${knownCode}|${currencyName})${suffixEnd}|${scaleToken})`,
  "u",
);
const sentencePunctuation = "[.,;:!?)]";
const standaloneBulletCode = new RegExp(
  String.raw`^${genericCode}(?:${inlineSpace}?${sign})?(?:${inlineSpace}?${sentencePunctuation})*${inlineSpace}?(?:\n|$)`,
  "u",
);

function startsNumberedBullet(after: string, kind: ScalarKind): boolean {
  if (ordinalBullet[kind].test(after)) {
    return kind !== "date" || !adjacentDottedDay.test(after);
  }
  const prose = dashProse.exec(after);
  if (!prose) return false;
  const [prosePrefix, join, opening] = prose;
  if (opening) return true;
  const nextWord = after.slice(prosePrefix.length);
  if (kind === "date") return !monthToken.test(nextWord);
  // A generic uppercase token needs a space and a currency-like line ending.
  // This keeps prose compounds such as 30-DAY and clauses such as 30 DAY NOTICE.
  return !(
    bulletMoneyQualifier.test(nextWord) ||
    ((join === " " || join === zeroWidthSpace) &&
      standaloneBulletCode.test(nextWord))
  );
}

const attachedBefore = /[\p{L}\p{N}\p{M}\p{Sc}+/−-]$|\p{Nd}[.,]$/u;
const attachedAfter = /^[\p{L}\p{N}\p{M}\p{Sc}+/−-]/u;
const nextNumber = new RegExp(
  String.raw`^${gap}(?:[.,/'’:]${gap})?\p{Nd}`,
  "u",
);
const previousDateNumber = new RegExp(String.raw`\p{Nd}(?:${gap}[.,/])?$`, "u");
const precedingListMarker = new RegExp(
  String.raw`(?:^|\n)(?:${dash}${inlineSpace})?${digitRun}[.)]${space}$`,
  "u",
);
const leadingSpace = new RegExp(`^${space}`, "u");
const trailingSpace = new RegExp(`${space}$`, "u");
const currencyOrSlash = String.raw`[\p{Sc}/]`;
const leadingMoneyOperator = new RegExp(
  String.raw`(?:${currencyOrSlash}|(?![—―])${sign}|\b${wordSign})$`,
  "iu",
);
// A dash before prose can introduce a bullet, even when the prose wraps.
const trailingDashSign = `${dash}${gap}(?:${sentencePunctuation}|$)`;
const trailingMoneyOperator = new RegExp(
  String.raw`^(?:${currencyOrSlash}|${nondashSign}|${trailingDashSign}|[%‰‱×÷*^]|[eE]${gap}(?:[+\-−]${gap})?\p{Nd})`,
  "u",
);

export function hasScalarBoundaries(
  { text, offsets }: ScalarPage,
  { start, end }: { start: number; end: number },
  kind: ScalarKind,
): boolean {
  const left = offsets[start];
  const right = offsets[end];
  const before = text.slice(Math.max(0, left - neighborUnits), left);
  const after = text.slice(right, right + neighborUnits);
  if (attachedBefore.test(before.slice(-3)) || attachedAfter.test(after)) {
    return false;
  }

  const prefix = before.replace(trailingSpace, "");
  const suffix = after.replace(leadingSpace, "");
  const ranges = kind === "money" ? moneyRanges : dateRanges;
  if (
    rangeEnding.test(before) &&
    (ranges.previous.test(before) ||
      ranges.betweenPrevious.test(before) ||
      (left > neighborUnits && ranges.clippedBetween.test(before)))
  ) {
    return false;
  }

  if (
    !startsNumberedBullet(after, kind) &&
    (nextNumber.test(after) ||
      (rangeStarting.test(after) &&
        (ranges.next.test(after) ||
          (betweenBefore.test(prefix) && ranges.betweenNext.test(after)))))
  ) {
    return false;
  }

  if (kind === "date") {
    return !previousDateNumber.test(prefix) || precedingListMarker.test(before);
  }
  return !(
    leadingMoneyOperator.test(prefix) ||
    (prefix.endsWith("(") && suffix.startsWith(")")) ||
    trailingMoneyOperator.test(suffix) ||
    scaledMoney.test(after)
  );
}
