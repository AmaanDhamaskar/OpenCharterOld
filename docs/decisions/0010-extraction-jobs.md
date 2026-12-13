# 0010 Company-scoped extraction queue

Accepted on 2026-12-13 by the orchestrator for M1.

## Decision

Use a PostgreSQL work table keyed by company and immutable version as the durable extraction queue. A version insert schedules at most one job in the same transaction. Include eligible preexisting versions during the migration. Never create work for a privileged document. Keep the table protected by tenant RLS, explicit grants and operation tests. Do not put file bytes, titles, keys or proposals in work messages.

The queue diagram in ARCHITECTURE.md shows pgmq. Its generated queue tables would need their own tenant columns and policy coverage under AGENTS.md section 2. For M1 the worker can claim the authoritative job row directly, which also avoids duplicating the lease and retry state. Review pgmq separately in M3 for general agent runs and scheduled work. M1 requires no new extension or network service.

## Authority and concurrency

Use a server-configured company for each worker poll. Restrict claims to this company. Keep the original uploading actor and exact document and version IDs on the job. Use locking, bounded attempts and expiring leases to tolerate concurrent workers and crashes. No request may override a stored identity. A lease generation can fence stale attempts under service-role authorization. Any bearer token must be random, expire and be stored only as a digest. Keep errors to fixed codes.

T11 handles the job row and scheduling. T38 rechecks the current actor, scope, nonprivileged status and lease before original retrieval and result publication. Audit content reads in the retrieval transaction. A worker loses authority if membership or scope is revoked. Keep lease durations consistent with the sandbox deadline and request deadlines. Settle terminal failures without indefinite requeue.

## Results

Use the T02 envelopes separately for text, proposals and Office PDF derivatives. Retain the original for every supported format. Bind each derivative to the company, document, version and purpose. Complete the job only when all required results are persisted in the same transaction. The 8 MiB limit applies to each binary payload. Account for Base64 expansion and JSON overhead. If the combined write exceeds the synchronous vault transport budget, use a separately bounded, worker-only path. Never enlarge the public web or user request limits for background work.

T39 supplies user-authorized status, review and search reads. Never expose ciphertext, wrapped keys or unaudited source text to a browser. Recheck current permissions before access even if a previous listing authorized the document. Keep search results and events free of privileged content. Human decisions remain separate and cannot be made by a processing job.

For the deployed worker RPCs and integration points, see the [extraction queue contract](../extraction-jobs.md).
