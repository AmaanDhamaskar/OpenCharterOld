# M4-T267 Release the assigned field plan only after confirmed consent and proof rotation

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T267-signing-field-plan-worker |
| Base | milestone/M4 |
| Depends on | T113, T120, T206, T231, T234, T235, T248, T255, T266 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-7 |
| Security-sensitive | yes |

## Goal

Carry the T235 standard continuation through T255 issuance on the original exchange. Give the authenticated guest a way to request the minimal assigned field plan and receive the separate draft submission proof.

## Scope

Private modules and tests in packages/signing/src/guest-verification/, guest-proofs/ and guest-browser/ under the same src/ directory, plus docs/signing-draft-requests.md. Reuse the real T235 and T248 proof helpers and T255 contract. No SQL, existing isolated database fixture edits, shell changes, public exports, deployment, external calls or actual signing.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Keep the T235 internal acknowledgement and sealed behavior intact. Define a private broker result for the initiating standard signer only. Offer the field-plan proof only after verified consent and confirmed original T255 commit. On a failed continuation preserve the acknowledged consent without a proof. Never bootstrap from a copied result or a guessed identifier.
- [ ] Consume the genuine T248 field-plan command once. Check fresh independent authority, current disclosure, T231 pending consent, review, session, assignment and exact active predecessor. Rotate to the submission proof using T255. Require the original T113 commit and idle evidence, exact request and physical transaction and fresh matching committed projection before taking transient custody. Recheck cancellation and all bounds through delivery. Suppress an ambiguous or late proof and retire held state on every path.
- [ ] Specify closed same-origin private no-store replies and exclusive deadlines within T120 limits. Return only the ordered T248 plan projection and the appropriate next proof. Keep credentials, private row identifiers, field values and diagnostics out of URLs, storage and logs. No automatic replay or signature action.
- [ ] Exercise actual admitted requests, successful rotation and a rejected duplicate using synthetic adapters. Cover viewer and sealed denial, changed assignment, consent, review, session, tab, crossed or missing commit observations, expiry, interruption, rollback and lost replies. Document the exact broker and database assumptions for later qualification.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Connect the verified consent continuation to the assigned field plan without signing.

- in_progress — Link the original electronic consent continuation to committed field-plan and submission proofs. Preserve the separate signature confirmation.

- in_review — PR #658 at 2129437. Hosted run 53002776575 passed. Independent review assigned. Check original consent and proof rotation through delivery.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #658. Proof custody ends on stream pull, valid lease renewals fail and proof expiry can suppress the consent acknowledgement.

- changes_requested — Fix 1 assigned at 2129437. Keep custody through the transport write, allow valid renewals and preserve the acknowledged consent when preparation expires before headers.

- in_review — PR #658 at 7890e3c. Hosted run 53119103219 passed. Independent review assigned. Check interrupted delivery, renewed leases and consent acknowledgement at expiry.

- in_review — APPROVE. Round 2 on PR #658. Round 2 approved. The broker holds proofs through the transport write, accepts verified workload renewals and preserves consent on proof expiry. Production adapter qualification remains.

- done — PR #658 squash-merged at 47eb697. Round 2 approved. The broker holds proofs through the transport write, accepts verified workload renewals and preserves consent on proof expiry. Production adapter qualification remains.
