# Source PDF stream admission

Inside the isolated processing job, pass the [value reader](signing-pdf-values.md)
and its [validated layout](signing-pdf-layout.md) to `admitPdfStreams`. Offsets always
refer to that reader's private snapshot. The stream pass visits every serialized object
in byte order, including streams outside the reachable catalog graph. The input remains
subject to the 8 MiB source PDF limit and the ordered set limit in the
[PDF signing contract](signing-pdf.md).

The source profile admits streams without `/Filter` and streams with one
`/FlateDecode`, either as a direct name or as the sole member of a direct array.
It rejects all `/DecodeParms` and `/DP` entries, including predictors and explicit
nulls.
The layout pass independently excludes external streams, crypt filters, object streams
and cross-reference streams. Decoded bytes belong to the caller only after every
stream in the file succeeds. Treat them as read-only and retain them only for the
current document. Discard the entire result on any subsequent admission failure or
cancellation. The pass releases its references to provisional output on failure.

## Limits and accounting

| Budget                       | Per stream | Per source PDF |
| ---------------------------- | ---------: | -------------: |
| Streams                      |          1 |          2,048 |
| Raw payload bytes            |      8 MiB |          8 MiB |
| Decoded bytes                |     16 MiB |         32 MiB |
| Stream and object work units | 41,943,040 |     83,886,080 |
| Native decoder output chunks |     32,768 |              — |

Work charges one unit per visited object, stream setup and input chunk, plus one per
raw byte and two per decoded byte. Raw checks precede payload copying. Plain streams
charge decoded bytes before copying, and Flate streams charge decoded bytes before
retaining each chunk. Work is independent of native output chunk boundaries. The reader
also charges its shared structural work budget for the Flate header read and raw copies.
Limits are inclusive.
Internal callers may tighten ceilings, including to zero, for bounded tests or to apply
the remaining ordered-set budget.
Carry successful usage across the source set in the caller and stop the whole set on
the first error. Failed work can consume reader budget, so discard that job's state.
Keep decoded output for one document at a time. Charge later content or image reuse
against the separate cumulative resource and drawing budgets each time it is used.

Flate uses the platform `DecompressionStream("deflate")`. Before starting the decoder,
require an RFC 1950 header that declares DEFLATE with a 32 KiB history window
(`CMF = 0x78`). The worker and browser both use this window profile. Require complete
framing and checksum, without preset dictionaries, truncation, extra members or
trailing bytes. Before decoding PDF payloads, qualify the decoder with fixed valid and
invalid frames, including suffixes in the same and separate input chunks. Cache a passing
probe for that constructor in the isolated runtime. Await both native stream sides through
close and flush. Each input copy is at most 1 KiB and one stream is processed at a time.
The native chunk ceiling independently bounds output handling. With the byte limits above,
the pinned Node and Chromium decoders stay below it by emitting at most one partial
buffer per input copy or flush, in addition to their filled 16 KiB or 64 KiB buffers.
The native decoder can buffer output before JavaScript accounts for it. Budget for its
window and transient queues, the current stream's retained chunks and the exact-size
copy assembled from them, and the decoded buffers from completed streams. The byte
ceilings bound retained output and do not measure the native process heap.

Use an abort signal and an external job deadline. Cancellation stops the pipes and
discards staged output. The isolated worker process or browser frame must still be
terminated at its deadline to cover native calls and cleanup. Before deployment, run the
controls and denials on the packaged Node 24 worker image and in the isolated, pinned
Chromium and supported browser builds. Verify valid and empty streams, rejection of
smaller window declarations, exact framing, cancellation, expansion limits, the native
chunk ceiling, peak memory and runtime, and the job's no-network and cleanup controls
on each target. This module is an internal stream gate. Resource and image validation,
content operator admission and cumulative drawing work, and independent inspector and
renderer agreement remain required before rendering.

Failures use fixed `invalid_pdf_stream`, `pdf_stream_limit` or
`processing_unavailable` codes and carry no source details. This change adds no
configuration settings or dependencies. The code and tests use the repository's
AGPL-3.0-or-later licence.

[RFC 1950 zlib format](https://www.rfc-editor.org/rfc/rfc1950#section-2.2) ·
[Compression Streams specification](https://compression.spec.whatwg.org/#supported-formats) ·
[Node 24.23.0 output handling](https://github.com/nodejs/node/blob/v24.23.0/lib/zlib.js) ·
[Chromium 159.0.8154.6 output handling](https://github.com/chromium/chromium/blob/159.0.8154.6/third_party/blink/renderer/modules/compression/inflate_transformer.cc)
