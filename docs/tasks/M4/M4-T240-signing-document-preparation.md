# M4-T240 Authorize internal preparation for a single disclosed document request

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T240-signing-document-preparation |
| Base | milestone/M4 |
| Depends on | T71, T79, T87, T88, T113, T224, T229, T230, T231, T233, T234 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Pin a short, committed internal read for one admitted preview or download before starting any artifact processing.

## Scope

One additive private invoker migration 20261201005760 in supabase/migrations/, synthetic tests under supabase/tests/ and scripts/db/ and docs/signing-document-release.md. Follow the T88 artifact transfer contract and reuse T233 under Read Committed. No activation, public access, grant changes, direct service access, browser output, signature, issuance or completion.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Resolve the normalized T230 selection and current session, purpose, review, assignment, disclosure, exact rendition and access through T233. Match a fresh, transaction-bound T229 proof verdict and T231 eligible progress with the exact journal and review. Scope it to the authenticated principal, operation, connection, roles and exclusive deadlines. Reject consent, signatures, viewer escalation and unsupported links. Recheck after waits. No raw credentials or proofs in SQL. Follow T87 and T113.
- [ ] Commit an immutable preparation audit with the exact selection, operation and independently resolved T71 measurements of the ordered protected artifacts required by T79. Pin the complete set for verification but authorize only the requested normalized slot for later release. Return opaque internal metadata only. Prevent crossed, repeated or unfinished work. Document the complete verifier inputs, bounded frame reads after commit, live accepting transaction and cancellation gates. Hold no locks over rendering.
- [ ] Use real committed T233 signer and viewer fixtures. Check exact filtered document order, narrower grants, preview-only, missing or stale proof verdicts, changed session, review, assignment, selection or journal, deadline and concurrent logout. Prove no release or T10 access event in this phase and verify rollback and retry behavior.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Audit internal preparation separately from the guest-facing release.

- in_progress — Pin one short committed internal preparation under T233. Check the complete T71 measurements, T229 and T231 verdict and the exact requested slot. No guest document transfer yet.

- in_review — PR #641 at d6d8e72. Hosted run 52892933493 passed. Independent review assigned. Verify original physical exchange, exact permissions and frame measurements, RLS, reservation expiry, no release or journal mutation and fresh request recovery.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #641. Clarify T88 lock duration and prove real proof checks, stale verdict denial, sealed measurements and complete grant-independent artifact coverage.

- changes_requested — Fix 1 assigned at d6d8e72. Use genuine T229 and T231 inputs around the locked T233 preparation, including directly related isolated fixture tests. Verify rollback replay, scope drift, sealed binding and omitted ungranted slots.

- in_review — PR #641 at 991d764. Hosted run 52899952876 passed. Independent review assigned. Review outside-lock worker checks, genuine verdict replay denials, sealed original measurements, ungranted slot completeness and all original controls.

- in_review — APPROVE. Round 2 on PR #641. Round 2 approved. Verified T229 and T231 before locks, exact live T233 binding, sealed upload and ungranted artifact controls. No document release or access event.

- done — PR #641 squash-merged at 447a69a. Round 2 approved. Verified T229 and T231 before locks, exact live T233 binding, sealed upload and ungranted artifact controls. No document release or access event.
