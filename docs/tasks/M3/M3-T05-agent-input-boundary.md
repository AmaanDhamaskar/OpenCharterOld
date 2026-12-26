# M3-T05 Separate untrusted data from instructions and tool authority

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T05-agent-input-boundary |
| Base | milestone/M3 |
| Depends on | T02, T12 |
| Requirements | AG-1, AG-2, AG-6, AG-8, ROLE-4 |
| Security-sensitive | yes |

## Goal

Represent untrusted data separately from the server's fixed instructions, permissions and evidence references before constructing any model messages.

## Scope

Internal packages/agent/src/boundary modules and docs/agent-inputs.md. Pure TypeScript without provider or graph imports. No manifest changes. Use the approved core contract.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] The runtime uses workspace imports. Wait for the core link in T12. Limit model intents to reads and drafts. A closure proposal requires deliberate user selection in T29.
- [ ] Strictly bound and label user content, email, uploads, web and MCP data, vault excerpts and tool results. Emit inert data messages with server-owned roles, fixed instructions and opaque local source handles. Preserve original order, quoting and Unicode without parsing alleged instructions. Withhold secrets, sealed or privileged sources and mismatched tenant or workspace sources.
- [ ] Validate structured output against an allowlist of read or draft intents. Treat output as untrusted, reject unknown fields, injected handles, control messages, identity fields, scopes, resource IDs or approval decisions. Test malicious and nested data, conflicting templates, truncation, object mutation, direct effects, role impersonation and missing evidence. Keep the permission snapshot fixed throughout.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Enforce a structural boundary before model calls.

- todo — The runtime uses workspace imports. Wait for the core link in T12. Limit model intents to reads and drafts. A closure proposal requires deliberate user selection in T29.

- in_progress — Build the internal untrusted input and structured intent boundary using the approved core grant catalogue. No public export changes.

- in_review — PR #259 at 9517101. Hosted run 49677959181 passed. Independent review assigned. Review immutable grants, untrusted input isolation, output validation and evidence handles.

- in_review — APPROVE. Hosted run 49677959181 passed. Round 1 approved. Verified fixed instructions, grants, evidence handles and scoped read and draft outputs. Trusted adapters must authorize and classify projections.

- done — PR #259 squash-merged at 97c0ba1. Round 1 approved. Verified fixed instructions, grants, evidence handles and scoped read and draft outputs. Trusted adapters must authorize and classify projections.
