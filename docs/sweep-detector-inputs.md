# Sweep detector inputs

Inside T58's `bindOperations` callback, create the T35 `readCurrent`
capability with `createSweepDetectorInputReader`. Pass the callback's
`binding` and bind `readSweepFacts` to
`signal => guard.sweepFacts(ownership, signal)` using its original
`ownership`. Supply the existing company key wrapper. Each detector read
starts a fresh T112 scan under that owner. T112 pins the enrollment across
scans. The adapter also matches the workspace, run, job, attempt and exact
enrolled company, user, membership and membership timestamp before opening
evidence.

Equity carries the complete OCF rows and revision into T33. A targeted sweep
passes exactly the T57-selected transaction rows, including an empty set.
The full set of projected instrument links also accounts for shared versions.
A missing link stays missing. A recorded but redacted link becomes a local
non-resolving UUID pair, so the detector can distinguish unavailable evidence
without accessing its locator. A protected source suppresses instrument
findings while preserving eligibility for a separate missing consent finding.
Local pairs never appear in citations or read requests.

For a selected, reviewable instrument, the adapter reads the T57 status,
text, suggestions and full decision manifest at the absolute row offset.
T112 verifies the exact receipts and current snapshot before their use.
The shared Vault code opens the derivatives and validates the extraction
counts, text pages, proposals and source spans. It authenticates each
decision against its exact document version, proposal index, actor and
action. Each page used by T33 carries the complete ordered manifest,
including dismissals, for T95. The adapter returns text only for pages
with affirmative decisions. Mutable key and plaintext buffers are cleared
on success and failure. The detector uses transient JavaScript strings for
verified pages, quotes and reviewed values. Keep its inputs in the private
worker and out of logs, checkpoints and model calls.

Compliance uses the T112-selected open manual occurrences. Supply an
explicit clock, an IANA jurisdiction time zone and a lead interval of
0 to 365 days. The clock is sampled after the final snapshot check so the
detector evaluates the phase using the current jurisdiction date.

Both paths recheck the pinned facts and authority before returning. If the
revision changes during a read, a required review receipt fails
validation, or cancellation or expiry intervenes, the read fails with
`AGENT_INVOCATION_UNAVAILABLE`. Retry with a fresh read under an eligible
owner. The [T112 scan and receipt limits](sweep-reader.md) apply. Across one
Equity read, the adapter also caps review ciphertext and serialized page
projections at 16 MiB each and projected pages at 512. T33 and T35 enforce
their own finding bounds. Identifying an instrument from ambiguous, missing
or protected text, opening originals, checking signature status and
evaluating rule packs are outside these projections.

Reuse the [T78 commit-only Supabase gateway](agent-invocation-guard.md) and
the existing company key configuration. The adapter adds no environment
variables or dependencies. OpenCharter code and documentation use
AGPL-3.0-or-later. Node.js and the existing Zod dependency use MIT.

[T57 eligible facts](sweep-facts.md) · [T58 job adapters](agent-job-adapters.md) ·
[T35 detector inputs](sweep-graphs.md) · [T95 coordinates](finding-coordinates.md)
