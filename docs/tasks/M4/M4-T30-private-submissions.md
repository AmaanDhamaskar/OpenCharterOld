# M4-T30 Keep each sealed signer’s private submission separate from the shared PDFs

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T30-private-submissions |
| Base | milestone/M4 |
| Depends on | T17, T20 |
| Requirements | SIG-1, SIG-3, SIG-5, SIG-7 |
| Security-sensitive | yes |

## Goal

Allow the submitting signer and the authorized assembler to verify the signer’s private inputs. A participant with only the common envelope passphrase cannot read those records.

## Scope

Browser-only internal packages/signing/src/sealed/ modules and tests, docs/signing-private-fields.md and proposed decision 0038. Follow decisions 0032, 0033 and 0036. Use established Web Crypto and existing helper conventions. No package exports, backend secrets, exchange endpoints, database, UI or transport.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use an independent browser-held high-entropy secret per signer for the private field context and any private commitment openings, shared only out of band with the authorized assembler. Bind authenticated context to exact tenant, envelope, review, assignment, approved assembler identity and immutable submission. Distinguish these records from all existing purposes including profile 1 field submissions. Never derive the secret from the common passphrase or enable server recovery.
- [ ] Validate exact submitted fields and bounds before expensive work. Require fresh parameters and nonces, authenticated opening under caller-resolved context and safe fixed failures. Avoid persistent browser storage. Document custody, independent handoff, reuse prevention, loss and replacement rules, visible marks versus private inputs and later audited authorization checks.
- [ ] Test separate synthetic signer and assembler round trips, denials with common key alone, wrong assignment, assembler, review, resource, opening, envelope, tenant, secret or profile, malformed input and cleanup of owned byte buffers. Verify no capability for a holder of shared documents to request other signers’ private resources is introduced.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Apply the separate key requirement from T11 review to private input records.

- todo — Bind the designated assembler from the approved review into the private submission context.

- in_progress — Protect private field submissions with a separate signer secret and the approved assembler identity in decision 0038. Keep shared PDF and private submission domains distinct.

- in_review — PR #439 at cea07cc. Hosted run 52040396639 passed. Independent review assigned. Verify profile 3 context, signer-specific secret custody, cross-purpose denials, field validation, limits and cleanup.

- in_review — APPROVE. Hosted run 52040396639 passed. Round 1 approved. Sealed profile 3 protects each signer’s values and openings. Include a fixed compatibility fixture in browser integration.

- done — PR #439 squash-merged at 3a6cb26. Round 1 approved. Sealed profile 3 protects each signer’s values and openings. Include a fixed compatibility fixture in browser integration.
