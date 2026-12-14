const atext = /[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]/;
const ctext = /[\x21-\x27\x2a-\x5b\x5d-\x7e]/;
const qtext = /[\x21\x23-\x5b\x5d-\x7e]/;
const dtext = /[\x21-\x5a\x5e-\x7e]/;

function isWsp(char: string | undefined): boolean {
  return char === " " || char === "\t";
}

function isObsoleteText(code: number): boolean {
  return (
    (code >= 1 && code <= 8) ||
    code === 11 ||
    code === 12 ||
    (code >= 14 && code <= 31) ||
    code === 127
  );
}

/** Parse RFC 5322 addr-spec, including obsolete syntax for stored addresses. */
export function isEmail(value: string): boolean {
  let cursor = 0;

  function consumeWsp() {
    while (isWsp(value[cursor])) cursor++;
  }

  function isFold() {
    return value.startsWith("\r\n", cursor) && isWsp(value[cursor + 2]);
  }

  function consumeFws() {
    const start = cursor;
    consumeWsp();
    const allowsRepeatedFolds = cursor > start; // obs-FWS starts with WSP.
    while (isFold()) {
      cursor += 2;
      consumeWsp();
      if (!allowsRepeatedFolds) break;
    }
  }

  function consumeContent(text: RegExp): boolean {
    // Together, quoted-pair and obs-qp allow any escaped ASCII character.
    if (value[cursor] === "\\" && value.charCodeAt(cursor + 1) <= 127) {
      cursor += 2;
      return true;
    }
    if (
      text.test(value[cursor] ?? "") ||
      isObsoleteText(value.charCodeAt(cursor))
    ) {
      cursor++;
      return true;
    }
    return false;
  }

  function consumeDelimited(end: string, text: RegExp): boolean {
    cursor++;
    while (true) {
      consumeFws();
      if (value[cursor] === end) {
        cursor++;
        return true;
      }
      if (!consumeContent(text)) return false;
    }
  }

  function consumeComment(): boolean {
    cursor++;
    let depth = 1;
    while (depth > 0) {
      consumeFws();
      if (value[cursor] === "(") {
        cursor++;
        depth++;
      } else if (value[cursor] === ")") {
        cursor++;
        depth--;
      } else if (!consumeContent(ctext)) {
        return false;
      }
    }
    return true;
  }

  function consumeCfws(): boolean {
    consumeFws();
    while (value[cursor] === "(") {
      if (!consumeComment()) return false;
      consumeFws();
    }
    return true;
  }

  function consumeWord(local: boolean): boolean {
    if (local && value[cursor] === '"') return consumeDelimited('"', qtext);
    const start = cursor;
    while (atext.test(value[cursor] ?? "")) cursor++;
    return cursor > start;
  }

  function consumePart(local: boolean): boolean {
    if (!consumeCfws()) return false;
    if (!local && value[cursor] === "[") {
      return consumeDelimited("]", dtext) && consumeCfws();
    }
    // Period-separated atoms or words cover dot-atom, obs-domain and obs-local-part.
    while (consumeWord(local) && consumeCfws()) {
      if (value[cursor] !== ".") return true;
      cursor++;
      if (!consumeCfws()) return false;
    }
    return false;
  }

  if (!consumePart(true) || value[cursor] !== "@") return false;
  cursor++;
  return consumePart(false) && cursor === value.length;
}
