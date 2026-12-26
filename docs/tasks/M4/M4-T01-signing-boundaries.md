# M4-T01 Define who can authorize, sign and receive an envelope

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T01-signing-boundaries |
| Base | milestone/M4 |
| Depends on | none |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-5, SIG-6, SIG-7, SIG-8, SIG-9, SIG-10, ROLE-3, ROLE-4, ROLE-5, REC-10, GOV-3, EQ-7 |
| Security-sensitive | yes |

## Goal

Give implementers a reviewable contract for the built-in signer, including where decrypted bytes can exist and which human decisions permit each effect.

## Scope

Write docs/decisions/0027-signing-boundaries.md and docs/signing.md. Cross-link existing decisions, grants and security constraints. Documentation only. Keep concrete library choices, wire schemas and product code for their own tasks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Trace draft, immutable exact review, recorded administrator send or share decision, fresh authority and source recheck, dispatch, verified guest, audited view, separate electronic consent and signature confirmation, finalization, certificate and authorized export. Specify ordered and parallel multi-document behavior, viewer-only secure send, revocation, expiry, retry, concurrent and partial failure handling. External providers stay disabled. No Agent effect.
- [ ] List the protected fields, principals and evidence for each transition. Use company-scoped RPCs, RLS, hashed purpose-limited guest credentials and codes, append-only events, idempotent receipts, trusted time and IP provenance. Cover leakage from logs, URLs, referrers, browser history, caches, proxies and diagnostics. Keep signing evidence distinct from configurable viewer analytics.
- [ ] Specify a default-off sealed path using direct browser input, out-of-band passphrase and encrypted artifacts only. Describe signed PDF digest handling without ever releasing document bytes or a decryption key to the server, and the risks of trusting a browser to present the right content. No generic certificate signing oracle. Exclude sealed material at ingestion from Vault, extraction, search, embeddings and Agent history. Document what metadata remains visible and how to avoid losing access.
- [ ] Map two verified directors to one scoped consent approval. Distinguish a pending grant proposal from the already posted award reviewed by M2. No duplicate issuance, implied ledger authorization or direct ledger mutation. Give concrete test cases for all four exit assertions and link each requirement to the proposed control.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Plan the signing trust boundaries before storage or delivery.

- in_progress — Define decisions, key boundaries, guest access, sealed delivery and record links. ADR 0027.

- in_review — PR #401 at 651662d. Hosted run 51948769822 passed. Independent review assigned. Verify authority, sealed digest approval, guest access and completion evidence.

- changes_requested — Round 1 on PR #401. Bind verified exports and required directors to exact records. Guest redemption and the provider contract need clarification.

- changes_requested — Fix 1 assigned at 651662d. Cover all four findings and the route change. Align the initial sealed profile with T03's common document scope and final candidate review by the administrator and required signers.

- in_review — PR #401 at 8a696c0. Hosted run 51952795161 passed. Independent review assigned. Round 2 checks the required directors, explicit guest redemption, exports against the issuance record and provider responsibilities.

- changes_requested — Round 2 on PR #401. The reviewed mailbox must belong to the required director in the authoritative record.

- changes_requested — Fix 2 assigned at 8a696c0. Bind each director and current contact version to the exact verified assignment, recheck through closure and deny mismatch or stale contacts. Preserve prior fixes.

- in_review — PR #401 at d9a9a42. Hosted run 51956632050 passed. Independent review assigned. Round 3 verifies exact appointment, person, contact revision and mailbox through the final transaction.

- in_review — APPROVE. Hosted run 51956632050 passed. Round 3 approved. The design requires authoritative director contact versions and exact export bindings. Implementation and runtime verification follow.

- done — PR #401 squash-merged at e631b23. Round 3 approved. The design requires authoritative director contact versions and exact export bindings. Implementation and runtime verification follow.
