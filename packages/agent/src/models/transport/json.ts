const maxDepth = 64;

type ScanContext = "usage" | "candidates" | "candidate";

function invalidJson(): never {
  throw new SyntaxError("invalid_json");
}

export function decodeProviderJson(
  text: string,
  googleResponse = false,
): unknown {
  let offset = 0;
  const whitespace = /[\t\n\r ]*/y;
  const primitive =
    /(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)|true|false|null/y;

  function peek(): string | undefined {
    whitespace.lastIndex = offset;
    whitespace.exec(text);
    offset = whitespace.lastIndex;
    return text[offset];
  }

  function consume(character: string): boolean {
    if (peek() !== character) return false;
    offset++;
    return true;
  }

  function expect(character: string): void {
    if (!consume(character)) invalidJson();
  }

  function scanString(): number {
    expect('"');
    const start = offset - 1;
    while (offset < text.length) {
      const character = text[offset++];
      if (character === '"') return start;
      if (character === "\\") offset++;
    }
    invalidJson();
  }

  function scanObject(depth: number, context?: ScanContext): void {
    const keys = new Set<string>();
    if (consume("}")) return;

    do {
      const start = scanString();
      // Compare decoded names so escape sequences cannot hide a duplicate or usage field.
      const key: string = JSON.parse(text.slice(start, offset));
      if (keys.has(key)) invalidJson();
      keys.add(key);
      expect(":");
      const isTopLevelUsage =
        depth === 1 && (key === "usage" || key === "usageMetadata");
      const isCandidateCount = context === "candidate" && key === "tokenCount";
      if (context === "usage" || isTopLevelUsage || isCandidateCount) {
        scanValue(depth, "usage");
      } else {
        scanValue(
          depth,
          googleResponse && depth === 1 && key === "candidates"
            ? "candidates"
            : undefined,
        );
      }
    } while (consume(","));
    expect("}");
  }

  function scanArray(depth: number, context?: ScanContext): void {
    if (consume("]")) return;

    const itemContext =
      context === "candidates"
        ? "candidate"
        : context === "usage"
          ? "usage"
          : undefined;
    do {
      scanValue(depth, itemContext);
    } while (consume(","));
    expect("]");
  }

  function scanValue(depth: number, context?: ScanContext): void {
    switch (peek()) {
      case "{":
        if (depth >= maxDepth) invalidJson();
        offset++;
        scanObject(depth + 1, context);
        return;
      case "[":
        if (depth >= maxDepth) invalidJson();
        offset++;
        scanArray(depth + 1, context);
        return;
      case '"':
        scanString();
        return;
    }

    primitive.lastIndex = offset;
    const match = primitive.exec(text);
    if (!match) invalidJson();

    const numberToken = match[1];
    if (
      context === "usage" &&
      numberToken !== undefined &&
      (!/^\d{1,16}$/.test(numberToken) ||
        !Number.isSafeInteger(Number(numberToken)))
    ) {
      invalidJson();
    }
    offset = primitive.lastIndex;
  }

  // The scan bounds nesting and checks keys and usage tokens before conversion.
  // Native JSON parsing remains responsible for syntax and building the result.
  scanValue(0);
  if (peek() !== undefined) invalidJson();
  return JSON.parse(text);
}
