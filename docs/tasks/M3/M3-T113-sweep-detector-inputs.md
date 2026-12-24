# M3-T113 Build detector inputs from verified sweep facts and audited evidence

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T113-sweep-detector-inputs |
| Base | milestone/M3 |
| Depends on | T33, T34, T35, T64, T95, T111, T112 |
| Requirements | AG-3, AG-4, AG-9, ROLE-4 |
| Security-sensitive | yes |

## Goal

Convert the authorized current pages and encrypted review receipts into complete T35 readCurrent results bound to the exact enrollment.

## Scope

Private apps/worker/src/agent/sweeps input adapters and focused reuse of audited Vault decoding, tests and docs/sweep-detector-inputs.md. No new database reads outside T112, authority changes, filing, model access or job settlement.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Preserve T57 and T111 scope, full OCF snapshot and exact current selected transaction set. Distinguish a missing link from unavailable evidence without exposing protected references. Validate, authenticate and open T57 audited review receipts with existing key, page and decision checks. Preserve the T95 review manifest, including dismissals. Recheck current eligibility and revision after waits. Supply T34 with explicit time, jurisdiction and lead settings. Keep all inputs bounded and erase owned plaintext.
- [ ] Test synthetic Equity and Compliance inputs with authenticated encryption, shared instruments, changed and unavailable versions, protected sources, missing or substituted review receipts, tampered values, empty and multiple targets, expired authority and cancellation. Demonstrate a verified mismatch and no false mismatch from ambiguous evidence. Document unsupported limits.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T57 supplies encrypted review materials. Their decryption and exact matching warrant review separately from T32 filing.

- todo — Map T57 protected-link eligibility to T111. Exercise distinct missing, unavailable and unsupported links, without disclosing a protected locator.

- in_progress — Build T35 detector inputs using T112’s verified sweep snapshot and review reads under T58. Verify T95 manifests and protected-link handling before opening evidence.

- in_review — PR #345 at 33cd3b0. Hosted run 51680098606 passed. Independent review assigned. Round 1 checks exact read scope, complete T95 manifests, shared Vault decoding and Equity and Compliance detector integration.

- changes_requested — Round 1 on PR #345. Add missing boundary coverage for both 16 MiB caps and the 512-page limit.

- changes_requested — Fix 1 assigned at 33cd3b0. Test acceptance at each limit and cumulative overflow, including multiple individually valid instruments causing a reader-level denial. No partial input.

- in_review — PR #345 at d5dc2ea. Hosted run 51683714300 passed. Independent review assigned. Round 2 checks cumulative ciphertext, projection and reviewed page limits across instruments.

- in_review — APPROVE. Hosted run 51683714300 passed. Round 2 approved. Checked 16 MiB per cumulative byte limit and 512 total review pages. Larger inputs fail as a whole.

- done — PR #345 squash-merged at ec9ca47. Round 2 approved. Checked 16 MiB per cumulative byte limit and 512 total review pages. Larger inputs fail as a whole.
