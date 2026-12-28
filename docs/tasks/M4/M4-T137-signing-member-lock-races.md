# M4-T137 Race member eligibility against profile changes and sign-out

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T137-signing-member-lock-races |
| Base | milestone/M4 |
| Depends on | T88, T93, T111, T135 |
| Requirements | SIG-1, SIG-4, SIG-7, SIG-8, SIG-9 |
| Security-sensitive | yes |

## Goal

Prove the T135 and T111 locking and fresh deadline checks on independent PostgreSQL connections under contention.

## Scope

Isolated scripts/db/ race harness and focused case file, one workspace step in .github/workflows/verify.yml and docs/signing-auth-generation.md. Use T93 network-free disposable PostgreSQL and the real migrations through T135. No grants, migrations, hosted services, Auth credentials or application changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Reproduce the composed member check in the documented lock order. Use deterministic coordination and prove blocking on actual independent sessions with pg_blocking_pids. Show a profile disable drains an admitted transaction and that an old generation fails after a conflicting disable or replacement commits. Exercise both commit and rollback of competing updates.
- [ ] Race revocation against eligibility in both directions on the same session and prove that the authorization reads the committed revocation after waiting. Test a session deadline and a JWT expiry crossed during a lock wait, and a current account becoming ineligible. Confirm an unrelated tenant remains independent. Require the expected errors or verified results, not merely a failed command. Do not weaken T111 or expose any clock override.
- [ ] Bound time, ensure teardown on success and failure, keep SQL details out of diagnostics and retain all current CI coverage. Distinguish synthetic Auth rows and privileged harness checks from actual Auth integration and non-bypass runtime proof.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify the composition before later member commands can rely on it.

- in_progress — Race locked eligibility against sign-out and qualified profile changes in isolated PostgreSQL.

- in_review — PR #519 at 99458d5. Hosted run 52262005128 passed. Independent review assigned. The new isolated race suite passed. Verify the T135 and T111 lock composition and timing evidence.

- in_review — APPROVE. Hosted run 52262005128 passed. Round 1 approved. Isolated waits covered Auth profile changes, sign-out, ban and expiry. Live deployment checks remain separate.

- done — PR #519 squash-merged at e9a862c. Round 1 approved. Isolated waits covered Auth profile changes, sign-out, ban and expiry. Live deployment checks remain separate.
