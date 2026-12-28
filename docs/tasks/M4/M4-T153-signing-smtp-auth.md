# M4-T153 Require exact SMTP authentication evidence on the supported pin

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T153-signing-smtp-auth |
| Base | milestone/M4 |
| Depends on | T98, T119, T125, T152 |
| Requirements | SIG-2, SIG-7, SIG-9, SIG-10 |
| Security-sensitive | yes |

## Goal

Require exact T98 authentication on the supported worker dependency before qualifying a connection.

## Scope

Only private worker TypeScript and tests under apps/worker/src/signing/ and docs/signing-smtp-qualification.md. Use the exact T152 pin. In-memory synthetic tests only. No network send, credentials at rest, new dependencies or production wiring.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Build a fixed private custom authentication handler using the pinned contract for X-SIGNING-PLAIN. Require an already verified TLS profile, actual PLAIN advertisement, bounded eligible SASL inputs and the exact qualified one-line 235 completion through the callback. No fallback, automatic success, leaked command, reply or raw exception. Require separate integration on an actual verified connection before any activation.
- [ ] Test against synthetic in-memory contexts including missing PLAIN, malformed credentials and length bounds, non-TLS, wrong and multiline responses, unexpected success codes, callback errors, cancellation and duplicate settlement. Verify one command at most and closed failures. Document the pinned transport options, handler scope, licence and remaining real loopback qualification.
- [ ] Confirm the actual pinned custom handler and option declarations with the installed dependency. Preserve proof of the exact post-TLS advertisement and callback behavior for T126, including no fallback after a denial.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Complete the T125 handler qualification on the supported release.

- in_progress — Qualify the T98 exact PLAIN completion callback on Nodemailer 11.4.1 with synthetic in-memory tests only.

- in_review — PR #548 at 679d44f. Hosted run 52392464273 passed. Independent review assigned. Round 1 checks the exact T98 callback and cancellation on the supported client. No signing email enabled.

- changes_requested — Round 1 on PR #548. Round 1 requires ordering the login acknowledgment after the actual command on the verified connection and validating the boundaries with Zod.

- changes_requested — Fix 1 assigned at 679d44f. Require a per-connection write observation before accepting completion and parse bounded safe projections with Zod. No live transport.

- in_review — PR #548 at 60504dd. Hosted run 52399805046 passed. Independent review assigned. Round 2 checks the same-connection AUTH write ordering contract and closed Zod projections.

- in_review — APPROVE. Hosted run 52399805046 passed. Round 2 approved. The private callback requires verified TLS, post-TLS PLAIN and a complete write before the exact 235 reply. T126 must qualify the socket.

- done — PR #548 squash-merged at 9b641e0. Round 2 approved. The private callback requires verified TLS, post-TLS PLAIN and a complete write before the exact 235 reply. T126 must qualify the socket.
