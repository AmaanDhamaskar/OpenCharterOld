type Citation = {
  documentId: string;
  versionId: string;
  page: number;
  quote: string;
  start: number;
  occurrence: number;
};

type KnownText = { start: number; text: string };

function knownTextOnPage(citations: readonly Citation[]) {
  const ranges: KnownText[] = [];
  const ordered = [...citations].sort((a, b) => a.start - b.start);
  for (const { start, quote } of ordered) {
    const previous = ranges.at(-1);
    const end = previous ? previous.start + previous.text.length : 0;
    // Original and reviewed spans have already been checked for agreement.
    if (!previous || start > end) {
      ranges.push({ start, text: quote });
    } else {
      previous.text += quote.slice(end - start);
    }
  }
  return ranges;
}

// The Z algorithm returns the length of the matching prefix at each offset.
// Citation text excludes NUL, so a match cannot run through the separator.
function prefixMatches(prefix: string, text: string) {
  const combined = prefix + "\0" + text;
  const lengths = new Uint16Array(combined.length);
  let left = 0;
  let right = 0;
  for (let offset = 1; offset < combined.length; offset++) {
    let length =
      offset < right ? Math.min(right - offset, lengths[offset - left]) : 0;
    while (
      offset + length < combined.length &&
      combined[length] === combined[offset + length]
    ) {
      length++;
    }
    lengths[offset] = length;
    if (offset + length > right) {
      left = offset;
      right = offset + length;
    }
  }
  return lengths.subarray(prefix.length + 1);
}

const knownMatch = 1;
const mismatch = 2;

function possibleStarts(quote: string, lastStart: number, ranges: KnownText[]) {
  // Unseen code units can still complete a match unless known text disagrees.
  const starts = new Uint8Array(lastStart + 1);
  for (const { start, text } of ranges) {
    const end = start + text.length;
    const first = Math.max(0, start - quote.length + 1);
    const last = Math.min(lastStart, end - 1);
    if (first > last) continue;

    // Check both ways to cover windows beginning before or inside the range.
    const quoteInText = prefixMatches(quote, text);
    const textInQuote = prefixMatches(text, quote);
    for (let offset = first; offset <= last; offset++) {
      const overlapStart = Math.max(offset, start);
      const overlapEnd = Math.min(offset + quote.length, end);
      const matched =
        offset < start
          ? textInQuote[start - offset]
          : quoteInText[offset - start];
      if (matched < overlapEnd - overlapStart) {
        starts[offset] = mismatch;
      } else if (offset >= start && offset + quote.length <= end) {
        starts[offset] = knownMatch;
      }
    }
  }
  return starts;
}

function validQuoteOccurrences(
  quote: string,
  citations: Citation[],
  ranges: KnownText[],
) {
  citations.sort((a, b) => a.start - b.start);
  // The wire caps quotes, covered text and page offsets. Classify each
  // possible start once per distinct quote, then scan up to the last citation.
  const starts = possibleStarts(quote, citations.at(-1)!.start, ranges);
  let nextStart = 0;
  let previousOccurrence = 0;
  for (const { start, occurrence } of citations) {
    let minimum = 0;
    let maximum = 0;
    // Count candidate starts one code unit at a time, including overlapping
    // matches. Identical citation offsets do not advance the count.
    for (; nextStart <= start; nextStart++) {
      if (starts[nextStart] === knownMatch) minimum++;
      if (starts[nextStart] !== mismatch) maximum++;
    }
    const increment = occurrence - previousOccurrence;
    if (increment < minimum || increment > maximum) return false;
    previousOccurrence = occurrence;
  }
  return true;
}

export function validVaultOccurrences(
  original: readonly Citation[],
  reviewed: readonly Citation[],
) {
  const spansByPage = new Map<string, Citation[]>();
  for (const source of [...original, ...reviewed]) {
    const key = `${source.documentId}:${source.versionId}:${source.page}`;
    const spans = spansByPage.get(key) ?? [];
    spans.push(source);
    spansByPage.set(key, spans);
  }
  for (const spans of spansByPage.values()) {
    const ranges = knownTextOnPage(spans);
    const spansByQuote = new Map<string, Citation[]>();
    for (const span of spans) {
      const matches = spansByQuote.get(span.quote) ?? [];
      matches.push(span);
      spansByQuote.set(span.quote, matches);
    }
    for (const [quote, matches] of spansByQuote) {
      if (!validQuoteOccurrences(quote, matches, ranges)) return false;
    }
  }
  return true;
}
