# Encrypted journal for leased agent jobs

Inside the T78 callback for a committed job claim, create storage with
`createLeasedCheckpointStorage(guard, ownership, options)`. The worker uses
`guard.jobJournal(ownership)` for T55. Its committed manifest must match
the supplied company and run before the worker resolves the existing Vault
key through `resolve_agent_job_journal_key`. The guard supplies the exact
job, lease, invocation, fence and action decision binding. Pass only the
bounded storage interfaces to graph code.

The Equity Record integrity and Compliance sweep jobs can journal all five
T08 purposes. An action continuation can read the existing run history and
append checkpoint and output events under its exact recorded decision.
The guard and T55 enforce these permissions. A changed enrollment, grant,
decision or lease prevents further history operations. Interactive runs
continue to use their own verified session.

The worker reads the existing wrapped key first. An eligible sweep with an
empty journal can supply a wrapped candidate after the exact missing-key
response. The database checks for prior encrypted events across the company
and preserves any existing Vault row. The worker confirms initialization in a
separate committed request and checks authority again before unwrapping.
Decision continuations require an existing key and reuse the key that
protected their interactive checkpoints. The receipt must name the exact
company and run. Both JSONB key versions accept exact integers at PostgreSQL's
full decimal scale. Journal event integers keep their canonical encoding.

## Checkpoints and sweep recovery

Give the T66 saver the returned `journal` interface. Give T35 the
`outputJournal` interface for the sweep's `sweep_recovery` records. Each
`read` authenticates the complete committed history and returns the full
journal sequence and the ordered records for its purpose. T35 verifies the
recovery record's job, attempt, workspace and receipt data. Each purpose has
a limit of 128 records, 64 KiB per UTF-8 record and 2 MiB total. Both views count
toward the shared T60 limit of 256 events and 64 MiB of encoded ciphertext.
The transport bounds each page by the remaining ciphertext allowance before
decoding the response.

Append with the full revision from `read`. The worker reserves space for
the proposed record while verifying the prefix, seals it for the exact
company, run, payload, purpose and sequence, and checks the resulting
descriptor and envelope in separate committed requests. It retries only
the identical seal when an authenticated recovery proves the prefix is
unchanged. A lost response after commit is resolved by confirming that
exact event. If the invocation ends, recover the ordered journal with a
fresh verified owner before deciding whether another write is needed.

The private `history` handle provides binary recovery and confirmed writes
for trusted sweep audit producers using the `input`, `tool-request` and
`tool-result` purposes. Use the record adapters for checkpoint and output
writes so both views stay within their record and UTF-8 limits. Every new
event reserves space under the shared recovery limits before dispatch.
Exact retries prove the committed seal and use its existing space.

Keep prepared envelopes and plaintext out of graph state. The worker clears
temporary plaintext and unwrapped company keys. After cleanup it checks
the operation deadline and caller cancellation, then checks the owner's
monotonic deadline for leased jobs or bearer expiry for interactive runs.
If any check fails, the worker clears withheld plaintext before rejecting
the result. Callers clear the plaintext buffers they supply or receive.

## Configuration and verification

Use the existing commit-only gateway setting
`AGENT_INVOCATION_COMMIT_ONLY_GATEWAY`, worker Supabase settings and
`APP_ENCRYPTION_KEY`. Pass the existing company key wrapper to the leased
storage adapter. The worker code is AGPL-3.0-or-later and uses the existing
MIT-licensed Zod validation library. The disposable gateway checks a first
sweep, independent key and journal confirmation, stale ownership denial and
decision continuation from the encrypted interactive pause.

[Journal key RPCs](agent-journal-keys.md) ·
[Leased history RPCs](agent-job-history.md) ·
[Invocation guard](agent-invocation-guard.md) ·
[Sweep recovery](sweep-graphs.md)
