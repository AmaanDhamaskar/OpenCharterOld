# M3-T01 Pin LangGraph and the LangChain chat interface

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T01-agent-runtime |
| Base | milestone/M3 |
| Depends on | none |
| Requirements | AG-1, AG-7, INT-7 |
| Security-sensitive | yes |

## Goal

Create a Node-only TypeScript agent workspace with a minimal, verified runtime and frozen dependency graph.

## Scope

packages/agent package manifest, project configuration, a minimal internal test of an offline graph with a fake chat model, pnpm-lock.yaml and docs/decisions/0019-agent-runtime.md. No provider integrations, production tools, graph features, tracing or worker wiring.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Check stable versions against official releases and decision 0002. Pin compatible @langchain/langgraph, @langchain/core and the needed existing workspace tooling and Zod. Include existing workspace links to core and equity if needed for the planned skills. Use AGPL-3.0-or-later metadata. Verify supported Node 24 execution, typecheck and offline behavior. Review transitive licences, report unusual terms and disable any implicit tracing or network use.
- [ ] Exercise a compiled graph with mocked chat, deterministic output and a failure test. Verify the persisted lockfile using the normal frozen install and all required checks. No permanent workflow changes. A temporary read-only diagnostic on this PR may resolve only public dependency metadata with pinned pnpm, ignore scripts and no secrets, then be removed before review. Restrict output to the public registry versions and lockfile changes. Preserve all normal checks and never publish code or configuration externally.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Start the runtime without granting any tools or connecting a live provider.

- in_progress — Assigned offline runtime and frozen dependency verification. Keep PR diagnostics read-only and remove any temporary workflow before review.

- in_review — PR #246 at bcb5218. Hosted run 49650402614 passed. Independent review assigned. Verify offline execution, frozen graph, licences and tracing defaults.

- in_review — APPROVE. Hosted run 49650402614 passed. Round 1 approved. Verified frozen LangGraph 1.8.1 and LangChain Core 1.5.5, MIT dependency terms and offline graph tests.

- done — PR #246 squash-merged at 8e7a2fa. Round 1 approved. Verified frozen LangGraph 1.8.1 and LangChain Core 1.5.5, MIT dependency terms and offline graph tests.
