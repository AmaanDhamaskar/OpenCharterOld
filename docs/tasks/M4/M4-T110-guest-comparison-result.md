# M4-T110 Distinguish an unequal guest code from a rejected comparison

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T110-guest-comparison-result |
| Base | milestone/M4 |
| Depends on | T13, T42, T88 |
| Requirements | SIG-2, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Allow only an actual comparison of an eligible code with the exact locked verifier to request a failed-attempt charge.

## Scope

Only packages/signing/src/guest-credentials.ts, focused tests and docs/signing-guest-storage.md. Follow ADR 0034 and the locked verification in docs/signing-service.md. No new package export, credential format, key profile, dependency, database command, route or external response change.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Give the private worker a typed result that distinguishes a completed equal or unequal code comparison from missing, expired, malformed or failed verification. Keep the boolean API behavior and exact T13 MAC and key formats. Retain a single timingSafeEqual comparison over exactly 32 bytes on the eligible path. Keep raw input, verifier and key material in the credential service. Return no sensitive fields or cause.
- [ ] Require the exact trusted T13 context and use the same validated snapshot throughout. Reject invalid scope, noncanonical metadata or credential encodings and invalid or expired trusted time before comparison. A valid comparison outcome has no independent metering, authorization or session authority. Describe the T88 live row, key-generation, budget and deadline prerequisites.
- [ ] Exercise T13-issued credentials for all purposes and malformed, expired, crossed and contradictory inputs. Verify comparison counts and lengths without recording private values. Simulate a comparator failure with synthetic controls and prove no chargeable outcome, no exception detail and no regression for invitation or session checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Preserve the T13 boolean contract and expose a private typed result under the T88 locks.

- in_progress — Return closed comparison outcomes to the private verifier while preserving the existing boolean API and guest-facing denial.

- in_review — PR #504 at 4e56da4. Hosted run 52206595785 passed. Independent review assigned. Verify comparison outcomes, fixed denials and preservation of the existing API. Both CMS jobs passed in 52206595781.

- in_review — APPROVE. Hosted run 52206595785 passed. Round 1 approved. Only a completed unequal comparison can request a charge under the T88 locks. Boolean verification preserved.

- done — PR #504 squash-merged at 0b5266c. Round 1 approved. Only a completed unequal comparison can request a charge under the T88 locks. Boolean verification preserved.
