# M3-T35 Run detection and explanation through bounded sweep graphs

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T35-sweep-graphs |
| Base | milestone/M3 |
| Depends on | T22, T27, T32, T33, T34, T95 |
| Requirements | AG-3, AG-4, AG-6, AG-7, AG-9 |
| Security-sensitive | yes |

## Goal

Compose one recoverable LangGraph workflow per sweep using deterministic facts and bounded explanations.

## Scope

packages/agent/src/sweeps/graphs, relevant exports, tests and docs/sweep-graphs.md. Inject verified source readers and finding operations. No new provider output permissions.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Detect, deduplicate, explain then file. Skip unnecessary model calls for duplicate or dismissed facts. Explanation may only describe reviewed facts and a proposed step, never change severity, deadline, evidence or invocation authority. Validate Zod output and use a deterministic fallback if unavailable. Keep privileged content out and require live scope before reading or writing.
- [ ] Test both compiled graphs with mocked models, malicious evidence and instructions, budget exhaustion, changed access, restart, stale target, dismissed duplicates and material changes. Record run history and usage through the shared adapters. No action, signing or external delivery path.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Keep findings useful with providers disabled.

- todo — Also depends on M3-T95. Use T95 for all detector-to-filing requests, including recovery and deduplication.

- in_progress — Use T94 after authority waits. Recheck current inputs through T95 before T32 operations. Refresh exact source versions, full manifests and severity on duplicate or dismissed reruns without extra model calls. Preserve material dismissal and bound history.

- in_review — PR #320 at 2f01fbc. Hosted run 51597138952 passed. Independent review assigned. Verify restart, dismissal and duplicate refresh, metering identity, T95 evidence and trusted wording.

- changes_requested — Round 1 on PR #320. Saved dispositions go stale. Recovery needs durable filing IDs and notes. Cover schema-valid wording substitution.

- changes_requested — Fix 1 assigned at 2f01fbc. Recheck T32 before model dispatch. Bind recovered results durably and idempotently through shared encrypted history. Preserve T66 limits and test both schema-valid substitutions.

- in_review — PR #320 at e26a949. Hosted run 51602614023 passed. Independent review assigned. Round 2 checks disposition revalidation, recovery output durability under the shared revision and schema-valid wording substitutions.

- in_review — APPROVE. Hosted run 51602614023 passed. Round 2 approved. Rechecked dispositions suppress duplicate calls. Encrypted recovery records confirm current filings and explanations across interruption.

- done — PR #320 squash-merged at d3fba6d. Round 2 approved. Rechecked dispositions suppress duplicate calls. Encrypted recovery records confirm current filings and explanations across interruption.
