# M4-T109 Check the signing deployment against both supported hosting options

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T109-signing-deployment-compatibility |
| Base | milestone/M4 |
| Depends on | T64, T87, T88, T102 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-5, SIG-6, SIG-7, SIG-9, ADM-2, ADM-3 |
| Security-sensitive | yes |

## Goal

Resolve deployment constraints early enough to exercise a working signing flow on the documented self-hosted stack and provide a credible hosted path.

## Scope

Documentation only. docs/signing-deployment.md, docs/ARCHITECTURE.md deployment section and proposed decision 0072. Check primary sources and T102's isolated results. Also clarify the opening of docs/signing-role-qualification.md to distinguish the Supabase inventory from the disposable PostgreSQL proof. No external deployment, settings, commands that change a live host, credentials, new runtime code or new grants.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Map the actual deployment and process boundaries for Compose and Vercel with hosted Supabase and a worker. Reconcile T64's additional control identity with T88. Check routing, origin and IP provenance, mTLS, direct primary connectivity, network isolation, CPU and memory limits, timeout and body caps in both directions, installer privileges, effective PUBLIC and Auth privileges, T87 logging settings, effective Auth profile and member session deadlines, guest transaction timeouts, independent transition journal and cross-company key reservations, secret custody, rollback and service availability. Cite current primary sources for provider limits and configuration options. Mark unverified controls explicitly.
- [ ] Trace a maximum-size review, download, one guest session and issuer job through each path. Resolve the web request limit without exposing the worker, granting public storage or releasing any bytes before a committed audit. Preserve the T88 and T64 roles, exact grant, identity and transaction boundaries. Record any needed architecture changes or independently testable implementation prerequisites. Provide a feasible deployment path for each verified case. For each unsupported case give the concrete dependency and safe disabled behavior.
- [ ] List the checks for the M4 end-to-end demo and M9 clean deployment walkthrough. Separate what the isolated runner demonstrates from what needs a deployed operator check. Verify every local link. No migration or activation instructions that weaken existing product safeguards.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify hosting and routing limits before wiring the web broker to signing services.

- todo — Check the hosting options against the exact member policy, guest timing and issuer custody requirements.

- todo — Address the T102 documentation note and qualify the effective privileges, including PUBLIC TEMP and routine execution.

- in_progress — Check both supported hosting profiles and record the compatible deployment boundary for signing.

- in_review — PR #495 at e920453. Hosted run 52180100063 passed. Independent review assigned. Review the same-origin ingress, effective hosting limits and deployment gates. No hosted deployment is qualified.

- changes_requested — Round 1 on PR #495. Correct the default, beta and streaming Vercel limits and preserve the T64 journal acknowledgment under lock.

- changes_requested — Fix 1 assigned at e920453. Fix 1. Resolve both blockers and account for the complete Vault upload request in the maximum-source test.

- in_review — PR #495 at cc4c9e4. Hosted run 52184205373 passed. Independent review assigned. Round 2 covers the Vercel upload and response limits, maximum Vault request and T64 transition timing.

- in_review — APPROVE. Hosted run 52184205373 passed. Round 2 approved. Use the same-origin broker before Vercel and require separate operator qualification. The 20 MiB request beta cannot cover 25 MiB.

- done — PR #495 squash-merged at 81feeb4. Round 2 approved. Use the same-origin broker before Vercel and require separate operator qualification. The 20 MiB request beta cannot cover 25 MiB.
