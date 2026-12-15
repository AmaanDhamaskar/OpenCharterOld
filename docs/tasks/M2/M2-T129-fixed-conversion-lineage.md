# M2-T129 Prevent duplicated fixed shares after a convertible transfer

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T129-fixed-conversion-lineage |
| Base | milestone/M2 |
| Depends on | T63, T69, T121 |
| Requirements | EQ-2, EQ-3, EQ-4, EQ-9 |
| Security-sensitive | yes |

## Goal

T63 preserves a source’s conversion triggers verbatim on every transfer successor. T121 reconciles one conversion at a time. Verify that splitting one principal cannot multiply a single recorded fixed share entitlement across several successors.

## Scope

Only packages/equity internal convertible replay and related tests, including the T69 integration if useful, and docs/convertible-replay.md. No package API, UI, storage or new dependency. Preserve exact principal and prior T121 behavior.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Start with a checked OCF case in which a five-share fixed right is copied onto both a transferred portion and a retained balance. Prove that the ledger cannot end up issuing ten shares by converting both, including later dates or a chain of transfers. Cover multiple recipients without a residual. Reject unsupported ambiguous allocations with a fixed diagnostic. Do not infer an allocation or apply a blanket ban on variable terms.
- [ ] Verify an unambiguous full transfer to a single successor can still convert to the recorded quantity. Preserve variable-trigger transfers, existing Lumen cases, exact principal, valid split stock results of one full conversion and all T121 regressions. Document any conservative restrictions.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Orchestrator review of T121 found a possible duplicate entitlement across T63 successor securities. Verify and address this separately from single-trigger settlement.

- in_progress — Assigned T63 and T121 transfer lineage regression and bounded resolution of ambiguous fixed rights. Preserve single-successor full transfers and existing variable conversions.

- in_review — PR #213 at a2499b6. Hosted run 49525873042 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49525873042 passed. Verified no conflicting paths. Ambiguous fixed settlement fails across split successors. Full single-recipient settlement and variable terms still work.

- done — PR #213 squash-merged at cf3a9ba. Verified no conflicting paths. Ambiguous fixed settlement fails across split successors. Full single-recipient settlement and variable terms still work.
