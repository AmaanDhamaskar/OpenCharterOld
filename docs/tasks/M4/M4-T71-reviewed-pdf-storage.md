# M4-T71 Store the exact encrypted sources and normalized review PDFs

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T71-reviewed-pdf-storage |
| Base | milestone/M4 |
| Depends on | T21, T29, T69, T70 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-8, SIG-9 |
| Security-sensitive | yes |

## Goal

Attach one immutable source and one immutable normalized rendition to each reviewed PDF slot, with both standard and sealed ciphertext measured at rest.

## Scope

One additive migration in supabase/migrations, rollback-only supabase/tests and docs/signing-reviewed-pdfs.md. Private storage only. Use T69 and T70 frames and T21 reviewed documents. Leave content validation, uploads, review transaction, candidates, publication and credentials to other tasks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require the exact tenant, envelope, mode, review, document, version and slot. Keep resource and ciphertext version identities unique and bind each slot to at most one original and one normalized rendition. Preserve existing bindings through re-review. Reject unknown modes and purposes, sealed secure send, mismatched records, malformed framing and out-of-budget lengths. Check T69 and T70 reference digests with PostgreSQL sha256. Protect envelope key revision references for standard content and keep sealed payloads free of server key material.
- [ ] Document and test the mandatory complete-set check for all reviewed slots before use, including ordered counts, actual aggregate T29 size budgets per stage, exact frame digests and the T65 sealed source binding where applicable. Distinguish structural storage from authorized authenticated opening. Keep plaintext and filenames out of the private rows.
- [ ] Follow the T51 Read Committed lock order. Take the company row lock and then lock and recheck all applicable exact membership rows in stable order through commit, including versions even if roles and scopes look unchanged. Use separate statements for checks that must see a concurrent commit.
- [ ] Exercise both modes with synthetic frames, populated reviews in two tenants, duplicate and incomplete rows, wrong purpose, changed versions and historical stability. Use small test controls for allocation-heavy checks where feasible.
- [ ] Every new table carries company_id, tenant-qualified foreign keys, RLS covering all four operations and explicit ACL revokes including service_role. Test same and other tenants, populated owner controls and browser and worker denials. Isolate RLS with temporary table grants for non-bypass roles, constant updates and unconditional deletes. Check history trigger metadata without destructive commands. Roll back the fixture block independently as in T35.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Keep encrypted originals and reviewed renditions distinct before authorizing delivery.

- in_progress — Store both private encrypted PDF representations and check the complete ordered set, trusted identities, T65 bindings and both reference vectors.

- in_review — PR #467 at 4d1b194. Hosted run 52096177484 passed. Independent review assigned. Verify complete ordered pairs, exact grants and T65 linkage, frame vectors, identities, budget ceilings, history guards and RLS.

- changes_requested — Round 1 on PR #467. Native failing-row details can disclose rejected frame input.

- changes_requested — Fix 1 assigned at 4d1b194. Keep validation and history checks intact, suppress rejected row contents at the private SQL boundary and test fixed diagnostics.

- changes_requested — Fix 1 assigned at 4d1b194. Preserve history and test fixed SQL rejection diagnostics.

- in_review — PR #467 at a25055e. Hosted run 52101936875 passed. Independent review assigned. Round 2 checks fixed SQL diagnostics, denied writes and immutable history.

- in_review — APPROVE. Hosted run 52101936875 passed. Round 2 approved. The private insert guard omits frame bytes and digests from validation errors. T87 covers native reference and duplicate key details before use.

- done — PR #467 squash-merged at a47e80a. Round 2 approved. The private insert guard omits frame bytes and digests from validation errors. T87 covers native reference and duplicate key details before use.
