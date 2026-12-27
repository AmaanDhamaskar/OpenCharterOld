# M4-T87 Define data-free SQL failure handling for private signing writes

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T87-signing-sql-diagnostics |
| Base | milestone/M4 |
| Depends on | T04, T09, T10, T34, T35, T36, T43, T51, T65, T71 |
| Requirements | SIG-2, SIG-4, SIG-5, SIG-7 |
| Security-sensitive | yes |

## Goal

Apply the M4-T71 logging finding to the full private signing path before exposing a privileged writer.

## Scope

Documentation and isolated synthetic tests in supabase/tests/ only. Add docs/signing-sql-privacy.md and proposed decision 0058. Read docs/SECURITY.md and the prior signing migrations. No migration or role changes, privileged production access, real data, raw logs or remote operations.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Inventory private signing and consent inputs including key wrappers, contacts, verifiers, digests, event and address evidence and artifacts. Trace rejected inserts, changes and duplicate or crossed references. Identify every route where native SQL errors could include protected values or a rejected row. Check existing triggers and RPC diagnostics independently.
- [ ] Define one enforceable write boundary before activation. Cover parameter binding, driver and PostgreSQL logging controls, errors before function entry, constraint and trigger errors, deferred checks, fixed responses, safe retry behavior and role access. Document actual limitations and specific follow-up changes. Keep tenant locks, all history constraints and RLS intact.
- [ ] Use rollback-isolated synthetic fixtures and catch exceptions internally. Demonstrate the relevant diagnostic behavior without emitting error text or supplied values. Exercise the T71 control. Avoid dependence on server log access, changing database settings, or preserving unsafe behavior as a passing condition. Identify regression tests for subsequent fixes.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check every earlier signing projection for T71-style disclosure before connecting a writer.

- in_progress — Inventory private signing SQL diagnostics and exercise isolated synthetic failure controls before service access.

- in_review — PR #480 at 9c89f1c. Hosted run 52131933551 passed. Independent review assigned. Eight native rejections carried synthetic values. Review the fixed failure boundary and role and logging prerequisites.

- in_review — APPROVE. Hosted run 52131933551 passed. Round 1 approved. Eight native rejections and four fixed-message controls tested. Require driver, session, diagnostic and receipt qualification before writer access.

- done — PR #480 squash-merged at 40458e8. Round 1 approved. Eight native rejections and four fixed-message controls tested. Require driver, session, diagnostic and receipt qualification before writer access.
