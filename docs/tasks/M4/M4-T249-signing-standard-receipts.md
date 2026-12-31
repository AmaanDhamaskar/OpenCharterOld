# M4-T249 Commit an individual standard signature with the exact protected evidence

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T249-signing-standard-receipts |
| Base | milestone/M4 |
| Depends on | T10, T43, T71, T79, T87, T88, T116, T206, T231, T234, T241, T245, T248, T255, T266 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-7 |
| Security-sensitive | yes |

## Goal

Commit the exact human-confirmed standard signature, its evidence and receipt under the current verified assignment and advance the journal once.

## Scope

One additive invoker migration 20261201005780 under supabase/migrations/, synthetic tests under supabase/tests/ and scripts/db/ and directly related private test fixtures under packages/signing/src/ plus docs/signing-standard-receipts.md. Use T43, T116, T234, T241, T245 and T248. No production activation, public grants, real data, external calls, immediate approval closure, candidate issuance, ledger write or privilege expansion.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use fresh T206 authority and T51 locks for the signer. Resolve T234 from the original disclosure, verification, session, assignment and review. Check the exact T231 pending consent and eligible stage, complete ordered assigned versions and committed access evidence. Match the trusted worker's T248 verdict, explicit human confirmation and T245 checked display and submission references to the original operation, physical transaction, authenticated role, deadlines and journal. Never use a standalone boolean for confirmation or a browser-supplied identity. Refuse unsupported links and modes.
- [ ] Atomically consume the exact T255 confirmation issuance, append one T10 signed event, insert T43 protected address evidence and the immutable T116 signature receipt and T218 entered-fields record. Bind one freshly allocated signature evidence ID to the assignment, confirmed draft and earlier consent, including T56 director and contact bindings when present. Preserve T87 protected diagnostics and deferred deadline guards. Prove a successful commit under the T266 split login and executor profile. One winner for concurrent submissions. Recover an already committed result separately under current authority. No extra event, stale retry, unfinished commit, raw field or address data in SQL.
- [ ] Use independently committed synthetic signers. Verify the exact T231 journal and consent pairs for both parallel signers. Exercise absent consent, stale or crossed confirmations, missing pages, substituted evidence, premature serial access, expiry after finish, competing attempts and rollback. Document the independent issuer and approval gates.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, forced RLS with relforcerowsecurity checked and policies covering all four operations and explicit ACL revokes including service_role. Check effective table privileges including PostgreSQL 17 MAINTAIN and all column privileges for anon, authenticated, service_role and authenticator. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Commit one signature only after the separate deliberate confirmation.

- todo — Reserve the active confirmation proof on the exact verified T255 progression and consume it atomically with the signed event.

- todo — Reuse the committed T255 progression and real T231 verification with private TypeScript fixture support.

- todo — Commit under the T266 split role profile with real T255 progression and T231 verification.

- in_progress — Consume the T255 proof and commit one exact checked standard signature under T266 split roles. Exercise committed parallel signer receipts.

- in_review — PR #653 at aeb705f. Hosted run 52963073733 passed. Independent review assigned. Verified committed guest access separately from synthetic private clearance and display evidence for both parallel signers.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #653. The tests did not prove the T248 to T245 handoff, receipt-level serial enforcement or the director contact binding.

- changes_requested — Fix 1 assigned at aeb705f. Drive real T245 preparation from authorized confirmation, test crossed and retired inputs and prove serial and director bindings at the writer.

- in_review — PR #653 at d551971. Hosted run 52981659627 passed. Independent review assigned. Tests actual T245 preparation, the T56 linked contact and committed predecessor with synthetic rendering and display observations.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #653. The fixture accepted confirmation before presenting the pages.

- changes_requested — Fix 2 assigned at d551971. Complete T239 display before admitting the affirmative command. Prove no early request can acquire a later presentation and commit.

- in_review — PR #653 at 9494385. Hosted run 52989318923 passed. Independent review assigned. Presents the checked draft before confirmation and tests that early requests stay ineligible.

- in_review — APPROVE. Round 3 on PR #653. Round 3 approved. Verified presentation before signature, both parallel receipts, director contact, serial predecessor, concurrency, deadline rollback and recovery.

- done — PR #653 squash-merged at 8a8338f. Round 3 approved. Verified presentation before signature, both parallel receipts, director contact, serial predecessor, concurrency, deadline rollback and recovery.
