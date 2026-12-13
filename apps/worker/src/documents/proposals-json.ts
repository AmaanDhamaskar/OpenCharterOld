const whitespace = /[ \t\r\n]/u;
// Only the response array, proposal objects and their source objects can nest.
const maxContainerDepth = 3;

export function parseProposalJson(response: string): unknown {
  const start = response.search(/[^ \t\r\n]/u);
  if (response[start] !== "[") return;

  // Scan the existing, size-limited input before JSON.parse can discard keys.
  // Array frames carry no keys. JSON.parse still validates the full syntax.
  const frames: (Set<string> | undefined)[] = [];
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
    }
  }
  return JSON.parse(response);
}
