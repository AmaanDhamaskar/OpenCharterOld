# M0-T04 Company data key wrapping

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T04-keys |
| Base | milestone/M0 |
| Depends on | none |
| Requirements | ADM-2, SIG-4 |
| Security-sensitive | yes |

## Goal and acceptance criteria

Load master key from environment, wrap and unwrap a random per-company data key using platform authenticated encryption and tenant binding. Test wrong company, malformed inputs, wrong keys, tamper, randomness and secret-free errors. Document rotation metadata and algorithm in a decision record. No persistence or new tables.

## Scope and permitted files

packages/signing, crypto decision in docs/decisions/ and only its manifest/lockfile integration. Stay within this scope. Follow AGENTS.md and the cited product requirements.

## Verification

Run lint, typecheck and unit tests. Run database or browser tests for affected paths. Record any bootstrap dependency explicitly and repeat all checks with the integrated workspace before merge. Follow docs/SECURITY.md section 5 on sensitive tasks.

## Log

See [build status](../STATUS.md) and the task review for lifecycle evidence.

- in_progress — Executor dispatched

- in_review — PR opened. Review includes generated lock importer after T01.

- done — PR #2 squash-merged. Combined 86 unit tests passed after resolving generated lockfile.
