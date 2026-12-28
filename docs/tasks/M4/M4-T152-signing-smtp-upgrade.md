# M4-T152 Move the invitation mailer and signing tests to a supported SMTP client

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T152-signing-smtp-upgrade |
| Base | milestone/M4 |
| Depends on | T98, T101, T119, T125 |
| Requirements | SIG-2, SIG-7, SIG-9, SIG-10, INT-8 |
| Security-sensitive | yes |

## Goal

Replace the unsupported 10.x dependency with a supported release, keep workspace invitation behavior intact, and establish the same pin for private signing qualification.

## Scope

apps/web/package.json, apps/worker/package.json, pnpm-lock.yaml, web invitation-mail adapter and its tests, private worker signing-mail helper and tests, docs/signing-mail.md, docs/signing-smtp-qualification.md , docs/signing-delivery.md and proposed docs/decisions/0076-signing-smtp-client.md. A temporary read-only task-PR workflow .github/workflows/m4-t152-lockfile.yml may follow T101 to check official metadata and generate a scoped lockfile update. Remove it before review. No live mail, credentials, signing activation or unrelated upgrades.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Record the version choice in proposed ADR 0076. Preserve the existing age and licence gates. Check the current upstream release, official support, published security notices, registry integrity, Node compatibility, distribution licences and declarations before selecting the exact supported Nodemailer pin. Keep it a web dependency and worker development-only dependency. Use the package's supported types where provided. Maintain SPDX and required distribution notices. Verify the importer and minimal lockfile closure with pnpm and frozen installation.
- [ ] Confirm web invitation delivery still uses the configured server-only SMTP profile and original single-recipient link and protections. Preserve environment handling, explicit approval, existing timeouts, TLS and failure behavior. Test with synthetic fixtures using local isolated CI only. Keep the Agent and signing delivery out of the live path.
- [ ] Verify T119's complete message, callback, final reply and optional field rules against the exact new pin's actual API. Preserve existing denials and unknown outcomes. Adjust the private projections and tests if needed and cite pinned sources. Check the T98 authentication and abort contracts remain available for T153 and T126. If a contract cannot be supported, document the precise gap and leave the affected path disabled.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Use the T125 support evidence. Qualify the current supported pin before any signing connection.

- todo — Record the exact supported version, licence and compatibility in ADR 0076. Keep signing mail disabled.

- in_progress — Qualify the supported mail client for web invitations and private worker tests. Record ADR 0076 and keep signing mail disabled.

- in_review — PR #545 at c3c5dc9. Hosted run 52382333616 passed. Independent review assigned. Round 1 checks the supported pin, existing web profile, private callback and scoped resolution evidence.

- in_review — APPROVE. Hosted run 52382333616 passed. Round 1 approved. Nodemailer 11.4.1 qualified for web invitations and worker tests. Keep signing delivery disabled pending T153 and T126.

- done — PR #545 squash-merged at 0e9f3e7. Round 1 approved. Nodemailer 11.4.1 qualified for web invitations and worker tests. Keep signing delivery disabled pending T153 and T126.
