# M3-T118 Open exact assistant citations under current workspace access

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T118-assistant-source |
| Base | milestone/M3 |
| Depends on | T79, T86, T115 |
| Requirements | AG-1, AG-2, AG-5, ROLE-3 |
| Security-sensitive | yes |

## Goal

Let a user open a cited record from a T86 result and see the exact source under fresh authority.

## Scope

Standalone assistant source component and supporting server code in apps/web/components/agent/source and apps/web/lib/agent/source, tests and docs/assistant-source.md. Use existing domain readers and destinations where possible. No shell, transport changes to T41, new grants or mutations.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Accept only validated T86 typed locators in the original workspace context. Reauthorize on the server against the session, company, exact live grant and permitted source before displaying anything. Verify the exact ledger revision, cutoff and posting row, obligation revision, document/version or valid UTF-16 page span as applicable. Reuse existing audited Vault access and T115 current-only reads. Keep private inputs out of links and logs. No URL or authority from result text.
- [ ] Give T43 an accessible way to inspect the source and return to the panel. Test each kind with valid and mismatched records, revoked access, cross-company attempts and stale responses after context changes. Cover keyboard focus, hostile labels and unavailable evidence. T43 exercises the integrated real-worker walkthrough.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The T86 locators include a precise ledger line and UTF-16 range. Existing dashboard links alone cannot identify a posting line. Separate authorization and source display from T43 navigation and browser integration.

- in_progress — Open all four T86 citation types through fresh server authorization. Provide T43 a standalone, accessible source view and verify exact targets and stale access.

- in_review — PR #344 at 0a7a0b8. Hosted run 51678358376 passed. Independent review assigned. Round 1 checks current authorization and each T86 locator. T119 supplies the server handoff for T43 using a fresh bearer matching the original digest.

- changes_requested — Round 1 on PR #344. Read the exact original run under database session authority before and after each source lookup.

- changes_requested — Fix 1 assigned at 0a7a0b8. Reuse T82 read-only run verification without registering a new run. Scoped extraction from apps/web/lib/agent/run allowed. Test initial and mid-read expiry under an unchanged bearer. Document the T119 digest-only handoff.

- in_review — PR #344 at 46a08df. Hosted run 51681621374 passed. Independent review assigned. Round 2 checks database session cutoff, exact run identity and release state before and after source access.

- in_review — APPROVE. Hosted run 51681621374 passed. Round 2 approved. All four citation types require the released run, live database session and exact grant before and after lookup.

- done — PR #344 squash-merged at d28f5e5. Round 2 approved. All four citation types require the released run, live database session and exact grant before and after lookup.
