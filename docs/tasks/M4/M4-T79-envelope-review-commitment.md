# M4-T79 Recompute and verify the complete immutable review commitment

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T79-envelope-review-commitment |
| Base | milestone/M4 |
| Depends on | T56, T66, T71, T77, T78 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-5, SIG-7, SIG-8, SIG-9 |
| Security-sensitive | yes |

## Goal

Bind an administrator’s decision to the exact reviewed plan, protected artifacts, delivery terms and linked records.

## Scope

Internal modules and tests in packages/signing/src/, docs/signing-review-commitment.md and proposed decision 0054. No package exports, data access, effectful operations or changes to authenticated formats.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Define one versioned domain-separated encoding using platform SHA-256. Use independent authoritative projections and T78. Bind exact company, envelope, purpose, mode, both review identities, immutable key metadata, T77 terms and reviewer, and the complete ordered T71 artifact identities, frame commitments and relevant measured facts. Bind the exact link kind and identity, including T56 and T66 director contact, appointment and requirement bindings on consents. Support explicit no-link. Reserve no permissive or caller-defined link type. Extend separately for the grant handoff before any grant use.
- [ ] Require exact agreement across projections. Never require sealed plaintext or a sealed plaintext digest. Validate bounded immutable inputs first. Compare to the independent T04 stored commitment and fail closed on changed or absent evidence. Explain how to create a new commitment from preallocated identities and frozen inputs, insert in one transaction, re-read it and recheck before every decision and effect. Keep live eligibility separate from historical verification.
- [ ] Test both modes, secure send, linked and unlinked signing, two-document order and a fixed independent compatibility vector. Mutate each projection and cross-bind tenants, reviews, key metadata, terms, time precision, artifacts, assignments and links. Verify complete failure, immutable snapshots, size bounds and fixed diagnostics.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify the full stored review before authorizing any delivery.

- in_progress — Bind all immutable review facts to the T04 stored commitment. Verify both modes, secure send and linked consents.

- in_review — PR #477 at 6527918. Hosted run 52124771444 passed. Independent review assigned. Review frozen projections, time precision, artifact size bounds and link consistency.

- changes_requested — Round 1 on PR #477. Round 1 found conflicting contact identities across directors and missing isolated frame limit and marker regressions.

- changes_requested — Fix 1 assigned at 6527918. Reject shared director contact record or revision identities and exercise each frame boundary with internally consistent digests.

- in_review — PR #477 at eb33ca6. Hosted run 52128770897 passed. Independent review assigned. Round 2. Recheck conflicting director contact identities, per-frame and aggregate limits and marker checks.

- changes_requested — Round 2 on PR #477. The new test exercises only the version byte. Independent marker coverage is missing.

- changes_requested — Fix 2 assigned at eb33ca6. Exercise each of the four marker bytes and the version independently in both modes. Keep correct frame digests and require rejection from both entry points.

- in_review — PR #477 at 4ab7c12. Hosted run 52132878007 passed. Independent review assigned. Round 3. Ten independent marker and format version regressions across both modes.

- in_review — APPROVE. Hosted run 52132878007 passed. Round 3 approved. Standard, sealed, secure send and exact Governance links verified. Grant extension and live service eligibility still required.

- done — PR #477 squash-merged at 892a636. Round 3 approved. Standard, sealed, secure send and exact Governance links verified. Grant extension and live service eligibility still required.
