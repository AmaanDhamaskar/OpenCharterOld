# M4-T104 Verify a certificate change against the pinned offline owner identity

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T104-owner-decision-verification |
| Base | milestone/M4 |
| Depends on | T64, T103 |
| Requirements | SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Authenticate the exact T103 decision under the separately provisioned owner identity at the private control boundary.

## Scope

Only private verification helpers and tests under packages/signing/src/activation/ and docs/signing-owner-verification.md. Use ADR 0046 and T103. No new dependencies, public exports, production signing or private-key operations, hardware support, network, console, persistence or activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the documented Node platform verification API and exact canonical Ed25519 public key from independent read-only provisioning. Match the configured approval profile, owner and key identity, deployment, company and purpose. Enforce exact lengths, algorithms, encodings and one owned decision and signature snapshot. Reject unsupported policies, including required hardware proof, without fallback. Never resolve a trust anchor from an approval.
- [ ] Return only a verified immutable record for the next private decision checks or one fixed denial. Document what is authenticated and what requires the later live state, time, qualification, checkpoint and custody checks. Signature verification must confer no access to a key or authority for a workspace or envelope action.
- [ ] Use disposable in-memory platform-generated test credentials. Verify each T103 action and reject wrong signer, changed record or signature, conflicting independently configured identities, cross-deployment or cross-company replay, wrong purpose, unsupported profile, malformed key, malformed input and mutation. Keep test output free of credential, signature and decision data even on failure.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Verify the exact record before evaluating its eligibility.

- in_progress — Verify T103 against independent owner provisioning. Keep activation and signer credentials outside this task.

- in_review — PR #507 at 09fd0ea. Hosted run 52214205876 passed. Independent review assigned. Check independent provisioning, exact canonical scope and fixed denials for all five actions.

- in_review — APPROVE. Hosted run 52214205876 passed. Round 1 approved. Exact T103 authentication is bound to independent owner identity and company scope. Activation remains separately gated.

- done — PR #507 squash-merged at eb7585f. Round 1 approved. Exact T103 authentication is bound to independent owner identity and company scope. Activation remains separately gated.
