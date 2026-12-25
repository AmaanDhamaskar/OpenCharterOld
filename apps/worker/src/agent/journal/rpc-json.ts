const canonicalInteger = /^(?:0|-?[1-9][0-9]{0,15})$/u;
// PostgreSQL jsonb preserves trailing fractional zeros on exact integers.
const jsonbInteger = /^-?(?:0|[1-9][0-9]{0,15})(?:\.0+)?$/u;
const integerRpcBounds = { depth: 16, tokens: 1024, integer: canonicalInteger };

// The caller bounds response bytes. Auth metadata may contain any JSON number.
export function decodeUniqueJson(
  source: string,
  integerRpc = false,
  bounds = integerRpcBounds,
): unknown {
  const tokens = /[{}[\]"]|[^ \t\r\n,:{}[\]"]+/gu;
  const stringBoundary = /["\\]/gu;
  const memberSeparator = /[ \t\r\n]*:/y;
  const containers: (Set<string> | null)[] = [];
  let tokenCount = 0;

  // Inspect wire tokens before native parsing can discard duplicate names or
  // round numbers. Native parsing still checks the full JSON grammar.
  for (let token = tokens.exec(source); token; token = tokens.exec(source)) {
    if (integerRpc && ++tokenCount > bounds.tokens) throw new Error();
    switch (token[0]) {
      case "{":
      case "[":
        if (integerRpc && containers.length >= bounds.depth) throw new Error();
        containers.push(token[0] === "{" ? new Set<string>() : null);
        break;
      case "}":
      case "]":
        containers.pop();
        break;
      case '"': {
        stringBoundary.lastIndex = tokens.lastIndex;
        let boundary = stringBoundary.exec(source);
        while (boundary?.[0] === "\\") {
          stringBoundary.lastIndex++;
          boundary = stringBoundary.exec(source);
        }
        if (!boundary) throw new Error();
        tokens.lastIndex = stringBoundary.lastIndex;
        const names = containers.at(-1);
        memberSeparator.lastIndex = tokens.lastIndex;
        if (names && memberSeparator.test(source)) {
          const name: string = JSON.parse(
            source.slice(token.index, tokens.lastIndex),
          );
          if (names.has(name)) throw new Error();
          names.add(name);
        }
        break;
      }
      case "true":
      case "false":
      case "null":
        break;
      default: {
        const literal = token[0];
        if (
          integerRpc &&
          (!bounds.integer.test(literal) ||
            !Number.isSafeInteger(Number(literal)))
        ) {
          throw new Error();
        }
      }
    }
  }

  return JSON.parse(source);
}

export function decodeIntegerRpcJson(source: string): unknown {
  return decodeUniqueJson(source, true);
}

export function decodeKeyRpcJson(source: string): unknown {
  return decodeUniqueJson(source, true, {
    ...integerRpcBounds,
    integer: jsonbInteger,
  });
}

export function decodeSweepRpcJson(
  source: string,
  ledgerFacts: boolean,
): unknown {
  // T57 embeds OCF data, which allows 40 levels inside a ledger object.
  return decodeUniqueJson(source, true, {
    depth: 48,
    tokens: 6_500_000,
    integer: ledgerFacts ? jsonbInteger : canonicalInteger,
  });
}
