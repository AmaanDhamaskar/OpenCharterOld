# Equity access

`getEquityPermissions(assignment)` from `@opencharter/core` accepts the `role` and
`workspace_scopes` fields from the current authenticated user's membership in the target company.
Pass those two fields or pass `null` when the membership is absent. The helper returns an
`EquityPermissions` object with a boolean for each action. It validates the role, scope list and
role-specific scope limits. Invalid assignments and guests receive six `false` values.

| Role and effective scope | Read ledger | Propose ledger changes | Approve ledger changes | Simulate | Manage private scenarios | Approve a scenario share |
| --- | --- | --- | --- | --- | --- | --- |
| Admin with a valid membership | Yes | Yes | Yes | Yes | Yes | Yes |
| Member assigned Equity | Yes | Yes | No | Yes | Yes | No |
| Counsel or finance assigned Equity | Yes | No | No | No | No | No |
| All other assignments | No | No | No | No | No | No |

Admins have effective Equity scope by default, including when their stored scope list is empty.
For other roles, access depends on the current stored scopes. Recompute after any membership or
scope change. Scenario management applies to the actor's own private scenarios. Stakeholder access
requires a separately verified holder mapping and a projection limited to that holder.

The helper projects role eligibility for web and worker callers. It grants no database access,
writes no state and records no approval. Resolve membership on the server for the authenticated actor
and target company. Treat client-supplied assignments and permission flags as untrusted. Enforce
current server authorization and RLS for the requested record, and verify the scenario owner for
private operations.

## Direct ledger reads

After migration `20261201002700_equity_ledger_session.sql`, reads of the OCF projection require
the `authenticated` database role, a signed-in Supabase Auth subject, and a current membership with
effective Equity scope in the row's company.

The read projection exposes `company_id`, `id`, `ledger_revision`, `source`, `position`,
`object_type`, `ocf_id` and `payload`. SQL `anon` and `service_role` have no direct read access.
Direct writes are denied. This policy uses the existing PostgreSQL 17 runtime.

## Authenticated Equity RPCs

Migration `20261201002800_equity_rpc_session.sql` applies the direct ledger session check to pending
and exact proposal reads, decision recording and recovery, transaction-evidence reads, export
authorization, holder mapping reads and decisions, and access to protected holder audit entries.
Each accepts a signed-in subject with a JSON boolean `is_anonymous: false` or with the flag omitted
for legacy sessions. Boolean `true`, JSON null, strings, numbers, arrays and objects are denied even
when the subject has a matching grant. Holder mapping and audit access still require the applicable
verified Auth user and current membership checks.

Keep anonymous sign-ins disabled in Supabase Auth as required for
[membership enrollment](decisions/0006-membership-invitations.md#credential-ownership-at-enrollment).

## Ledger changes and scenario sharing

A ledger change requires recorded human approval and a fresh authority check before posting. Bind
the approval to the company, operation, immutable validated contents and expected ledger revision.
Sharing requires a recorded admin approval for the exact scenario snapshot and a fresh authority
check before sharing. Internal recipients require authentication and scope. Guest links follow the
single-resource safeguards. Simulation and private scenario operations have no ledger write path.
See [decision 0013](decisions/0013-equity-boundaries.md#who-may-do-what) and the
[security model](SECURITY.md#3-threats-and-required-controls).

The public API uses the existing Zod 4.6.7 dependency. There are no dependency, license or
configuration changes. The implementation is licensed under AGPL-3.0-or-later.
