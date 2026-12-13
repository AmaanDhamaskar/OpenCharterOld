# M1-T03 Company profile and shared directory schemas

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T03-record-domain |
| Base | milestone/M1 |
| Depends on | none |
| Requirements | REC-1, REC-2, REC-6 |
| Security-sensitive | no |

## Goal

Define strict shared domain validation for an entity profile, people, organizations and role history.

## Scope

packages/core record modules, tests and its barrel. Do not change app routes, other public roles, SQL, equity formats or cryptography.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Model jurisdiction, civil formation date, registered agent, charter and bylaws document-version references, normalized names, people and firms, and dated director and officer roles. Use existing company identity. Keep a distinct schema for editable fields so clients cannot assign company or actor. Limit unnecessary personal data.
- [ ] Use strict Zod schemas for persisted and input boundaries, validate UUIDs, real calendar dates, start/end ordering, empty strings, length and unknown fields. Provide representative tests including invalid and leap dates.
- [ ] Only reference equity data by authoritative OCF IDs. No share arithmetic or alternate equity storage. Document the exported types and conventions for SQL and UI consumers.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Ready for assignment.

- in_progress — Executor assigned the core public API for company profile and directory validation.

- in_review — PR #23 at 2694a98. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49041707381 passed. The reviewer passed 332 unit tests and verified the strict record schemas.

- done — PR #23 squash-merged. Use the approved schemas and event conventions for T10.
