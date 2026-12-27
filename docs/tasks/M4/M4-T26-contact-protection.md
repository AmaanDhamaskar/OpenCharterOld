# M4-T26 Protect authoritative director contacts before review

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T26-contact-protection |
| Base | milestone/M4 |
| Depends on | T15 |
| Requirements | SIG-2, SIG-8, ROLE-5, REC-2 |
| Security-sensitive | yes |

## Goal

Preserve an administrator-established contact version independently of the delivery copy used by a reviewed envelope.

## Scope

Only internal packages/signing/src/director-contact.ts, related tests and helpers, the T15 mailbox schema if useful for reuse and docs/signing-contacts.md. Reuse shared encryption. Keep package exports, persistence, service wiring, authority checks and UI for later tasks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Protect exactly one strictly validated email with T15 syntax under the company key in a dedicated versioned domain. Authenticate company, person, immutable contact record and revision, evidence source version and key version. No affiliation or authority derived from submitted email. Keep contact metadata outside Agent and guest access.
- [ ] Given two independently resolved, authenticated contacts, enforce distinct conservatively compared mailboxes. Document allowed syntax, case comparison, alias limitations and required human confirmation that each belongs to the intended individual. Preserve the exact approved delivery spelling and deny a changed mailbox or revision, even when only case changes. Avoid plaintext or unkeyed mailbox indexes.
- [ ] Test purpose, key, tenant, person, record, evidence and version substitutions, duplicate mailboxes, tampering, malformed encodings, shared sealed key denial, cleanup and bounded fixed errors. Document live administration, sensitive access audits and separate immutable assignment binding under T15.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate governance contact provenance from per-envelope routing.

- in_progress — Protect exact authoritative director contact revisions separately from envelope delivery copies. Preserve mailbox spelling and reject duplicate director mailboxes.

- in_review — PR #441 at 6cb0f97. Hosted run 52044386629 passed. Independent review assigned. Check authority source, encryption domains, mailbox identity, equality on rotation and scoped cleanup.

- in_review — APPROVE. Hosted run 52044386629 passed. Round 1 approved. Protected authoritative director contacts and exact review equality checks are separate from envelope delivery copies.

- done — PR #441 squash-merged at a063ddd. Round 1 approved. Protected authoritative director contacts and exact review equality checks are separate from envelope delivery copies.
