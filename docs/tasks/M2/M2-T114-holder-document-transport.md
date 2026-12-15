# M2-T114 List and confirm holder instrument references through the private worker

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T114-holder-document-transport |
| Base | milestone/M2 |
| Depends on | T38, T96, T99, T107, T108, T119 |
| Requirements | EQ-5, EQ-10, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Make the service-only T108 reference checks available to the T39 server path. Preserve the separate M1 authenticated and audited document retrieval.

## Scope

Extend private worker holder modules and T107 routing for discovery and single-reference confirmation only, worker tests and docs/holder-instrument-transport.md. Coordinate any shared startup edits with T28. No new public package APIs, SQL, vault permission changes, document bytes, UI or posting actions.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T107 transport protections and current T99 session, company, exact grant and self-mapping checks. Derive the holder on the worker. Accept no arbitrary stakeholder. Call T108 only under the verified context. Validate bounded receipts, exact IDs, UTC grant version, selected security, issuance and version, reject ambiguous or rolled-back responses and recheck authority before release. Never grant document access or return other holders, ledger rows or credentials.
- [ ] Test real listener routing, discovery, confirmation, no independent scope, changed or replaced mappings and grants, missing or different versions, foreign or ambiguous selections, failed audit, rollback, cancellation and bounded safe failures. Document how T39 confirms the exact binding and selection before and immediately after the authorized M1 download and before delivery.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — T108 RPCs are service-only. Keep that credential on the private worker and separate the checks from T39 web delivery.

- todo — Queue behind T119 because both tasks use the private holder replay reader. Preserve the confirmed binding on the position response.

- todo — Reuse the T119 confirmed binding. Extend the worker only after the T119 reader changes merge.

- in_progress — Assigned private holder instrument discovery and confirmation. Preserve T119 and T107 positions. Own worker startup until T28.

- in_review — PR #199 at c63c261. Hosted run 49504345928 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49504345928 passed. Checked independent instrument authority, audited RPC receipts and preserved holder binding. Require PostgREST commit mode and exact confirmation around M1 delivery.

- done — PR #199 squash-merged at 8e211c1. Checked independent instrument authority, audited RPC receipts and preserved holder binding. Require PostgREST commit mode and exact confirmation around M1 delivery.
