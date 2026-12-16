const maxDepth = 16;
const maxTokens = 1024;

// The caller bounds the response bytes. RPC numbers are safe decimal integers.
export function decodeIntegerRpcJson(source: string): unknown {
  const tokens = /[{}[\]"]|[^ \t\r\n,:{}[\]"]+/gu;
  const stringBoundary = /["\\]/gu;
  const memberSeparator = /[ \t\r\n]*:/y;
  const integer = /^(?:0|-?[1-9][0-9]{0,15})$/u;
  const containers: (Set<string> | null)[] = [];
  let tokenCount = 0;

  // Inspect wire tokens before native parsing can discard duplicate names or
  // round numbers. Native parsing still checks the full JSON grammar.
  for (let token = tokens.exec(source); token; token = tokens.exec(source)) {
    if (++tokenCount > maxTokens) throw new Error();
    switch (token[0]) {
      case "{":
      case "[":
        if (containers.length >= maxDepth) throw new Error();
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
        if (!integer.test(literal) || !Number.isSafeInteger(Number(literal))) {
          throw new Error();
        }
      }
    }
  }

  return JSON.parse(source);
}
