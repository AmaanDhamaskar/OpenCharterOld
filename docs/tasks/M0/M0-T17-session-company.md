# M0-T17 Scope session membership queries to one company

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T17-session-company |
| Base | milestone/M0 |
| Depends on | T07 and T08 |
| Requirements | ROLE-1, ROLE-2, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

The M0 security audit and my inspection of the access administration page and invitation action confirmed that these paths list every membership of the signed-in user even when the company is known. Enforce SECURITY.md section 5 at the query boundary.

## Scope

May touch apps/web/lib/auth/session.ts, apps/web/lib/workspace/membership.ts, the access page and actions, directly relevant tests and database documentation. Add a new migration and tests under supabase for tenant discovery. Do not edit applied migrations, Auth settings or launcher scripts, UI components or the public role API.

## Acceptance criteria

- Resolve the default company for the verified user with a narrow authenticated no-argument RPC returning at most the first company ID in the existing deterministic order. Apply RLS as the caller and constrain by auth.uid(). No user-controlled actor ID or service credential. Restrict grants.
- Fetch membership and company details using both the verified user ID and the selected company ID. Protect the access page and invitation issuance at the data boundary, retaining the current-admin check and all existing RPC, logging and approval protections.
- Prove anonymous denial, empty discovery, scoped discovery for a user with two memberships, and that access and invitation checks cannot borrow administrator privileges from the other company. Include regression coverage verifying the company filter.
- Run frozen install, lint, typecheck, unit, database and browser checks against synthetic isolated data. Document the discovery boundary. Never expose secrets.

## Log

- in_progress — Executor assigned to the first M0 audit finding. Separate session company discovery from all membership detail queries. Own the next migration.

- in_review — PR #18. Fresh reviewer assigned after the executor passed 41 browser tests and isolated database checks including two-company authority separation.

- in_review — APPROVE. A fresh reviewer verified the authenticated-only discovery RPC and both filters on company reads. Hosted run 49035299559 passed.

- done — PR #18 squash-merged. Audit finding 1 is addressed. Recheck the anonymous EXECUTE privilege in the integrated milestone.
