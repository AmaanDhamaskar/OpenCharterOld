# Manual deadline detection

The internal Compliance sweep evaluates existing [manual obligations](manual-obligations.md).
Each row represents a single recorded occurrence, including for recurring duties. An open row
can produce an approaching, due today or overdue finding tied to the exact obligation ID and
revision. The finding asks the designated reviewer to review the recorded deadline. M6 owns
jurisdictional rule evaluation and the generation of later occurrences.

## Inputs

Call `detectManualDeadlines` with `companyId` from the verified Compliance schedule and an
optional `targetObligationId` for a targeted run. Supply the current instant as an ISO date-time
with an explicit UTC designator or offset, the configured jurisdiction's named IANA `timeZone`
and an integer `leadDays` from 0 through 365. The detector uses the Gregorian civil date at
that instant in the configured zone. It compares civil days across offset changes and includes
the last day of the lead window. A zero-day window includes due today and overdue findings.

The caller supplies current, authorized `occurrences` through a narrow read adapter after
checking the live schedule and source access. Each projection carries `companyId`,
`obligationId`, `workspace`, `privileged`, `sourceType` and, for in-scope manual rows, `status`.
An eligible open projection also supplies the recorded `revision`, `dueOn`, `reviewerRole`,
`ruleReference`, `sourceCitation` and `lastReviewedOn`. The caller supplies the reviewer
role from its verified projection. The role is routing data and confers no permissions.

The detector filters by tenant, workspace, target, privilege, manual source and open status.
It validates and copies source text only for eligible open rows. Invalid configuration,
invalid eligible projections and conflicting snapshots fail with a generic error. Refresh
the authorized projection before retrying a conflicting snapshot.

## Findings

Findings sort by civil due date and then obligation ID. The stable fact key binds workspace,
company and occurrence. Its version binds the exact revision and civil due date. Repeated
identical projections yield one finding. Moving from approaching to due today to overdue
updates the state and severity while preserving the fact version. The overdue state has
high severity. Approaching and due today have medium severity.

The evidence is the exact manual occurrence and its stored source fields. The source is
labelled untrusted and remains plain text, including any citation URL or imperative wording.
Record links and further evidence reads require current authorization. The detector performs
no reads, writes, network calls or model calls.

The detector uses the existing shared core civil-date validation and Zod 4.6.7 (MIT).
Node 24 supplies the time-zone data and calendar formatting. This change adds no dependencies
or environment variables. OpenCharter code is licensed under AGPL-3.0-or-later.
