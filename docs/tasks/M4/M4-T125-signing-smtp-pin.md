# M4-T125 Pin the existing SMTP client for private delivery qualification

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | in_progress |
| Branch | task/M4-T125-signing-smtp-pin |
| Base | milestone/M4 |
| Depends on | T98, T101, T109 |
| Requirements | SIG-2, SIG-7, SIG-9, SIG-10 |
| Security-sensitive | yes |

## Goal

Make the exact SMTP client and its declarations available to the worker's private signing tests and demonstrate the T98 custom handler contract with synthetic inputs.

## Scope

Only apps/worker/package.json, pnpm-lock.yaml, private signing fixture tests under apps/worker/src/signing/ and docs/signing-smtp-qualification.md. Use the existing pinned Nodemailer and declaration versions after checking official package sources, advisories and licence terms. No network send, credentials or production wiring. For a lockfile refresh only, a temporary read-only task-PR workflow .github/workflows/m4-t125-lockfile.yml may follow T101. Remove it before review.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Add development-only dependencies in the worker matching the reviewed web pin and reviewed T98 API. Reuse existing lock identities and limit all changes to the scoped importer and necessary dependency closure. Check registry integrity, distribution notices, licences and version status. If the existing pin is no longer suitable, leave delivery disabled, document evidence and report the exact required follow-up before selecting another version.
- [ ] Build a fixed private custom authentication handler using the pinned contract for X-SIGNING-PLAIN. Require an already verified TLS profile, actual PLAIN advertisement, bounded eligible SASL inputs and the exact qualified one-line 235 completion through the callback. No fallback, automatic success, leaked command, reply or raw exception. Require separate integration on an actual verified connection before any activation.
- [ ] Test against synthetic in-memory contexts including missing PLAIN, malformed credentials and length bounds, non-TLS, wrong and multiline responses, unexpected success codes, callback errors, cancellation and duplicate settlement. Verify one command at most and closed failures. Document the pinned transport options, handler scope, licence and remaining real loopback qualification.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Qualify the T98 callback behavior before introducing any network path.

- in_progress — Pin the reviewed client for private worker tests and qualify the T98 callback with synthetic inputs. Keep deployment disabled.
