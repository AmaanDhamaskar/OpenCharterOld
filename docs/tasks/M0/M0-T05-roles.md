# M0-T05 Role and workspace domain model

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T05-roles |
| Base | milestone/M0 |
| Depends on | T01 for integrated checks |
| Requirements | ROLE-1, ROLE-2, ROLE-3, ROLE-4, ADM-2 |
| Security-sensitive | yes |

## Goal and acceptance criteria

Match the T03 scope vocabulary: record, equity, legal, compliance, governance, fundraising. Reserve privileged content for counsel and admin. Strict Zod boundary schemas for roles, workspace scopes, invitation lifecycle and validated role views. Test all six roles including guests, privilege exclusions, expiry and revocation. Keep database policies authoritative. Cover valid and invalid inputs, paired workspace defaults and narrowing.

## Scope and permitted files

packages/core and only its workspace manifest/lockfile integration. Stay within this scope. Follow AGENTS.md and the cited product requirements.

## Verification

Run lint, typecheck and unit tests. Run database or browser tests for affected paths. Record any bootstrap dependency explicitly and repeat all checks with the integrated workspace before merge. Follow docs/SECURITY.md section 5 on sensitive tasks.

## Log

See [build status](../STATUS.md) and the task review for lifecycle evidence.

- in_progress — Independent domain code can proceed. T01 required for integrated checks.

- in_review — PR opened. Review includes frozen lockfile after T01.

- done — PR #3 squash-merged after approval and frozen integration checks.
