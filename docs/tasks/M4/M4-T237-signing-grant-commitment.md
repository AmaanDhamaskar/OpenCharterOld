# M4-T237 Bind posted and pending grant origins to immutable signing reviews

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T237-signing-grant-commitment |
| Base | milestone/M4 |
| Depends on | T71, T77, T78, T79, T89, T236 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Add the two strict grant profiles to the complete signing review commitment, preserving all existing version 1 bytes.

## Scope

Private T79 implementation, direct consumers as needed for strict typing, synthetic tests in packages/signing/src/ and docs/signing-review-commitment.md. No public exports, persistence, new dependencies, Equity changes, provider calls or activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Follow ADR 0060 and docs/signing-grants-handoff.md. Require the exact scoped link inventory and independent selected origin. Validate and encode the full version 2 posted or pending tuple with T236 source and party checks, T78 assignments and T71 original and rendition agreement. Require standard signing and null Governance approval revision. Reject mixed links, stale identity, version downgrade and missing or surplus records. Keep OCF IDs distinct from row UUIDs. Preserve the exact cutoff, authority, ledger revision and packet or native digest. Derive no eligibility from caller assertions.
- [ ] Keep the v1 unlinked and Governance encodings byte-identical. Ensure grant support in the verifier cannot enable a consumer to treat a grant as an unlinked or Governance review. Fail closed where an operation lacks the corresponding linked authority checks. Compare with the independently selected T04 row and digest. Preserve T79 resource bounds, immutable snapshots and fixed failures.
- [ ] Add independently assembled vectors for both links including serial and parallel signers. Test crossed tenants, changes to every bound input, missing or mixed links, mismatched packet or native provenance, wrong slots, fail-closed existing consumers, and unchanged v1 cases. Document the remaining live ledger, delivery and signer checks and separate human Equity approvals.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Encode ADR 0060 without enabling effects on the basis of a digest alone.

- in_progress — Bind both grant origins to their exact T236 parties and T79 v2 review bytes. Preserve existing v1 consumers and reject unsupported effects.

- in_progress — PR #636 at d6b5e3c passed hosted checks. Awaiting integration of the shared isolated review fixture with T233 and T234 before independent review.

- in_progress — Integrated T233 and T234 fixture changes with the two link inventory additions at a7f00ba. Rechecking PR #636 on the combined head.

- in_review — PR #636 at a7f00ba. Hosted run 52887005967 passed. Independent review assigned. Verify ADR 0060 grant provenance, typed identities and exact v2 encoding. Check v1 operation isolation and the updated T234 fixture.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #636. A signing ID bound conflicts with M2 eligibility. Test coherent grant changes and independently fixed v1 vectors.

- changes_requested — Fix 1 assigned at a7f00ba. Match the trusted M2 OCF limits across projections, exercise all bound v2 inputs and prove preserved v1 signing and Governance digests and inventory denials.

- in_review — PR #636 at 7dbdb2b. Hosted run 52893903607 passed. Independent review assigned. Verify the M2 OCF string limit, coherent v2 mutations, independent v1 vectors and fail-closed grant consumers.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #636. OCF IDs can match the text of unrelated database UUIDs. The shared uniqueness check rejects a valid posted grant.

- changes_requested — Fix 2 assigned at 7dbdb2b. Validate each identity in its own M2 namespace, with regression cases for shared text, distinct meanings and invalid within-namespace collisions.

- in_review — PR #636 at 807308f. Hosted run 52899923750 passed. Independent review assigned. Verify separate OCF and database namespaces, both link profiles and the original v1 controls after the Supabase startup rerun.

- in_review — APPROVE. Round 3 on PR #636. Round 3 approved. Both grant profiles preserve typed OCF and row identities and all five v1 vectors. Live signing and Equity approvals remain separate.

- done — PR #636 squash-merged at 277c0bc. Round 3 approved. Both grant profiles preserve typed OCF and row identities and all five v1 vectors. Live signing and Equity approvals remain separate.
