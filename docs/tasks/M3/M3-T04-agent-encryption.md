# M3-T04 Bind encrypted agent payloads to an exact run and purpose

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T04-agent-encryption |
| Base | milestone/M3 |
| Depends on | none |
| Requirements | AG-1, AG-6, AG-9, ROLE-4 |
| Security-sensitive | yes |

## Goal

Extend the shared Node-only encryption package for durable private agent history and graph checkpoints.

## Scope

packages/signing, its tests, and docs/decisions/0020-agent-encryption.md. Reuse the shared company key and authenticated encryption helpers. No change to existing document ciphertext, key handling, public browser modules or database.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Expose typed seal and open operations for bounded bytes under an independently verified company key. Bind a versioned domain, company UUID, run UUID, unique payload UUID and a fixed purpose for input, output, tool request, tool result or checkpoint. Validate the exact context and envelope, use the existing audited primitives and document the format, randomness, limits and where trusted identities originate.
- [ ] Verify round trips, randomized sealing, substitution of any identifier or purpose, wrong keys, truncation, tampering, malformed versions, oversized input and domain separation from existing encrypted payloads. Confirm the package remains server-only. Fail without logging any payload, credentials or key material.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Protect stored transcripts and checkpoints without expanding the database trust boundary.

- in_progress — Assigned shared encryption for run payloads. Verify substitution resistance and document the cryptographic context.

- in_review — PR #247 at 50991fe. Hosted run 49650452652 passed. Independent review assigned. Check authenticated identities, byte limits, malformation denials and document compatibility.

- in_review — APPROVE. Hosted run 49650452652 passed. Round 1 approved. Verified domain separation, exact context binding, authenticated decryption and existing document format compatibility.

- done — PR #247 squash-merged at 8a5bb8f. Round 1 approved. Verified domain separation, exact context binding, authenticated decryption and existing document format compatibility.
