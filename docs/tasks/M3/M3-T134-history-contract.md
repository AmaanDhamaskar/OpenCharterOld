# M3-T134 Validate private history requests and filtered run details

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T134-history-contract |
| Base | milestone/M3 |
| Depends on | T40, T104, T126, T127, T132 |
| Requirements | AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give the private worker and web server one strict wire contract for interactive history. Keep validation independent of HTTP, worker internals and authority decisions.

## Scope

packages/core history request and response schemas, exports and tests, docs/agent-history-contract.md. No worker or web code, database changes or changes to current live invocation behavior.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Define a strict selection containing only the exact run and run ID. Reuse the established interactive grant shape. Bind responses to the request and validate the public projection in apps/worker/src/agent/history/projection.ts at PR #372 head 24c0ab7. Cover status-only prefixes, assistant inputs, tool selection and successful outputs, plus at most 32 ordered closure actions with decisions, replacements and execution provenance. Keep private binding metadata separate from the user-facing projection.
- [ ] Reject extra fields at every boundary, invalid combinations and mismatched identities. No raw service data, claims, bearer, checkpoint, receipt, grant details or journal references in user-facing data. Reuse existing command, tool and browser result schemas where possible. Bound bytes for transport and document request and response framing and the private route for both adapters.
- [ ] Test valid variants including large supported results, wrong bindings, unknown fields, inconsistent tools, decisions, statuses and oversized inputs. T106 verifies authenticity. T131 and T135 enforce transport limits and independent authorization.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate the shared contract from T131 so each adapter can be tested against the same data.

- in_progress — Define strict shared history schemas for both adapters using the T106 projection at 24c0ab7.

- in_review — PR #375 at f9bd923. Hosted run 51783760589 passed. Independent review assigned. Strict shared contract for T131 and T135 with one bounded JSON response and exact viewer binding.

- changes_requested — Round 1 on PR #375. Undecided cancellation requires a cancelled run. Chain and byte limit tests also failed on other grounds.

- changes_requested — Fix 1 assigned at f9bd923. Bind cancellation to run or decision provenance and isolate chain length and byte limit checks using valid fixtures.

- in_review — PR #375 at ab0a3de. Hosted run 51787319914 passed. Independent review assigned. Round 2 distinguishes run and job cancellation and isolates limits with 32 and 33 actions and a valid oversized UTF-8 fixture.

- in_review — APPROVE. Hosted run 51787319914 passed. Round 2 approved. Verified cancellation and size boundaries. [Worker guide](https://github.com/AmaanDhamaskar/OpenCharterOld/blob/632cf82386a598b12a18c2b6adf71ca4865fc0c5/docs/agent-history-worker.md) lands with T106.

- done — PR #375 squash-merged at a1cbb05. Round 2 approved. Verified cancellation and size boundaries. [Worker guide](https://github.com/AmaanDhamaskar/OpenCharterOld/blob/632cf82386a598b12a18c2b6adf71ca4865fc0c5/docs/agent-history-worker.md) lands with T106.
