# M4-T261 Assemble and verify the complete authorized standard PDF set

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T261-signing-standard-assembly |
| Base | milestone/M4 |
| Depends on | T19, T37, T40, T41, T58, T62, T70, T223, T232, T246, T251, T258, T260 |
| Requirements | SIG-1, SIG-4, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Give the private completion transaction exactly the protected verified outputs of the authorized standard issuance.

## Scope

Private TypeScript, tests and synthetic native qualification under packages/signing/src/ and scripts/signing/ plus docs/signing-standard-assembly.md. Reuse T232, retain existing checks and licences. No public export, production activation, SQL, general signing, secret or real input access.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] For both the candidate and provisional reopen, accept only stable own data properties for the artifact and frame. Enforce size before allocation on that same captured Blob. Reject getters without invoking them. Assert each denial outside the adapter and preserve the successful native two-document qualification.

- [ ] Require complete, independently authenticated T260 release and exact current T258 scope, T251 manifest and live T223 candidates. Recheck order, commitments, operation, deadlines, version, authorized identity and receipt bindings before opening each staged result. Never take a generic issuer or a caller-selected digest. Keep full set custody private and discard on revocation, disagreement, late completion or failure.
- [ ] Use T19, T40, T58 and T41 with independent layout and CMS observations over each exact file. Encrypt the verified final PDFs as sealed-pdf under their own exact T70 contexts. Reopen and reconcile all measurements and versions. Bind a bounded ordered completion projection and protected artifacts to the one attempt for T246 and publication. No output from partial sets.
- [ ] Exercise the real two-document T232 qualification on both architectures, independent verification after encrypted reopen, changes to covered content, wrong or crossed certificate, slot, token and receipt, changed context or version, stale admission and failed second slot. Document synthetic trust assumptions and any simulated infrastructure.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify the exact private set before atomic completion and access.

- in_progress — Use T260 receipts and live T258 authority to assemble and verify the exact complete T223 set with real synthetic native seals on both targets.

- in_review — PR #680 at f5e08ae. Hosted run 53252836849 passed. Independent review assigned. Check exact protected candidates, independent native verification and whole-set release.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #680. Inconsistent record reads, missing admission lifetime at handoff and untested independent release disagreement.

- changes_requested — Fix 1 assigned at f5e08ae. Take one validated snapshot, bind and evict assembled custody on authenticated admission loss and expiry, and test independent reread mismatches.

- in_review — PR #680 at 7087097. Hosted run 53258758815 passed. Independent review assigned. Round 2 checks the verified projection, admitted lifetime and independent receipt reread controls.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #680. Original input identity, cancellation before operation authentication and observable custody retirement need fixes.

- changes_requested — Fix 2 assigned at 7087097. Pin inputs before any await, retire staging on caller cancellation during authentication, and assert disposal independently outside the denial path.

- in_review — PR #680 at 1565643. Hosted run 53264646931 passed. Independent review assigned. Round 3 checks original owner identity and cancellation throughout operation authentication and handoff.

- changes_requested — REQUEST_CHANGES. Round 3 on PR #680. Frame bounds can be checked against a different object from the one allocated.

- changes_requested — Rewrite assigned at 1565643 on PR #680. Bind each candidate and reopened ciphertext size check to the exact Blob read once at the private adapter boundary. I checked both calls in standard-signing-assembly.ts. Each checks size and then resolves the frame property again before allocation. Later digest checks cannot bound that allocation. A targeted rewrite preserves the verified authority and cancellation fixes and closes this remaining gap. Require fresh independent approval before merge.

- in_review — PR #680 at d0db0a1. Hosted run 53270325103 passed. Independent review assigned. Round 4 checks both bounded frame reads and four accessor regressions.

- in_review — APPROVE. Round 4 on PR #680. Round 4 approved. Independent native PDF and CMS verification on the exact protected set, revocable custody, authenticated frame and key. Synthetic authority and storage.

- done — PR #680 squash-merged at 5324b2c. Round 4 approved. Independent native PDF and CMS verification on the exact protected set, revocable custody, authenticated frame and key. Synthetic authority and storage.
