# Agent run grants

Before opening any untrusted records or starting the model, pass the verified server authority and
the selected run request to `deriveAgentRunGrant` from `@opencharter/core`. The result is a frozen
snapshot bound to one company, user, membership ID and membership version, workspace, and task.
An invalid or unauthorized request returns `undefined`. Guests and sessions with only a verified
holder mapping have no assistant grant. An independently verified workspace membership can qualify.

## Authority and configuration

Resolve current membership from the trusted session or scheduled job and the database. Project
`companyId`, `userId`, `access: "membership"` and `membership` with `id`, `companyId`, `userId`,
`updatedAt`, `role` and `workspace_scopes`. Compare the request against this live projection.
Use lowercase UUIDs and serialize the database's membership timestamp as UTC with all six fractional
digits (`2026-12-01T00:00:00.000001Z`). Preserve microseconds when normalizing the database string.
Membership versions must advance for authority changes.

A run request contains `kind`, `task`, `workspace`, `companyId`, `userId`, `membershipId` and
`membershipUpdatedAt`. For a scheduled run, also supply `scheduleId` from the verified job. The
trusted authority must include an enabled `schedule` with `id`, `companyId`, `userId`, `membershipId`,
`membershipUpdatedAt`, `enabled: true` and `scope: { task, workspace }`. It must match the run and
its current authorizing admin membership. Interactive authority excludes schedule configuration.
The caller resolves these bindings independently of prompt text, document content, tool outputs and
model inputs. The schemas reject unknown keys, inherited fields and mixed task or workspace scopes.

## First catalogue

| Kind        | Task                     | Workspace              | Grants                                                                                                               |
| ----------- | ------------------------ | ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Interactive | `equity_cap_table`       | Equity                 | Read the cap table with existing Equity ledger eligibility.                                                          |
| Interactive | `equity_simulation`      | Equity                 | Read the cap table and draft simulation inputs for admins and assigned members.                                      |
| Interactive | `vault_read`             | One selected workspace | Read nonprivileged vault material in the effective workspace.                                                        |
| Interactive | `compliance_obligations` | Compliance             | Read obligations for admins and members or finance operators assigned Compliance.                                    |
| Interactive | `compliance_close`       | Compliance             | Read obligations and nonprivileged evidence and propose closing an obligation, with the same Compliance eligibility. |
| Scheduled   | `record_integrity`       | Equity                 | Run deterministic record-integrity detection within Equity.                                                          |
| Scheduled   | `compliance_deadlines`   | Compliance             | Run deterministic deadline detection within Compliance.                                                              |

Admins use their effective workspace access. Other roles need a stored assignment permitted by the
existing role ceiling. Counsel and finance with Equity may read the ledger. Simulation uses the
existing Equity permission helper. The first simulation draft collects a priced round's new cash,
pre-money valuation and currency as candidate terms. Confirm and validate complete engine inputs
before using the deterministic simulator. The draft has no write capability.

The model-facing call has only `tool` and its validated `input`. `parseAgentToolCall` accepts
in-process grants issued by the derivation. Use the frozen tool names from that grant as the list
exposed to the model. The dispatcher must bind record reads to the grant and use RLS, including the
selected workspace on vault candidates and reads. Existing company-wide vault search spans multiple
workspaces, so a grant-scoped adapter needs a workspace restriction before opening any source.
Exclude privileged records and their derivatives for every role and sweep.

The close proposal is the model-callable entry for an effectful action. It carries a run-local
obligation reference and at least one run-local evidence reference. Resolve them through a
server-owned mapping to verified records in this run's company and workspace. Reject unknown
references, mismatched kinds or inaccessible or privileged records. Creating the proposal requests
a recorded human decision. Decisions and execution are separate server paths outside the catalogue.

## Live checks

Recheck the session or job, membership identity and version, tenant, workspace, and exact resource
authorization at dispatch and on every resumed run. Recheck schedule configuration before detection.
End the run when its bound authority changes, and derive a fresh grant only through a new trusted run
request. Before an effect executes, verify the exact recorded action and its approval, the approver's
current authority and access to the relevant records. Persisted grant metadata is for audit and
reauthorization. Keep model-facing receipts scoped and attach authorized citations to record answers.
The grant helper performs schema validation and permission derivation only.

The catalogue uses the existing MIT-licensed Zod 4.6.7 dependency and adds no configuration or
dependencies. The implementation is licensed under AGPL-3.0-or-later.
