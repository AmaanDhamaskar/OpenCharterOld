# M2-T06 Restrict the immutable OCF object store and posting journal

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T06-posting-storage |
| Base | milestone/M2 |
| Depends on | none |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, EQ-11, ROLE-3 |
| Security-sensitive | yes |

## Goal

Add the tenant-scoped, append-only storage for OCF data and the human-approved posting it belongs to. Introduce no write capability in this task.

## Scope

One new migration after M1, Supabase policy and invariant tests and docs/equity-storage.md. No executable posting RPCs, engine math, existing migration edits or browser changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Create RLS-protected ocf_objects and an immutable posting journal. Preserve the entire payload as JSONB, exact type and OCF ID and provenance, stable object order within an atomic batch, company ledger revision and a non-null link to the journal. Model distinct human proposer and admin approver identities, intent, approval evidence, time and exact reviewed batch binding. Either identity may belong to the same person. Enforce tenant-local identity, uniqueness, object and journal coherence and append-only behavior. No alternate ledger or share totals.
- [ ] Authorized scoped roles may read committed objects only. Keep privileged posting evidence out of ordinary projections. Withhold direct write grants including from browser and worker roles. Later tasks supply the validated worker path and atomic posting RPC. Test all four operations, each role, scoped and unscoped members, foreign IDs, anonymous and privileged service access, duplicate or contradictory IDs, and mismatched payloads. No data or secrets in diagnostics. Use rollback-only local tests.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Ready for assignment.

- in_progress — Sole migration assignment. Store complete OCF data under an immutable posting journal, keep all writes closed until the approval and validated worker path lands. Test on the 17-migration M1 baseline with rollback.

- in_review — PR #102 at e579ba5. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49260442351 passed. Independent approval. Orchestrator also reran all 16 SQL suites with confirmed rollback.

- done — PR #102 squash-merged. Immutable storage and private posting journal. Direct writes denied. T22–T24 and T27–T28 supply recorded approval, evidence and the validated write path.
