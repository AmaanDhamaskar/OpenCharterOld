# M4-T126 Exercise one private SMTP submission against an isolated TLS peer

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T126-signing-smtp-loopback |
| Base | milestone/M4 |
| Depends on | T98, T119, T125, T153 |
| Requirements | SIG-1, SIG-2, SIG-5, SIG-7, SIG-9, SIG-10 |
| Security-sensitive | yes |

## Goal

Test the private transport on the pinned library with synthetic messages and a controlled local relay. Keep real submission disabled.

## Scope

Internal test-only transport and tests under apps/worker/src/signing/ and docs/signing-smtp-qualification.md. Use only isolated disposable loopback listeners, synthetic in-memory messages and ephemeral test certificates. Keep private key material in memory only. No deployed service, new dependencies, permanent credentials, internet call, production relay, persistent mail, SQL or user data.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the T119 envelope and templates, the T152 supported client, the T153 exact login gate and a fresh unpooled transport with fixed sender, recipient, local profile, absolute deadline and cancellation. Confine network access to the test relay. Verify certificates and hostname for implicit TLS and STARTTLS. Require a post-TLS PLAIN advertisement and exact authentication success before MAIL FROM on the very same session. Require T153's independent write observation on that connection. Verify that the complete AUTH command precedes every byte of its reply and that uncertain ordering cannot authorize MAIL FROM. Disable all fallback, logging and local or remote resource loading.
- [ ] Prove one recipient, one message, one connection and no automatic resubmission. Observe the final response after DATA and feed the actual result to T119. Test success, missing or failed TLS, missing post-TLS PLAIN, unexpected 2xx authentication, rejected recipient, stalled session, abort, lost final reply and unknown settlement. Check the actual counts and socket closure. Require no envelope or credential transmission where prohibited. Never emit sensitive values including through failure output.
- [ ] Keep the full qualification deterministic, time bounded and offline. Document remaining authority, custody, process termination, activation, relay configuration, Mailpit and browser gates. No test path can enable a deployed relay.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Confirm the real SMTP wire behavior and denial paths with a synthetic local peer.

- todo — Also depends on M4-T153. Use the supported T152 pin and T153 handler.

- todo — Exercise T119, T152 and T153 on the isolated TLS peer.

- todo — Verify T153 write ordering and TLS evidence on the actual isolated socket before envelope admission.

- in_progress — Qualify the private mailer with an isolated loopback TLS peer, including the T153 socket write observation. No live delivery.

- in_progress — PR #552 in progress. Keep synthetic key generation and the relay strictly in memory.

- in_review — PR #552 at dc4258b. Hosted run 52408363880 passed. Independent review assigned. Round 1 checks isolated SMTP, authentication write ordering, classification and socket closure.

- changes_requested — Round 1 on PR #552. Exercise reply ordering during an incomplete write and detect partial input at shutdown.

- changes_requested — Fix 1 assigned at dc4258b. Prove denial in the armed observation window and check for partial SMTP commands on the disposable peer.

- in_review — PR #552 at 61dc594. Hosted run 52414197666 passed. Independent review assigned. Round 2 checks the reply that begins during AUTH and partial inputs on closure.

- in_review — APPROVE. Hosted run 52414197666 passed. Round 2 approved. Isolated peer tests cover implicit TLS and STARTTLS, split replies and partial command counts. Live delivery is disabled.

- done — PR #552 squash-merged at ce3e6ba. Round 2 approved. Isolated peer tests cover implicit TLS and STARTTLS, split replies and partial command counts. Live delivery is disabled.
