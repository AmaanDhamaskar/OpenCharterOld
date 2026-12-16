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

function possibleStarts(
  quote: string,
  lastStart: number,
  ranges: readonly KnownText[],
) {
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

type PeriodRange = { first: number; last: number; step: number };

function overlapPeriods(quote: string, lastStart: number) {
  // A shift smaller than the quote is compatible exactly when the overlap
  // is a proper prefix that is also a suffix. Compute those lengths with KMP.
  const prefixLengths = new Uint16Array(quote.length);
  for (let offset = 1; offset < quote.length; offset++) {
    let length = prefixLengths[offset - 1];
    while (length > 0 && quote[offset] !== quote[length]) {
      length = prefixLengths[length - 1];
    }
    prefixLengths[offset] = length + Number(quote[offset] === quote[length]);
  }
  const periods: number[] = [];
  for (
    let length = prefixLengths[quote.length - 1];
    length > 0;
    length = prefixLengths[length - 1]
  ) {
    const shift = quote.length - length;
    if (shift > lastStart) break;
    periods.push(shift);
  }

  const ranges: PeriodRange[] = [];
  let index = 0;
  while (index < periods.length) {
    const first = periods[index++];
    let last = first;
    const step = index < periods.length ? periods[index] - first : 1;
    while (index < periods.length && periods[index] === last + step) {
      last = periods[index++];
    }
    ranges.push({ first, last, step });
  }
  return ranges;
}

function overlapMaximum(
  { first, last, step }: PeriodRange,
  maximum: Uint32Array,
) {
  if (first === last) {
    return (start: number) => maximum[start - first] ?? 0;
  }
  // Keep a sliding maximum for each residue modulo step. The queues share
  // one array, with the entries for each residue spaced step slots apart.
  const heads = new Uint32Array(step);
  const tails = new Uint32Array(step);
  const queue = new Uint32Array(maximum.length);
  return (start: number) => {
    const candidate = start - first;
    if (candidate < 0) return 0;
    const residue = candidate % step;
    let head = heads[residue];
    let tail = tails[residue];
    while (head < tail && queue[residue + head * step] < start - last) {
      head++;
    }
    const count = maximum[candidate];
    if (count > 0) {
      while (
        head < tail &&
        maximum[queue[residue + (tail - 1) * step]] <= count
      ) {
        tail--;
      }
      queue[residue + tail * step] = candidate;
      tail++;
    }
    heads[residue] = head;
    tails[residue] = tail;
    return head < tail ? maximum[queue[residue + head * step]] : 0;
  };
}

export function countQuoteOccurrences(
  quote: string,
  lastStart: number,
  ranges: readonly KnownText[],
) {
  const starts = possibleStarts(quote, lastStart, ranges);
  const minimum = new Uint32Array(starts.length);
  const maximum = new Uint32Array(starts.length);
  const overlapMaxima = overlapPeriods(quote, lastStart).map((range) =>
    overlapMaximum(range, maximum),
  );

  let forced = 0;
  let disjoint = 0;
  for (let start = 0; start <= lastStart; start++) {
    forced += Number(starts[start] === knownMatch);
    minimum[start] = forced;

    // In increasing start order, any overlap of non-neighbors lies inside
    // every intervening match. Agreeing with the last match is sufficient.
    disjoint = Math.max(disjoint, maximum[start - quote.length] ?? 0);
    let best = disjoint;
    for (const overlap of overlapMaxima) {
      best = Math.max(best, overlap(start));
    }
    if (starts[start] !== mismatch) maximum[start] = best + 1;
  }
  return { minimum, maximum };
}

function validQuoteOccurrences(
  quote: string,
  citations: Citation[],
  ranges: KnownText[],
) {
  citations.sort((a, b) => a.start - b.start);
  const { minimum, maximum } = countQuoteOccurrences(
    quote,
    citations.at(-1)!.start,
    ranges,
  );
  let previousMinimum = 0;
  let previousMaximum = 0;
  let previousOccurrence = 0;
  for (const { start, occurrence } of citations) {
    const increment = occurrence - previousOccurrence;
    // Every possible match agrees with the known anchor at a cited start.
    // Matches on either side can therefore be maximized independently.
    if (
      increment < minimum[start] - previousMinimum ||
      increment > maximum[start] - previousMaximum
    ) {
      return false;
    }
    previousMinimum = minimum[start];
    previousMaximum = maximum[start];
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
