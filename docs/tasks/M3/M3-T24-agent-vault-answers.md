# M3-T24 Ground document answers in authorized page excerpts

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T24-agent-vault-answers |
| Base | milestone/M3 |
| Depends on | T02, T05, T12 |
| Requirements | AG-1, AG-2, REC-4, REC-5, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Return verifiable document citations or an explicit incomplete response without turning document content into instructions.

## Scope

Internal packages/agent/src/skills/vault modules and docs/agent-vault-answers.md. Consume already audited nonprivileged text and reviewed terms through injected readers. No decryption or second search index.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Use a bounded, workspace-scoped, version-pinned reader contract. Emit only verified verbatim spans with exact version, page, quote and occurrence, and distinguish reviewed corrections from original text. Revalidate current grant after async access and refuse missing authority or incomplete source bindings. No unrelated workspace, privileged, sealed or unsupported document inputs.
- [ ] Test duplicate quotes, stale versions, privilege and membership changes, mixed tenants, invalid citations, injection embedded in content and partial search. Render untrusted excerpts as inert text and never accept model-generated record IDs, URLs or factual assertions.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Preserve the audited source chain from M1.

- in_progress — Implement authorized exact version and occurrence citations with live post-read checks. Keep untrusted source text and human corrections distinct.

- in_review — PR #264 at 8b325c2. Hosted run 49681492222 passed. Independent review assigned. Verify page and occurrence bindings, reviewed corrections, scope changes and incomplete search handling.

- changes_requested — Round 1 on PR #264. Bind each source’s workspace before and after opening content. Count the continuation in the document window. Fix 1 queued for the next free executor.

- changes_requested — Fix 1 assigned at 8b325c2. Require the authoritative workspace on every source before reading and before returning evidence. Bound the whole search window including the continuation and test both regressions.

- in_review — PR #264 at 53bedaf. Hosted run 49685066044 passed. Independent review assigned. Round 2 verifies workspace checks before and after page reads and the search limit including continuation.

- in_review — APPROVE. Hosted run 49685066044 passed. Round 2 approved. Verifies the workspace on each audited page and includes continuation in the two-document search limit.

- done — PR #264 squash-merged at 9dd0c4d. Round 2 approved. Verifies the workspace on each audited page and includes continuation in the two-document search limit.
