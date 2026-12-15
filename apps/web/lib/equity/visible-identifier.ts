export function visibleIdentifier(id: string) {
  // Escape UTF-16 code units so distinct IDs retain their original spelling.
  return id.replace(/\\|[^!-~]/g, (character) =>
    character === "\\"
      ? "\\\\"
      : "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}
