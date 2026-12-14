# Offline vault passage ranking

`apps/worker/src/documents/ranking.ts` ranks a batch in memory. The T15 worker handler must validate
request and data shapes with strict Zod schemas, verify live tenant and workspace authority, exclude
privileged documents at selection, and audit access before decrypting any content. The handler
supplies trusted document and version IDs, privilege metadata and numbered page spans. A passage or
embedding cannot supply identity, authorization, or instructions. The internal privilege guard skips
flagged rows before reading their other fields or charging the eligible passage budget.

`RankingPassage` carries lowercase UUIDs, a one-based page, the starting zero-based UTF-16 offset,
and original text from one immutable version. The caller supplies unique spans, preserves Unicode
word boundaries and covers pages across batches. Each `RankedPassage` carries the original plain text,
a half-open page range and a range for every matching word, including repeats. A semantic-only hit
cites its whole passage. Render the text using context-appropriate escaping and use the offsets for
source highlights.

| Limit | Maximum |
| --- | ---: |
| Query length in UTF-16 code units | 512 |
| Passage length in UTF-16 code units | 2,048 |
| Eligible passages per batch | 128 |
| Dimensions per embedding | 256 |

The caller must keep each supplied batch bounded. Oversized queries, passages and eligible batches
fail with `invalid-query`, `passage-limit` and `batch-limit` respectively. Queries need at least one
word. Malformed, empty or duplicate source spans fail with `invalid-passage`. Empty results have
`status: "ok"` and an empty array. The worker surfaces failures and merges all passage batches with `compareRankedPassages`
inside each bounded candidate window. [Search continuation and wire contract](vault-search.md)

The lexical score is the fraction of distinct query words matched, using Unicode word segmentation,
lowercasing and NFC normalization. Semantic score is cosine similarity at or above 0.5, or zero.
The cutoff allows a rounding margin of `Number.EPSILON * (dimensions + 2)`. Similarities within that
margin below the cutoff receive a score of 0.5.
The scores add together. Equal scores sort by document, version, page, start and end. Score and order
are independent of batch composition when the same query, source spans and deterministic adapter are
used. Word matching depends on the deployment's Node/ICU segmentation and performs no stemming.

The offline adapter uses one binary feature each for board approval, quorum, conversion price caps
and conversion discounts. Each feature recognizes a fixed list of English phrases. A zero vector
indicates no recognized concept and leaves lexical search available. The adapter has limited coverage
of governance and financing language. Negation, polysemy, other concepts and other languages receive
no semantic interpretation. Unit tests use four fictional queries against eight passages, with
one relevant paraphrase per query and lexical distractors. Mean reciprocal rank is 1.0 with the
concept adapter and 0.0 with lexical scoring alone. The fixture measures these four concepts.

A `RankingEmbeddingAdapter` returns a fixed-size dense array of finite numbers for one text, either
synchronously or asynchronously. It receives only validated query and eligible passage text. A bad
configuration returns `invalid-adapter`, a thrown or rejected call returns `embedding-failed`, and a
malformed vector returns `invalid-embedding`. Failures have no partial results or adapter error
text. T15 supplies only trusted local code with bounded runtime as the adapter. Ranking does no I/O
and logs no inputs, results or failures.
