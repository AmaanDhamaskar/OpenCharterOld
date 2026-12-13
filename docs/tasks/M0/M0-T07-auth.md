# M0-T07 Authenticated invitation and membership flow

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T07-auth |
| Base | milestone/M0 |
| Depends on | T01 and T05; T03 schema for integration |
| Requirements | ROLE-1, ROLE-3, ROLE-4, ROLE-5, ADM-2 |
| Security-sensitive | yes |

## Goal and acceptance criteria

T03's tenancy migration is frozen at 962493b and under independent review. Use a new migration for auth RPCs. Support Supabase magic-link/password sessions, admin invitation by email with scopes and revocation, replay/expiry rejection and audited role changes. Verify authority and recorded user approval at effect time, validate untrusted inputs, scope by company, use narrowly scoped RPCs. Test cross-company and unauthenticated denial, audit integrity and normal invitation flow.

## Scope and permitted files

apps/web authentication, auth routes, package integration, supabase migrations/tests for auth RPCs and targeted browser tests. Stay within this scope. Follow AGENTS.md and the cited product requirements.

## Verification

Run lint, typecheck and unit tests. Run database or browser tests for affected paths. Record any bootstrap dependency explicitly and repeat all checks with the integrated workspace before merge. Follow docs/SECURITY.md section 5 on sensitive tasks.

## Log

See [build status](../STATUS.md) and the task review for lifecycle evidence.

- in_progress — T01 and T05 merged. T03 schema frozen; executor owns next migration and authentication UI.

- in_progress — Reassigned after the 12 December Cloud replacement. Recover from the task contract and verify the real browser entry points against local Supabase.

- in_review — PR #10 at 7c50ba4. Both invitation and sign-in scenarios passed locally. Fresh reviewer assigned for access controls, audits and browser verification. Integrate the MIT-0 licence declaration with T10.

- changes_requested — PR #10 round 1. Fix root SMTP forwarding, protect local verification links from gateway logs and isolate the browser database and mailbox. Scope includes Turbo, local stack helpers, Playwright and setup docs. First fix executor assigned.

- in_review — PR #10 at b3a34b5. Fresh round 2 review assigned. Auth, smoke, role and gateway log checks passed. Two unrelated UI failures in the combined run require T13 and a toast focus check.

- changes_requested — Round 2 verified all prior fixes, 222 unit tests and all 38 browser scenarios. The sign-in and invitation pages lack the strict Content Security Policy required by SECURITY.md. Final fix executor assigned to add and test it.

- changes_requested — Final CSP fix under test. Building without Supabase settings and supplying them at server startup exposed a production sign-in failure. Keep PR #10 open for runtime verification in a disposable project. The seeded stack remains separate.

- in_review — PR #10 at c705523. Final independent review assigned after integrating the verified CSP, runtime configuration, MIT-0 declaration, merged browser command and T03 migration. Scoped Chromium checks passed in both modes.

- in_review — Hosted run 49026572814 passed all jobs on c705523. The integrated T07/T08 checkout passed 223 tests, RLS and seed verification. Independent development and production browser verification is in progress.

- changes_requested — Two fixes exhausted. I verified that Auth automatically confirms addresses and the RPC trusts that timestamp. Split mailbox verification into T15 on PR #10. Require independent approval on T15 and the combined T07 before merge.

- in_review — PR #10 now includes independently approved T15. A fresh reviewer is verifying the combined authentication diff, including the mailbox confirmation gate.

- in_review — APPROVE. Combined review verified the T15 fix, all 30 development browser checks and four production checks. Hosted run 49028822174 passed.

- done — PR #10 squash-merged after independent verification of the separately reviewed T15 fix. T16 will restrict local development ports.
