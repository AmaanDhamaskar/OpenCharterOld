# M1-T06 Authorize and audit sensitive content reads

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T06-vault-reads |
| Base | milestone/M1 |
| Depends on | T05 |
| Requirements | REC-3, REC-4, REC-6, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Ensure the worker can read an exact version only after rechecking authority and recording the access.

## Scope

Next SQL migration, SQL tests and docs/vault-storage.md. No new key material or schema changes outside vault access.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Provide worker-only tenant, actor, document and version scoped read RPCs for authorized downloads and viewing. Distinguish explicitly permitted retrieval purposes. Ensure no body can be retrieved through user-facing grants and that the access audit and retrieval are atomic. Do not expose wrapped keys outside the worker.
- [ ] Record actor, resource and version without sensitive material. Test denials, revoked roles, cross-company, privilege and audit integrity. Verify metadata browsing under the same visibility rules and no unscoped enumeration.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T05.

- in_progress — Executor assigned the only active migration. Check authority before sensitive reads and audit atomically. Preserve the worker-only RPC boundary.

- in_review — PR #34 at 1e588bd. Fresh review assigned for access, audit integrity and revocation of service-role grants. Orchestrator reran all seven SQL suites with rollback.

- in_review — APPROVE. Hosted run 49053262282 passed. Four migrations and seven SQL suites passed with rollback confirmed, independently run by the executor, reviewer and orchestrator.

- done — PR #34 squash-merged. Sensitive retrieval and its audit insert are atomic. The worker can no longer enumerate or insert audit records directly.
