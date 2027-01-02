# M4-T285 Check grant manifests at the independent certificate custody gate

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T285-signing-grant-selection |
| Base | milestone/M4 |
| Depends on | T105, T151, T237, T251, T258, T278, T279, T283, T284 |
| Requirements | SIG-1, SIG-4, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Require the exact separately approved grant manifest at each private seal operation, with the same live certificate and supervisor controls as standard version 1.

## Scope

Private modules and tests in packages/signing/src/activation/ and packages/signing/src/pdf/, docs/signing-certificate-changes.md and docs/signing-standard-manifest.md. No public exports, key access, SQL, activation, issuer, Vault, approval or ledger writes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T284 inside the real T283 lease and bind the independently retained manifest digest, exact grant origin and reviewed instrument, ordered slots, attempt, deployment and current qualified certificate to a private checked handle. A failed, copied or retired consume, a digest alone or a different profile cannot authorize a phase. Keep v1 contracts and bytes stable.
- [ ] Require distinct authenticated human sealing authority for the same manifest. Apply T258 including T105, the current primary and independent checkpoint, live party authority, supervisor recheck at dispatch, precise phase and slot, original one-use permit at publication and settlement gates. Use the existing checks without weakening them for either origin. Do not trust flags from the caller.
- [ ] Exercise real posted and pending T283 sets through custody. Cover cross-profile, substituted instrument, changed party and slot, old selection, current certificate retained after another revocation, expired authority, late cancellation and uncertain settlement. Distinguish the actual checked operations from the synthetic primary and supervisor adapters.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Extend the T258 gate to T284 grant manifests while retaining the v1 contract.

- in_progress — Extend certificate custody to the exact posted and pending grant manifests with separate sealing consent. Preserve T261 assembly and T258 v1.

- in_review — PR #684 at 7284d6b. Hosted run 53284430125 passed. Independent review assigned. Review exact v2 origin, separate approval, current authority and shared supervisor checks.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #684. Validate protected contact size and shape before roster serialization.

- changes_requested — Fix 1 assigned at 7284d6b. Apply the bounded T275 wrapper check on manifest consumption and dispatch, with independent tests that malformed evidence never reaches serialization.

- in_review — PR #684 at 1e8892e. Hosted run 53290688466 passed. Independent review assigned. Recheck bounded T275 contacts before roster serialization at both custody gates.

- in_review — APPROVE. Round 2 on PR #684. Round 2 approved. Checked both grant origins at consumption and dispatch with real T283 leases and T284 verification. T275 wrapper bounds precede serialization. Synthetic supervisor and primary.

- done — PR #684 squash-merged at 4f44cd9. Round 2 approved. Checked both grant origins at consumption and dispatch with real T283 leases and T284 verification. T275 wrapper bounds precede serialization. Synthetic supervisor and primary.
