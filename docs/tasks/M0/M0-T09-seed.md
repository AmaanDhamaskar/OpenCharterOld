# M0-T09 Fictional demo company and role fixtures

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T09-seed |
| Base | milestone/M0 |
| Depends on | T03 for database integration, T07 for final auth walkthrough |
| Requirements | ADM-6, ROLE-1, ROLE-2, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal and acceptance criteria

The T03 tenant schema and Supabase Auth contract are available on the tenancy branch. Seed implementation can proceed independently of the T07 UI. Create repeatable opt-in local Lumen Labs seed with role-appropriate identities and guest resource fixture. Do not create a Supabase user for the guest. Never commit reusable passwords or keys. Test repeatability and role scoping with real DB. Document use and demonstrate pnpm db:seed.

## Scope and permitted files

supabase/seed*, scripts/db/seed*, seed tests and demo setup docs. Stay within this scope. Follow AGENTS.md and the cited product requirements.

## Verification

Run lint, typecheck and unit tests. Run database or browser tests for affected paths. Record any bootstrap dependency explicitly and repeat all checks with the integrated workspace before merge. Follow docs/SECURITY.md section 5 on sensitive tasks.

## Log

See [build status](../STATUS.md) and the task review for lifecycle evidence.

- in_progress — Executor dispatched for local-only seed using T03 schema. Verify auth walkthrough with T07.

- in_review — PR opened for local-only Lumen Labs seed. Fresh reviewer assigned.

- changes_requested — PR #8 round 1 found false success when the check SQL is missing. Fix executor assigned.

- in_review — PR #8 fix 329e564 rejects missing or incomplete SQL. Fresh review round 2 assigned.

- changes_requested — Round 2 found that valid but truncated check SQL can still pass. Final fix executor assigned to verify completion.

- in_review — PR #8 at 6b3e6da checks that the last assertion ran and the transaction rolled back. Fresh reviewer assigned for round 3.

- in_review — APPROVE round 3. All five seeded users reached exactly the expected navigation through local magic links. Local gateway query logging identified during T07 review, so suspend further magic-link runs pending isolation. T08 fixtures need a distinct company name.

- done — PR #8 squash-merged after round 3 approval. All five demo roles verified against the integrated local app. T08 owns the separate browser fixture name collision.
