const canonicalInteger = /^(?:0|-?[1-9][0-9]{0,15})$/u;
// PostgreSQL jsonb preserves trailing fractional zeros on exact integers.
const jsonbInteger = /^-?(?:0|[1-9][0-9]{0,15})(?:\.0+)?$/u;
const wrappedKeyVersion = /^[1-9][0-9]{0,15}(?:\.0{1,16383})?$/u;
const integerRpcBounds = { depth: 16, tokens: 1024, integer: canonicalInteger };
type IntegerRpcBounds = typeof integerRpcBounds & {
  exactWrappedKeyVersions?: boolean;
};

// The caller bounds response bytes. Auth metadata may contain any JSON number.
export function decodeUniqueJson(
  source: string,
  integerRpc = false,
  bounds: IntegerRpcBounds = integerRpcBounds,
): unknown {
  const tokens = /[{}[\]"]|[^ \t\r\n,:{}[\]"]+/gu;
  const stringBoundary = /["\\]/gu;
  const memberSeparator = /[ \t\r\n]*:[ \t\r\n]*/y;
  const containers: (Set<string> | null)[] = [];
  let tokenCount = 0;
  let wrappedKeyStart = -1;
  let wrappedKeyMembers: Set<string> | undefined;
  let keyVersionStart = -1;

  // Inspect wire tokens before native parsing can discard duplicate names or
  // round numbers. Native parsing still checks the full JSON grammar.
  for (let token = tokens.exec(source); token; token = tokens.exec(source)) {
    if (integerRpc && ++tokenCount > bounds.tokens) throw new Error();
    switch (token[0]) {
      case "{":
      case "[": {
        if (integerRpc && containers.length >= bounds.depth) throw new Error();
        const names = token[0] === "{" ? new Set<string>() : null;
        if (token.index === wrappedKeyStart && names) wrappedKeyMembers = names;
        containers.push(names);
        break;
      }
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
          if (bounds.exactWrappedKeyVersions) {
            // Scope scaled integers to the two direct members of wrapped_key.
            if (containers.length === 1 && name === "wrapped_key") {
              wrappedKeyStart = memberSeparator.lastIndex;
            } else if (
              names === wrappedKeyMembers &&
              (name === "formatVersion" || name === "masterKeyVersion")
            ) {
              keyVersionStart = memberSeparator.lastIndex;
            }
          }
        }
        break;
      }
      case "true":
      case "false":
      case "null":
        break;
      default: {
        const literal = token[0];
        const integer =
          token.index === keyVersionStart ? wrappedKeyVersion : bounds.integer;
        if (
          integerRpc &&
          (!integer.test(literal) || !Number.isSafeInteger(Number(literal)))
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
    exactWrappedKeyVersions: !ledgerFacts,
  });
}
