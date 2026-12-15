import { z } from "zod";

export const maxQuestionLength = 600;

const questionText = z.string().min(1).max(maxQuestionLength).trim().min(1);
const amount = z.string().regex(/^(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,12})?$/u);
const units = z.string().regex(/^(?:0|[1-9][0-9]{0,29})$/u);
const percent = z.string().regex(/^(?:0|[1-9][0-9]?)(?:\.[0-9]{1,12})?$/u);
const timing = z.enum(["pre-money", "post-money"]);
const poolKind = z.enum(["fixed", "minimum"]);
const proposalSchema = z
  .strictObject({
    cash: amount.nullable(),
    valuation: amount.nullable(),
    valuationBasis: timing.nullable(),
    poolKind: poolKind.nullable(),
    poolValue: amount.nullable(),
    poolTiming: timing.nullable(),
    leadCash: amount.nullable(),
  })
  .refine(
    ({ poolKind, poolValue }) =>
      poolKind === null ||
      poolValue === null ||
      (poolKind === "fixed" ? units : percent).safeParse(poolValue).success,
  );

export type QuestionProposal = z.infer<typeof proposalSchema>;

const confirmationSchema = z
  .strictObject({
    confirmed: z.literal("yes"),
    cash: amount.refine((value) => /[1-9]/u.test(value)),
    valuation: amount.refine((value) => /[1-9]/u.test(value)),
    valuationBasis: timing,
    poolKind,
    poolValue: amount,
    poolTiming: timing,
    leadCash: amount,
  })
  .refine(
    ({ poolKind, poolValue }) =>
      (poolKind === "fixed" ? units : percent).safeParse(poolValue).success,
  );

export function parseQuestionConfirmation(form: unknown) {
  if (!(form instanceof FormData)) return null;
  const parsed = confirmationSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success || [...form].length !== Object.keys(parsed.data).length)
    return null;
  return parsed.data;
}

type Interpretation =
  | { status: "unsupported" }
  | { status: "proposal"; proposal: QuestionProposal };

/**
 * M3 can supply a text-only adapter. Its return value remains untrusted.
 * Propose "minimum" for an increase-only closing percentage. Exact closing
 * percentages and reserve reductions are unsupported.
 */
export type QuestionInterpreter = (
  question: string,
) => unknown | Promise<unknown>;

const responseSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("unsupported") }),
  z.strictObject({ status: z.literal("proposal"), proposal: proposalSchema }),
]);

export async function interpretFinancingQuestion(
  input: unknown,
  interpreter: QuestionInterpreter = offlineInterpreter,
): Promise<Interpretation> {
  const question = questionText.safeParse(input);
  if (!question.success) return { status: "unsupported" };
  try {
    const response = responseSchema.safeParse(await interpreter(question.data));
    if (response.success) return response.data;
  } catch {
    // Adapter failures can contain question text or deployment details.
  }
  return { status: "unsupported" };
}

// Decimal point movement only. Equity arithmetic belongs to T40.
export function shiftQuestionDecimal(value: string, places: number) {
  const [whole, fraction = ""] = value.split(".");
  const digits = whole + fraction;
  const point = whole.length + places;
  const integer = digits.slice(0, Math.max(point, 0)).padEnd(point, "0");
  const decimal =
    "0".repeat(Math.max(-point, 0)) + digits.slice(Math.max(point, 0));
  const normalized = integer.replace(/^0+(?=\d)/u, "") || "0";
  const significant = decimal.replace(/0+$/u, "");
  return significant ? normalized + "." + significant : normalized;
}

const number = String.raw`(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]+)?`;
const money = "(?:usd\\s+|\\$\\s*)?(" + number + ")\\s*(million|thousand|m|k)?";
const basis = "(pre[ -]money|post[ -]money)";
const valuationTerms = money + "(?:\\s+" + basis + ")?(?:\\s+valuation)?";
const roundClause = new RegExp(
  "^raise\\s+" + money + "(?:\\s+(?:at|on)\\s+" + valuationTerms + ")?$",
  "u",
);
const valuationClause = new RegExp(
  "^(?:at|value the company at)\\s+" + valuationTerms + "$",
  "u",
);
const fixedPoolClause = new RegExp(
  "^add\\s+(" +
    number +
    ")\\s+(?:pool shares|shares to (?:the )?(?:option )?pool)(?:\\s+" +
    basis +
    ")?$",
  "u",
);
const minimumPoolClause = new RegExp(
  "^(?:set|top up) (?:the )?(?:option )?pool to\\s+(?:at least\\s+)?(" +
    number +
    ")\\s*%(?:\\s+" +
    basis +
    ")?$",
  "u",
);
const leadClause = new RegExp(
  "^allocate\\s+" + money + "\\s+to (?:the )?lead(?: investor)?$",
  "u",
);

function parseMoney(value: string, suffix: string | undefined) {
  const places = suffix === "m" || suffix === "million" ? 6 : suffix ? 3 : 0;
  return shiftQuestionDecimal(value.replaceAll(",", ""), places);
}

function parseTiming(value: string | undefined) {
  const parsed = timing.safeParse(value?.replace(" ", "-"));
  return parsed.success ? parsed.data : null;
}

function offlineInterpreter(question: string): Interpretation {
  const proposal: QuestionProposal = {
    cash: null,
    valuation: null,
    valuationBasis: null,
    poolKind: "fixed",
    poolValue: "0",
    poolTiming: "pre-money",
    leadCash: "0",
  };
  const seen = new Set<keyof QuestionProposal>();
  function propose<K extends keyof QuestionProposal>(
    field: K,
    value: QuestionProposal[K],
  ) {
    proposal[field] = seen.has(field) ? null : value;
    seen.add(field);
  }

  const clauses = question
    .toLowerCase()
    .replace(/^(?:what (?:happens|would happen) if we |if we |simulate )/u, "")
    .replace(/[?.]$/u, "")
    .split(/(?:[,;]\s*(?:and\s+)?|\s+and\s+)(?=[a-z])/u);
  for (const clause of clauses) {
    const term = clause.trim();
    const round = roundClause.exec(term);
    if (round) {
      propose("cash", parseMoney(round[1], round[2]));
      if (round[3]) {
        propose("valuation", parseMoney(round[3], round[4]));
        propose("valuationBasis", parseTiming(round[5]));
      }
      continue;
    }
    const valuation = valuationClause.exec(term);
    if (valuation) {
      propose("valuation", parseMoney(valuation[1], valuation[2]));
      propose("valuationBasis", parseTiming(valuation[3]));
      continue;
    }
    const fixed = fixedPoolClause.exec(term);
    const pool = fixed ?? minimumPoolClause.exec(term);
    if (pool) {
      const value = pool[1].replaceAll(",", "");
      if (!(fixed ? units : percent).safeParse(value).success)
        return { status: "unsupported" };
      propose("poolKind", fixed ? "fixed" : "minimum");
      propose("poolValue", value);
      propose("poolTiming", parseTiming(pool[2]));
      continue;
    }
    const lead = leadClause.exec(term);
    if (lead) {
      propose("leadCash", parseMoney(lead[1], lead[2]));
      continue;
    }
    return { status: "unsupported" };
  }
  return { status: "proposal", proposal };
}
