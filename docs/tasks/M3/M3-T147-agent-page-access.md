# M3-T147 Protect Agent history and findings page reads

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T147-agent-page-access |
| Base | milestone/M3 |
| Depends on | T140, T142, T143, T144, T145 |
| Requirements | AG-1, AG-4, AG-9, ROLE-4, ROLE-5, EQ-9 |
| Security-sensitive | yes |

## Goal

Resolve finding 2 from [security audit round 3](../../reviews/M3-security.md) at the dedicated history page, findings inbox and Equity finding source, from initial session to final evidence page.

## Scope

apps/web/app/(workspace)/agent-history/page.tsx, (workspace)/[workspace]/findings routes, related server-only Agent membership helpers in apps/web/lib/agent, apps/web/lib/equity/ledger-read.ts and narrow server-only session binding as required, focused tests and docs/agent-page-access.md. Exclude shared workspace layout and proxy, general auth behavior, worker, schema and arithmetic.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Ensure the route-specific Auth and membership reads use the verified Agent transport with guard and deadline. Preserve anonymous, guest, redirect, feature flag and role behavior. For the private Equity source action, bind the protected transport server-side per call, including all session, ledger, posted evidence and subsequent checks. Keep original company and user scoping and private-view controls. Never serialize credentials or transport functions in action state, results or client props.
- [ ] Exercise all three page entry points and the private source action with synthetic sessions. Unsafe TLS settings or diagnostics must block credentialed requests before dispatch, including later pages after a wait. Check safe controls, tenant and role denials, no partial results, and independent standalone Equity reads. Document coverage and any shared dependencies.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Web fix for audit 3 finding 2 including the related findings list.

- in_progress — Guard the dedicated web routes and private finding evidence action. Cover history, the findings inbox and its source.

- in_progress — PR #392 at [7111638](https://github.com/AmaanDhamaskar/OpenCharterOld/commit/7111638beda73324e82b6d72f16530c9d22908e1) flagged a synthetic header in the page membership test. The literal is only the encoded algorithm description, with fictional claims and a placeholder signature. Both branches hit the full-history scan. The executor will amend its sole commit from 7fb42c1 under an exact head lease, preserving the work and generating the fixture from a plain object instead. Keep the scanner unchanged. Verify the replacement and rerun checks.

- in_progress — PR #392 amended only the synthetic fixture at 663c28e. Compared every file to 7111638. Unchanged scanner passed full history in run 51893890620. Workspace verification continues.

- in_review — PR #392 at 2854c08. Hosted run 51894099346 passed. Independent review assigned. Verify Agent page membership and posted Equity evidence, including the corrected company-change fixture. T148 covers the shared proxy and layout.

- in_review — APPROVE. Hosted run 51894099346 passed. Round 1 approved. Verified Auth and membership for history and findings, with fresh protection for every page of posted Equity evidence.

- done — PR #392 squash-merged at f937fb5. Round 1 approved. Verified Auth and membership for history and findings, with fresh protection for every page of posted Equity evidence.
