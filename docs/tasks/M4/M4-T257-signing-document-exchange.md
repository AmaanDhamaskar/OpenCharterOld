# M4-T257 Drive the checked document worker through both committed PostgreSQL exchanges

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T257-signing-document-exchange |
| Base | milestone/M4 |
| Depends on | T199, T224, T229, T240, T241, T242, T252, T266 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Prove the private worker can send an authorized response only after both real database exchanges and exact protected artifact verification.

## Scope

Isolated verification fixtures under packages/signing/src/, scripts/db/ and supabase/tests/ and docs/signing-document-worker.md. No production grant, migration, exposed network, new runtime, browser activation or real data.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Exercise genuine T230 signer and viewer commands with T242 and T252 on committed synthetic T240 and T241 fixtures. Independently read the complete review and journal and confirm the exact original database outcomes. Carry real encrypted synthetic input and normalized frames. Identify any simulated observations or endpoints. Keep full artifact computations outside authority locks.
- [ ] Verify a narrower grant, permitted standard download, rendered-only preview and exact sealed ciphertext delivery. Compare the response length and digest to the committed release and T10 reference. Test no response on failed commit or confirmation, stale authority, expired preparation, substituted document and lost response. Prove one audit per accepted transfer and new authorization after interruption.
- [ ] Use the network-free PostgreSQL harness with independent tenant fixtures and bounded timing. Expose a reusable test path for the two-director review. Record measured limits and outstanding qualification of the real deployment adapters.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify T242 across real database commits and protected T252 frames before activation.

- todo — Exercise both document commits under the T266 split role profile.

- in_progress — Exercise both document commits through the protected frame reader and release worker in dedicated isolated fixtures.

- in_review — PR #659 at ee66305. Hosted run 53127682599 passed. Independent review assigned. Verify the real T240 and T241 commits, complete frame checks and interrupted delivery.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #659. The stale handoff test has two independent denial reasons and the linked fixture cannot reuse the transfer.

- changes_requested — Fix 1 assigned at ee66305. Replay with active transport after expiry, prove no database call and use the exact existing linked director artifacts.

- in_review — PR #659 at 282f78a. Hosted run 53133401203 passed. Independent review assigned. Check replay after reservation expiry and the exact committed director preview in the signature journey.

- in_review — APPROVE. Round 2 on PR #659. Round 2 approved. Both commits verified through T266, replay made no database call after expiry and the linked director used the committed preview. The idle protocol observation and local adapters are simulated.

- done — PR #659 squash-merged at a5d65d6. Round 2 approved. Both commits verified through T266, replay made no database call after expiry and the linked director used the committed preview. The idle protocol observation and local adapters are simulated.
