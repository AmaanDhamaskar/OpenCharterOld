# M2-T58 Prevent repeated membership versions after edits or reinstatement

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T58-grant-version |
| Base | milestone/M2 |
| Depends on | T48 |
| Requirements | ROLE-3, ROLE-5, EQ-1, EQ-2, EQ-9, EQ-11 |
| Security-sensitive | yes |

## Goal

Close M2-T25 round 3 at the source. Database clients and approval records identify one exact grant by its membership id and unrounded updated_at value. Guarantee this identity cannot recur across committed grant changes, including removal and restoration.

## Scope

One forward migration after T48, SQL tests, directly related disposable race tests and docs/membership-versions.md. Preserve API and authorization, RLS, audit and existing migration history. Do not modify the read adapter or approval functions.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Enforce a strictly advancing finite database version per membership even if time repeats or goes backwards. Prevent reuse of a deleted membership identity with the old timestamp, including privileged service inserts and concurrent replacement. Cover existing grants and relevant historical identities. A private durable record of used ids with monotonic updates is one option. Fail closed without expanding privileges. Preserve existing caller-visible timestamp precision and public contracts.
- [ ] Demonstrate repeated statement times, edit and revert in one statement context, removal and attempted same-id replacement with original timestamp, a valid re-invite, stale proposal and decision checks, role denials, concurrent changes and audit evidence. Run all SQL suites and explain the transaction and migration guarantees. Preserve isolation and never reset a persistent project.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T48 to finish the preceding migration. Resolves the access race in T25 round 3 across all exact-grant comparisons.

- in_progress — Sole migration executor assigned non-repeating grant identity. Cover revoke, same-ID replacement, simultaneous edits and stale decisions, preserving RLS and audit.

- in_review — PR #123 at d42f53d. Fresh independent review assigned.

- in_review — PR #123 at d42f53d. Hosted run 49287445222 failed twice during startup. Reproduced SQLSTATE 25P01 on a fresh isolated stack at migration 02200. Top-level LOCK TABLE requires an explicit transaction. Await round 1 verdict and retain atomicity in the fix.

- changes_requested — Round 1 confirmed failed installation and a stale equal-version approval after pre-migration reinstatement. Fix 1 queued. Require a fresh Supabase start and invalidate legacy matches without verifiable continuity.

- changes_requested — Fix 1 assigned. Install the full change atomically without an external transaction. Advance grants past any legacy journal identities with uncertain continuity. Add equal-version upgrade tests and a fresh isolated CLI check.

- in_review — PR #123 at 5ef11b2. Fix 1 invalidates legacy bindings at cutover. All 22 migrations now apply at fresh startup. Independent second review assigned.

- in_review — Round 2 still running. CI 49292349380 now passes migrations. Auth browser fixture at auth.spec.ts line 550 tries to change existing membership identities. Extend test scope to seed stable IDs on creation and rerun this browser path. Keep production safeguards intact.

- changes_requested — Round 2 blocked. Unjournaled legacy grant versions can recur, and the access pagination fixture mutates membership IDs.

- changes_requested — Fix 2 assigned. Rotate uncertain legacy grant IDs atomically and preserve the audit trail and obsolete IDs. Test stale access forms. Assign deterministic fixture IDs on insert and rerun authenticated browser coverage.

- in_review — PR #123 at ad2017c. Fix 2 rotates legacy IDs with linked audit history and seeds stable IDs for pagination. Local authenticated browser, race and fresh startup checks passed. Independent third review assigned.

- in_review — APPROVE. Hosted run 49297423479 passed. All 62 authenticated browser tests and all 19 SQL suites passed. Independently ran the three concurrency suites with T61 and T58 together.

- done — PR #123 squash-merged. Grant ID rotation approved after two fixes. Cutover invalidates stale forms, proposals and decisions and preserves permissions and audit history.
