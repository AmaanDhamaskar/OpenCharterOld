# M4-T103 Encode one canonical deployment owner certificate decision

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T103-owner-decision-encoding |
| Base | milestone/M4 |
| Depends on | T23, T25, T37, T64 |
| Requirements | SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Give the offline owner console and the control service an identical, bounded representation of the precise decision the owner confirms.

## Scope

Only private TypeScript helpers and tests under packages/signing/src/activation/, docs/signing-owner-record.md and proposed decision 0070. Follow the reviewed T64 activation contract. Keep package exports, key handling, signature verification, database and CLI integration out of scope. Use the existing Zod dependency and platform APIs.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Define one fixed domain and version, a closed operation union and one canonical byte representation. Bind the deployment, exact company and purpose, named owner and key identity, approval profile, operation identity, reason, decision time and bounded window, expected predecessor, next history generation and every action-specific field in T64. Distinguish first setup, reactivation after retirement, atomic replacement, retirement and revocation of an exact historical version. Cover the leaf pin, replacement or target version, candidate expiry, seal profile, exact bundle, exact certificate set and qualification commitments wherever applicable. Define the exact SHA-256 certificate set commitment over length-delimited leaf-to-root DER as required by T64. Provide a vector that the native T108 producer can check independently.
- [ ] Specify lengths, ordering, equality, precision, identifier domains, bounds and accepted input channels. Keep time and version arithmetic exact. Reject ambiguous, noncanonical, missing, conflicting, extraneous, malformed, oversized and trailing data. Ensure a single owned input snapshot and immutable validated output. Allow no free-form operator text, authority flags, key locators or secrets. Use a fixed failure surface without exposing input or validation details.
- [ ] Exercise independent byte vectors for initial selection, replacement and inactive target revocation. Test each action, boundary sizes, field substitution, duplicate and unknown values, invalid times, version overflow, inconsistent candidate data, mutation, malformed encodings and diagnostics. Document the distinct later checks for authentication, independent pin matching, operation replay, clock evidence and current state.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Pin the offline decision bytes before adding authenticated import.

- todo — Include a cross-runtime certificate set vector for the console and qualification producer.

- in_progress — Encode each exact owner authorization with reproducible canonical bytes and an independent certificate set vector. No private key operations.

- in_review — PR #503 at e7d4689. Hosted run 52204873245 passed. Independent review assigned. Check scope and commitments for each owner action and the independent byte vectors. CMS qualification passed in 52204873242.

- changes_requested — Round 1 on PR #503. Cover a reconciled inactive scope after active revocation and apply all T64 candidate gates to reactivation.

- changes_requested — Fix 1 assigned at e7d4689. Clarify reactivation without relaxing the incident stop, deployment key reservation or independent requalification.

- in_review — PR #503 at 3ac8456. Hosted run 52208906884 passed. Independent review assigned. Reactivation covers reconciled active revocation. Verify incident resolution and reservation requirements.

- in_review — APPROVE. Hosted run 52208906884 passed. Round 2 approved. Canonical owner decision and certificate set vectors reproduced. Reactivation requires incident reconciliation and fresh qualification.

- done — PR #503 squash-merged at de18b4e. Round 2 approved. Canonical owner decision and certificate set vectors reproduced. Reactivation requires incident reconciliation and fresh qualification.
