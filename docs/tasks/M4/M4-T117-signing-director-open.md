# M4-T117 Recheck the two protected director mailboxes against the reviewed roster

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T117-signing-director-open |
| Base | milestone/M4 |
| Depends on | T15, T26, T27, T51, T56, T78, T79, T88 |
| Requirements | SIG-2, SIG-4, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Connect the authenticated contact and delivery opens to T27 for the exact T79 consent review before an eligible operation.

## Scope

Only private modules and tests under packages/signing/src/ and docs/signing-roster.md. Use the existing authenticated opens and trusted company key resolution boundary. No new cryptography, package exports, SQL, real record access, network, delivery or authorization grants.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require a fully verified T79 Governance review plus separate projections of the current appointment, active contact and evidence records, trusted civil date, and exact proposed delivery scope. Derive T15 and T26 contexts from trusted identities. Open the actual protected records, check their exact wrapper and version bindings, and run T27 using those authenticated results. Never accept caller-supplied plaintext equivalents as evidence.
- [ ] Check both directors, distinct mailboxes and the full assignment and document set. Preserve precise appointment versions, historical versus active record checks and permitted company key rotation. Fail closed on missing or inconsistent projections. Return no mailbox, ciphertext, key material, record details or reusable authority. Document lock and recheck obligations and the remaining one-recipient dispatch boundary.
- [ ] Test real helper round trips with synthetic contacts and delivery copies and a T79 review, serial and parallel, both modes, same address under a changed contact revision, swapped recipients, changed evidence or wrapper, withdrawal, key rotation, stale source and appointment, authentication failure and absence of sensitive diagnostics.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Compose T15, T26, T27 and T79 before delivery and closure. Do not rely solely on matching record IDs.

- in_progress — Recheck both protected contacts and delivery bindings under the exact verified Governance review. Keep plaintext private.

- in_review — PR #534 at eb6195d. Hosted run 52322595318 passed. Independent review assigned. Verify T79 projections, T26 and T15 protected records, and both T27 appointment and delivery bindings.

- in_review — APPROVE. Hosted run 52322595318 passed. Round 1 approved. Verify both directors and their delivery copies against T79 and T27 in both modes. Live locked checks and audit still required.

- done — PR #534 squash-merged at 4d4440c. Round 1 approved. Verify both directors and their delivery copies against T79 and T27 in both modes. Live locked checks and audit still required.
