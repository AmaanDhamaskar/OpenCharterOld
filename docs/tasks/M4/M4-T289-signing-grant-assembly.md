# M4-T289 Assemble the verified grant instrument under its exact sealing approval

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | changes_requested |
| Branch | task/M4-T289-signing-grant-assembly |
| Base | milestone/M4 |
| Depends on | T41, T58, T70, T232, T237, T258, T260, T261, T276, T279, T283, T284, T285 |
| Requirements | SIG-1, SIG-4, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Extend the checked assembly path to the two grant profiles while preserving the original T261 contract and the exact instrument evidence for the subsequent Vault handoff.

## Scope

Private modules and fixtures under packages/signing/src/pdf/, necessary private gate integration under packages/signing/src/activation/, existing synthetic CMS qualification under scripts/signing/ and docs/signing-standard-assembly.md. Reuse T261 with distinct typed checks for grant sets. No public exports, SQL, issuer key access, production activation, Vault or Equity writes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the real T283 lease, T284 verified projection and private T285 grant phase authorization. Check the exact origin, parties, instrument, signing session, send and distinct sealing approval at each applicable phase. Reconcile the complete committed release and each issuance receipt against this exact profile, deployment, authority, attempt, manifest, certificate and slot. A v1 handle or crossed grant must fail. Preserve the original standard profile.
- [ ] Apply T261 key authentication, size and custody checks, independent verification before and after encrypted reopen, cancellation, expiry and one-use whole-set handoff to both grant origins. Bind the checked signed instrument slot, immutable artifact and file digest to the original evidence. No output on partial success or changed party authority.
- [ ] Exercise posted and pending synthetic grants with actual T283 and T285 and the existing T232 native qualification on both architectures. Test swapped origin, incomplete set, incorrect instrument, certificate or receipt, stale and cancelled approval and incorrect key. Document synthetic infrastructure and the remaining persistence and Vault qualification.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Use reviewed grant authority through final assembly and verify the exact instrument for the Equity link.

- in_progress — Apply T285 to both grant origins in T261 assembly, with the existing native qualification on both architectures. Preserve the v1 standard path.

- in_review — PR #688 at 41b85b0. Hosted run 53307631661 passed. Independent review assigned. Check v1 compatibility, approval and instrument evidence through both grant flows.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #688. Require distinct send and sealing evidence IDs. Exercise stale approval and a changed committed release before the second slot and at handoff.

- changes_requested — Fix 1 assigned at 41b85b0. Distinguish original send and seal evidence. Exercise stale approval independently from the administrator session and late changes on committed reread for both grant origins.
