const whitespace = /[ \t\r\n]/u;
// The deepest valid payload is a proposal array with nested source objects.
const maxContainerDepth = 3;

function isIntegerToken(integer: string, fraction = "", exponent = "0") {
  const digits = integer + fraction;
  let significantEnd = digits.length;
  while (significantEnd > 0 && digits[significantEnd - 1] === "0") {
    significantEnd--;
  }
  // Zero is integral at any exponent. For other values the exponent must
  // move the decimal point to or past the final nonzero digit.
  return (
    significantEnd === 0 || Number(exponent) >= significantEnd - integer.length
  );
}

export function parseProposalJson(response: string): unknown {
  const start = response.search(/[^ \t\r\n]/u);
  if (response[start] !== "[") return;

  // Check raw tokens before JSON.parse discards keys or rounds numbers.
  // Array frames carry no keys. JSON.parse still validates the full syntax.
  // Page numbers and source offsets are the only numeric values in these arrays.
  const frames: (Set<string> | undefined)[] = [];
  const numberToken = /-?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?/uy;
  for (let index = start; index < response.length; index++) {
    const token = response[index];
    if (token === "{" || token === "[") {
      if (frames.length === maxContainerDepth) return;
      frames.push(token === "{" ? new Set() : undefined);
    } else if (token === "}" || token === "]") {
      frames.pop();
    } else if (token === '"') {
      const opening = index++;
      while (index < response.length && response[index] !== '"') {
        index += response[index] === "\\" ? 2 : 1;
      }
      if (index >= response.length) return;

      const names = frames.at(-1);
      if (!names) continue;
      let next = index + 1;
      while (whitespace.test(response[next] ?? "")) next++;
      // In valid JSON, only member names are followed by a colon.
      if (response[next] !== ":") continue;

      const name = JSON.parse(response.slice(opening, index + 1)) as string;
      if (names.has(name)) return;
      names.add(name);
    } else if (token === "-" || (token >= "0" && token <= "9")) {
      numberToken.lastIndex = index;
      const match = numberToken.exec(response);
      if (!match || !isIntegerToken(match[1], match[2], match[3])) return;
      index = numberToken.lastIndex - 1;
    }
  }
  return JSON.parse(response);
}
