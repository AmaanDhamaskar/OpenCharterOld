# M3-T149 Protect session refresh and membership for the approvals inbox

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T149-inbox-entry |
| Base | milestone/M3 |
| Depends on | T140, T147, T148 |
| Requirements | AG-4, AG-5, AG-6, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Resolve finding 1 from [security audit round 4](../../reviews/M3-security.md). Opening the shared company inbox can refresh credentials and load membership before approval actions run.

## Scope

The inbox branch of apps/web/app/(workspace)/[workspace]/page.tsx, apps/web/lib/agent/workspace-entry.ts, apps/web/proxy.ts as needed, focused tests and docs/agent-page-access.md. Preserve the shared layout contract. No changes to approvals, effects, other pages, worker or database.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the T148 verified transport for proxy Auth and token refresh, layout access and the inbox page's independent membership read before any approval is shown. Guard the entire inbox entry before the caller role is known. Include framework navigation, prefetches and action requests. Do not let a request marker authorize anyone. Respect existing redirects, company binding, role checks, feature availability and deadlines.
- [ ] Exercise actual proxy, layout and page with synthetic sessions. Replace the existing insecure inbox control with pre-dispatch refusal under disabled TLS verification and unsafe diagnostics, including after awaits. Verify cookie rotation and CSP, independent page checks, admin and non-admin rendering, company denials and ordinary non-inbox controls.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Resolve the approvals entry finding before the financing entry touches the same routing files.

- in_progress — Guard the approvals inbox at proxy, layout and page entry. Preserve all existing role and tenant restrictions.

- in_review — PR #394 at 6886391. Hosted run 51906737611 passed. Independent review assigned. Check the inbox route, session refresh, layout and independent page authorization under unsafe settings and role changes.

- in_review — APPROVE. Hosted run 51906737611 passed. Round 1 approved. The inbox verifies the session before role discovery. Layout and page check current membership independently.

- done — PR #394 squash-merged at 44c9505. Round 1 approved. The inbox verifies the session before role discovery. Layout and page check current membership independently.
