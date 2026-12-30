const maxJsonDepth = 32;
const numericDates = new Set(["exp", "nbf", "iat"]);
const integerSeconds = /^[ \t\r\n]*(?:0|[1-9][0-9]{0,9})[ \t\r\n]*(?=[,}])/u;

export function unavailable(): Error {
  return new Error("Signing member session unavailable");
}

// JSON.parse validates the grammar first. The token scan retains key spelling
// and NumericDate source text that would otherwise be lost during parsing.
export function parseUniqueJson(
  text: string,
  exactRootKeys: ReadonlySet<string>,
  checkNumericDates = false,
): unknown {
  const parsed: unknown = JSON.parse(text);
  const containers: (Set<string> | null)[] = [];
  const tokens = /"(?:[^"\\]|\\.)*"|[[\]{}:]/gu;
  let previous = "";

  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    if (
      token.startsWith('"') &&
      token.includes("\\u") &&
      /[\uD800-\uDFFF]/u.test(JSON.parse(token) as string)
    )
      throw unavailable();

    if (token === "{" || token === "[") {
      if (containers.length === maxJsonDepth) throw unavailable();
      containers.push(token === "{" ? new Set() : null);
    } else if (token === "}" || token === "]") {
      containers.pop();
    } else if (token === ":") {
      const key = JSON.parse(previous) as string;
      const keys = containers.at(-1);
      if (!keys || keys.has(key)) throw unavailable();
      keys.add(key);
      if (containers.length === 1) {
        // Go's JSON field matching also folds the long s and Kelvin sign.
        const folded = key.toLowerCase().replaceAll("ſ", "s");
        if (key !== folded && exactRootKeys.has(folded)) throw unavailable();
        if (
          checkNumericDates &&
          numericDates.has(key) &&
          !integerSeconds.test(text.slice(match.index + 1))
        )
          throw unavailable();
      }
    }
    previous = token;
  }
  return parsed;
}
