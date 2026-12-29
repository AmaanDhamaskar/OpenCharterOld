# M4-T154 Issue the neutral landing proof and check guest command origins

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T154-signing-guest-landing |
| Base | milestone/M4 |
| Depends on | T13, T88, T109, T120 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Provide the fixed T120 broker checks shared by a neutral guest landing and its first explicit POST. Keep both guest authority and link material outside the broker proof.

## Scope

Private Node modules and tests in packages/signing/src/guest-browser/ and docs/signing-browser-requests.md. Keep key handling inside packages/signing. No new dependencies, package exports, routing, UI, deployment, database, network or changes to existing credentials.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Issue and verify only the specified gl1 format for start. Pin a canonical configured HTTPS origin, landing family, format, command and positive active key version. Bind the nonce and exclusive expiry with a dedicated key and unambiguous domain-separated encoding. Use Node randomness, bounded closed Zod inputs, exact canonical values and constant-time tag comparison as in T13. Enforce the five-minute ceiling at both boundaries. Isolate the broker key from worker material. Use fixed failures and never log inputs.
- [ ] Check the normalized authenticated ingress observation for the exact method, authority, Origin, path and Fetch Metadata rules on the T120 start, redeem, verify, resend, continue and logout routes. Reject duplicates before coalescing, path aliases, speculation and redirects. Require the exact gl1 header and closed landing family at start with no other body data. No generic URL routing. Return only a closed admission result. Never infer authority or release state from this check.
- [ ] Exercise synthetic /s and /v positives, wrong company origin and port, crossed family, ambiguity, extra or forbidden fields, bad encoding, changed or expired proof, key rotation, hostile values and repeated start proof use. Document the canonical spelling, MAC inputs, key provisioning and required ingress authentication, byte limits, abuse controls and remaining worker and browser checks. Update the ADR 0074 reference to accepted. Clarify the T120 round 2 note that only the named HttpOnly cookie can retain its bearer for its bounded lifetime. Keep invitations and codes transient and the landing shell disabled.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Implement the T120 broker boundary before the guest shell.

- todo — Implement T120 broker checks and clarify bounded cookie storage from the T120 review.

- in_progress — Check the T120 guest request origin and landing proof. Keep the broker and browser disabled pending worker integration.

- in_review — PR #555 at 151010d. Hosted run 52420443299 passed. Independent review assigned. Round 1 checks gl1 issuance, trusted origin and fixed route admission. CMS qualification 52420443295 passed.

- changes_requested — Round 1 on PR #555. Missing tab proof denial coverage on all post-start commands.

- changes_requested — Fix 1 assigned at 151010d. Check absent, duplicate, wrong-prefix and noncanonical tab headers against otherwise valid requests on all five routes.

- in_review — PR #555 at 88e4eeb. Hosted run 52426201082 passed. Independent review assigned. Round 2 checks tab-header denials on each post-start route. Native CMS run 52426201076 passed.

- in_review — APPROVE. Hosted run 52426201082 passed. Round 2 approved. Five-minute gl1 and six fixed guest requests require the configured origin. All post-start commands require the tab header.

- done — PR #555 squash-merged at 5a03d5a. Round 2 approved. Five-minute gl1 and six fixed guest requests require the configured origin. All post-start commands require the tab header.
