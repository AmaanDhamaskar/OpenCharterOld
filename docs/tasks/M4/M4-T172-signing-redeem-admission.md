# M4-T172 Authenticate the exact guest start and invitation in the credential worker

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T172-signing-redeem-admission |
| Base | milestone/M4 |
| Depends on | T13, T87, T88, T120, T155, T156, T160, T162, T163, T166 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Carry one T166 redeem observation through T13 and T155 verification and the exact locked T162 admission. No authority to consume, issue or release follows from this check alone.

## Scope

Private Node modules and tests under packages/signing/src/guest-redemption/ and docs/signing-redeem-admission.md. Use narrow typed callbacks for the qualified flow metadata and admission commands, without a transport, database driver, SQL, role grants or live credentials. No public API, dependencies or activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Validate and own one closed T166 worker handoff. Require configured company, canonical origin, active generations, trusted time and exact cookie, tab, flow and redeem command forms. Use an independently loaded T156 start for this tenant and selector to determine the landing family. This lookup can read only pending flow metadata. Verify the T155 proofs against the exact start before any invitation lookup. Never infer the family from an invitation or accept it from the caller.
- [ ] Authenticate the T13 invitation before any invitation lookup. On the signer route require exactly one authenticated purpose in the T120 set, and on the viewer route only view. Deny sealed final confirmation at this initial-only boundary. Use T163 prepare for the locked T160 lookup. Supply only authenticated fields, trusted configuration and internally selected operation, command and challenge IDs and authority deadline. Recheck every returned start fact and T155 proof against this exact operation after waits. Pass the same pinned arguments, continuation, database time bounds and returned issuance to the worker continuation for the T162 admission and T163 issuance, all under the original locks. Reject mismatched or expired results and later key or context substitution. Keep invitation, cookie, proof and verifier material within the correct transient lane. Expose the checked private facts only to a single bounded in-transaction continuation. Abort on every failed or incomplete step. Document the remaining worker live authority checks before effects.
- [ ] Use actual T13, T154, T155 and T166 inputs for both families. Test absence of invitation lookup on failed proof, invalid invitation, stale time, wrong role, crossed tabs, changed generation or unsupported attempt. Exercise substituted private projections, expiry equality, teardown and repeated calls. Require fixed outcomes and data-free assertions.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check T13 and T155 on the same admitted redeem operation before any code issuance.

- todo — Check T160's returned projection before the T162 admission that repeats the locked checks.

- todo — Consume T163 prepare directly and keep its exact continuation private to this credential transaction.

- in_progress — Worker admission assigned against the approved T163 prepare and issuance boundary.

- in_review — PR #564 at b4bcf75. Hosted run 52465946262 passed. Independent review assigned. CMS 52465946293 passed. Review both landing families, worker proofs and locked T163 admission.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #564. An unused worker handle can retain the handoff beyond five seconds.

- changes_requested — Fix 1 assigned at b4bcf75. Start the single monotonic budget at handoff, tear down unused handles and prove no lookup occurs on late completion, even if timers have yet to run.

- in_review — PR #564 at 366e4b3. Hosted run 52471716046 passed. Independent review assigned. Round 2 covers the single custody deadline from handoff. CMS run 52471716057 passed.

- in_review — APPROVE. Round 2 on PR #564. Round 2 approved. One five-second deadline covers the entire handoff. Signer and viewer admissions verified.

- done — PR #564 squash-merged at 52466b3. Round 2 approved. One five-second deadline covers the entire handoff. Signer and viewer admissions verified.
