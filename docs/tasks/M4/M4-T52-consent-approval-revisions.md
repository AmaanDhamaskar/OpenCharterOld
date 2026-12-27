# M4-T52 Store pending Governance approval revisions for signing

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T52-consent-approval-revisions |
| Base | milestone/M4 |
| Depends on | T27, T51 |
| Requirements | GOV-3, SIG-8, REC-10, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give the signing service an exact pending Governance subject and revision to resolve under lock when a director is asked to sign.

## Scope

Only one additive migration under supabase/migrations, rollback-only supabase/tests, docs/signing-consent-storage.md and proposed decision 0044. Design for reuse by M5. Limit this task to the approval identity, revision history and current state. Leave exact roster and document joins to follow-up migrations. No generic approval shortcut, closure operation, ledger write, workflow grant or RPC.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Model the M4 two-director written consent as a pending approval with a stable tenant-bound identity, exact subject reference, immutable numbered revision and content commitment, trusted actor and finite UTC creation time. Support explicit supersession or withdrawal. Avoid storing readable subject or contact data in identifiers, history or diagnostics. Preserve earlier revisions.
- [ ] Constrain the head to a revision of that exact approval. Reject stale replacement or reuse of a retired revision. Document the locking protocol and how future roster, document and completion receipts relate to M5 Governance, including the distinct send authorization and both confirmations required before closure. No Agent or Equity decision can mark it signed.
- [ ] Test creation, current revision selection, supersession, withdrawals, tenant and subject confusion, concurrent-writer preconditions, invalid commitments and immutable history.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Keep a pending Governance approval distinct from an administrator’s authorization to send.

- in_progress — Store the exact pending Governance approval and revision before binding T55 requirements. Follow the T51 membership lock order and propose decision 0044.

- in_review — PR #447 at 253b421. Hosted run 52057774435 passed. Independent review assigned. Verify append-only approval and grant history, current state selection, withdrawal and all tenant protections. T55 source details have been split into T65 and T66.

- in_review — APPROVE. Hosted run 52057774435 passed. Round 1 approved. The latest immutable position governs pending or withdrawn state. T65 will align task references after the split.

- done — PR #447 squash-merged at 9e159f9. Round 1 approved. The latest immutable position governs pending or withdrawn state. T65 will align task references after the split.
