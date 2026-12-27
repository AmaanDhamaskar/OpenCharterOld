# M4-T66 Compute and verify the exact Governance consent commitment

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T66-consent-revision-commitment |
| Base | milestone/M4 |
| Depends on | T52, T55, T65, T27 |
| Requirements | GOV-3, SIG-5, SIG-8, REC-10 |
| Security-sensitive | yes |

## Goal

Recompute the private 32-byte approval revision commitment from independently loaded authoritative requirements before allowing a signing review.

## Scope

Only internal modules and tests in packages/signing/src/ and docs/signing-consent-commitment.md with proposed decision 0047. Use T52 and T55 through T65 storage contracts and the T27 roster projection. No package exports, migrations, access changes, UI or service calls.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Define a versioned, domain-separated, unambiguous canonical encoding and compute SHA-256 with an established platform library. Bind the exact tenant, approval, subject, revision identity and number, source mode, required director pair with appointment versions at microsecond precision, and complete approved content through immutable source versions. Respect T27 set semantics and distinguish the immutable signing review order. Use only the protected sealed binding for sealed content. Never accept or hash sealed plaintext.
- [ ] Use strict bounded validation, independent expected commitment, owned inputs, fixed errors and no data in diagnostics. Explain who may create and resolve the original authorization, how to check the full commitment under lock and how withdrawal, changes and supersession affect later checks. Keep live roster, signature, send and closure authority separate.
- [ ] Test a fixed independent compatibility vector and both modes. Exercise changes to every bound field, equivalent set order, count mismatch, duplicates, ambiguous or malformed input, mutation and stale commitments.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify the private consent commitment independently of envelope authority.

- in_progress — Check the complete Governance approval commitment from trusted director and source requirements, including exact sealed bindings and microsecond versions.

- in_review — PR #464 at 4114e02. Hosted run 52088332907 passed. Independent review assigned. Check canonical field coverage, protected sealed identities, microsecond versions, set ordering and independent expected commitment.

- changes_requested — Round 1 on PR #464. Reject malformed scalar values with fixed errors and enforce distinct approval, subject and revision identities.

- changes_requested — Fix 1 assigned at 4114e02. Fix 1 assigned at 4114e02. Validate scalar primitives before Zod, test both helpers and enforce each T52 identity distinction.

- in_review — PR #464 at b32b041. Hosted run 52091696063 passed. Independent review assigned. Round 2 checks malformed scalars, the T52 identity invariants, independent vectors and all criteria.

- in_review — APPROVE. Hosted run 52091696063 passed. Round 2 approved. Fixed errors and distinct approval, subject and revision IDs verified alongside both consent commitment vectors.

- done — PR #464 squash-merged at 4695ba3. Round 2 approved. Fixed errors and distinct approval, subject and revision IDs verified alongside both consent commitment vectors.
