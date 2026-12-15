const maxDepth = 64;

function invalidJson(): never {
  throw new SyntaxError("invalid_json");
}

export function decodeProviderJson(text: string): unknown {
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

  function scanObject(depth: number, inUsage: boolean): void {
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
      scanValue(depth, inUsage || isTopLevelUsage);
    } while (consume(","));
    expect("}");
  }

  function scanArray(depth: number, inUsage: boolean): void {
    if (consume("]")) return;

    do {
      scanValue(depth, inUsage);
    } while (consume(","));
    expect("]");
  }

  function scanValue(depth: number, inUsage: boolean): void {
    switch (peek()) {
      case "{":
        if (depth >= maxDepth) invalidJson();
        offset++;
        scanObject(depth + 1, inUsage);
        return;
      case "[":
        if (depth >= maxDepth) invalidJson();
        offset++;
        scanArray(depth + 1, inUsage);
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
      inUsage &&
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
  scanValue(0, false);
  if (peek() !== undefined) invalidJson();
  return JSON.parse(text);
}
