# M4-T275 Protect authoritative grant signer mailboxes independently of delivery

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T275-signing-grant-contact |
| Base | milestone/M4 |
| Depends on | T15, T26, T51, T89, T236 |
| Requirements | SIG-1, SIG-4, SIG-8 |
| Security-sensitive | yes |

## Goal

Give each authorized signatory a protected contact with an identity distinct from a director contact, an OCF contact and the eventual reviewed delivery copy. Follow ADR 0060.

## Scope

Private grant contact module and tests under packages/signing/src/ and docs/signing-grant-contacts.md. Use the shared payload cipher, T26 conventions and T15 mailbox rules. No public API, new crypto primitives, persistence, send or administration effects.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the existing company key profile with an independent versioned grant-contact purpose and authenticated context. Bind company, person, authoritative mailbox binding, record, immutable revision, evidence version and key version exactly. Validate bounded closed inputs. Preserve exact spelling. Keep keys and mailbox contents private, clear owned plaintext buffers and return fixed failures.
- [ ] Test round trips, exact spelling and limits, malformed mailbox and wrapper, crossed company, person, binding, evidence, version and key, tampering and attempted interchange with a T26 director contact or T15 delivery copy. Use disposable generated keys. Check mutation and failure privacy.
- [ ] Document the protected format, independent administration evidence, duplicate checks, custody, key rotation, withdrawal and separate authorization and audit needed before use. An OCF recipient alone confers no signing authority.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Protect grant contacts before comparing any reviewed recipient copies.

- in_progress — Use the shared cipher and a separate protected grant contact context for each authorized individual.

- in_review — PR #665 at 57ee63b. Hosted run 53152638352 passed. Independent review assigned. Verify independent grant context, exact mailbox spelling and clearing of plaintext buffers.

- in_review — APPROVE. Round 1 on PR #665. Round 1 approved. Exact context, separation and buffer cleanup passed. The unrelated import boundary test exceeded five seconds on the first rerun.

- done — PR #665 squash-merged at b6c754d. Round 1 approved. Exact context, separation and buffer cleanup passed. The unrelated import boundary test exceeded five seconds on the first rerun.
