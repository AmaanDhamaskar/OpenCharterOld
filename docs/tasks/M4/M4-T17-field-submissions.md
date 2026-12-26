# M4-T17 Validate one signer's completed fields

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T17-field-submissions |
| Base | milestone/M4 |
| Depends on | T01, T14 |
| Requirements | SIG-1, SIG-3, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Give the recipient flow an unambiguous, bounded set of values for the five field kinds. A submission is a draft until the recipient explicitly confirms it.

## Scope

Internal platform-neutral packages/signing/src/field-submissions.ts, tests and docs/signing-fields.md. Consume T14. No public exports, database, credentials, rendering, transmission, approval, encryption or persistence. Keep the module safe to use inside the sealed browser.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind the exact trusted assignment and reviewed plan to one complete set of entries. Only the assigned signer may supply their signature, initials, date, text and checkbox inputs. Define a simple typed signature and unambiguous field rules. A field date is distinct from the trusted signing instant. A checkbox entry is distinct from electronic consent and signature confirmation.
- [ ] Use strict Zod validation and fixed bounds. Reject unknown, missing, duplicate, empty or ambiguous entries, forged fields, wrong types, invalid civil dates, unsupported control characters and any viewer-only submission. Never infer consent, signature authority or successful rendering from this check. Preserve reviewed values and use fixed error codes.
- [ ] Exercise all five kinds, multiple documents, ordered and parallel plans, changed assignments, immutable snapshots, malicious and oversized values, exact boundaries, wrong signer and secure-send denials. Explain which field fit and rendering checks remain downstream.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Bind all five entered field kinds to a single signer.

- in_progress — Validate the complete reviewed field set for one signer across both modes. Keep the submission separate from consent and signing authority.

- in_review — PR #423 at 626d2d4. Hosted run 52005736216 passed. Independent review assigned. Verify immutable review and signer binding, all five field kinds, safe failures and separation from consent.

- in_review — APPROVE. Hosted run 52005736216 passed. Round 1 approved. Drafts bind all five field types to one reviewed assignment. Consent, signing and visual fit checks remain separate.

- done — PR #423 squash-merged at 9dabf26. Round 1 approved. Drafts bind all five field types to one reviewed assignment. Consent, signing and visual fit checks remain separate.
