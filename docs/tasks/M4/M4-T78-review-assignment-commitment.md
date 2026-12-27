# M4-T78 Commit to the reviewed assignments, routing, fields and document access

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T78-review-assignment-commitment |
| Base | milestone/M4 |
| Depends on | T09, T16, T21, T22, T29 |
| Requirements | SIG-1, SIG-2, SIG-4, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Give the signing service a single reproducible commitment to the complete plan and recipient delivery bindings of one immutable review.

## Scope

Only internal modules and tests in packages/signing/src/, docs/signing-review-commitment.md and proposed decision 0053. Follow the T02, T14, T16 and T29 constraints. No migrations, package exports, storage, new dependencies, email access or authorization.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require a checked complete plan, independently resolved assignment, document, grant and placement facts, exact review and envelope context, purpose and mode. Bind principal, assignment, delivery contact version and protected contact wrapper identity without including a plain mailbox or its unsalted hash. Require complete correspondence with the T09, T21 and T22 projection. Reject absent, duplicate, conflicting or additional rows before computing a result. Explain how authenticated contact checks, full source eligibility and actual PDF checks remain mandatory.
- [ ] Specify a domain-separated versioned canonical commitment using platform SHA-256 on strict bounded inputs. Preserve exact ordered document and field slots and explicit serial routing. Canonically order sets whose row order is immaterial, including parallel assignments and grants. Match T16 semantics. Take owned snapshots before asynchronous work and return fixed failures without any input data.
- [ ] Exercise all supported modes and purposes, a fixed independent compatibility example, order-equivalent sets, deliberate grant narrowing, serial swaps, missing or duplicated rows, changed contacts, routing and field geometry, mutation, invalid encodings and size limits. Show that every bound field changes the result or fails validation.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Define one reproducible plan projection for the full review digest.

- in_progress — Bind reviewed routing, exact assignments, protected contact versions, document access and placement facts for T79.

- in_review — PR #473 at ee4b5a0. Hosted run 52112007035 passed. Independent review assigned. Review the versioned ordered encoding and correspondence to T09, T21 and T22.

- changes_requested — Round 1 on PR #473. The digest tests miss coherent changes to six field attributes.

- changes_requested — Fix 1 assigned at ee4b5a0. Change the plan and the field rows together. Check each bound field on valid signing projections and clarify mandatory classification in the guide.

- in_review — PR #473 at 29b3741. Hosted run 52118786968 passed. Independent review assigned. Round 2 checks coherent field changes, the serial compatibility vector and the T16 clarification.

- in_review — APPROVE. Hosted run 52118786968 passed. Round 2 approved. The commitment covers assignments, routing, contact wrappers, field placement and document access. Authoritative checks stay with the private service.

- done — PR #473 squash-merged at 0d33954. Round 2 approved. The commitment covers assignments, routing, contact wrappers, field placement and document access. Authoritative checks stay with the private service.
