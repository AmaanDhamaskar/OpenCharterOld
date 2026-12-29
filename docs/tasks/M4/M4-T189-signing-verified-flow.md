# M4-T189 Bind a verified guest session to its original flow and fresh tab proofs

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T189-signing-verified-flow |
| Base | milestone/M4 |
| Depends on | T13, T36, T88, T110, T112, T120, T155, T166, T176 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Give the private credential worker a transition from one verified code-entry slot to session-stage proofs for the first protected request and logout. Keep the pending and verified stages distinct.

## Scope

Internal Node modules and tests under packages/signing/src/guest-proofs/ and docs/signing-verified-flow.md. Reuse T13, T155 and the T120 proof key and configuration. No database, browser response, new credential schemes, package exports, new dependencies, network, release or approval.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require the original T155 verify proof set against current code-entry state and the independent authenticated challenge and assignment. Match a T13 session to that exact scope and challenge at the verification time. Require the exact flow, origin, family, tenant, invitation, challenge, current generations, verification operation and session identity, key versions and deadlines. Keep the successful locked comparison, live authority and committed T112 receipt as separate required caller checks. No permission can follow from a session selector or from proof issuance.
- [ ] Create fresh session-stage tab and command proofs, scoped to the original flow and exact session. Support only a request to open the access notice and a separate logout at this stage. Use T120 domains and T155 canonical validation. Keep the T36 verifier in its existing custody. Separate one-use transient material from the durable verifier projection. Check the current command, session and browser binding with T13 and trusted live state. A session has its own exclusive expiry bounded by T120 and live authority. Never extend it on use.
- [ ] Use synthetic signer, viewer and sealed final-confirmation cases with the real credential and proof helpers. Check crossed tenant, assignment, purpose, attempt, session, command and tab, mixed generations, retired and expired parents, deadline equality, stale source proof, changed keys, malformed data and detached results. Keep all bearer material, codes and private data out of errors and assertions. Document the pending proof retirement, committed release and subsequent scope checks required at integration.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Prepare session-stage proofs before the private code verification transaction.

- in_progress — Bind session-stage tab and command proofs to the original verified challenge, flow and exact T13 session.

- in_review — PR #578 at b3847ce. Hosted run 52541123814 passed. Independent review assigned. Verify session-stage proof scope, lifetime and transient handling. CMS 52541123813 passed.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #578. Require the independently committed verifier projection at release.

- changes_requested — Fix 1 assigned at b3847ce. Match all installed proofs before one-use release and prove rejection consumes a detached holder for the same session.

- in_review — PR #578 at 75a8fec. Hosted run 52548796372 passed. Independent review assigned. Round 2 checks release against all three committed verifiers.

- in_review — APPROVE. Round 2 on PR #578. Round 2 approved. One-use release verifies all three proofs against the independently committed session projection.

- done — PR #578 squash-merged at a6f5d8a. Round 2 approved. One-use release verifies all three proofs against the independently committed session projection.
