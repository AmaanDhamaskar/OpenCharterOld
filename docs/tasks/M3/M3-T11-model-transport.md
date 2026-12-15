# M3-T11 Limit provider requests to configured HTTPS destinations

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T11-model-transport |
| Base | milestone/M3 |
| Depends on | T06 |
| Requirements | AG-7, INT-7 |
| Security-sensitive | yes |

## Goal

Restrict worker model traffic to the selected provider without exposing credentials or user content in diagnostics.

## Scope

Internal packages/agent/src/models/transport modules and docs/agent-model-transport.md. Mock resolution and connections. No provider SDKs or real network in tests.

## May touch

Scope clarification for Node 24. Add allowImportingTsExtensions in packages/agent/tsconfig.json so local production imports can include the required .ts suffix. Exercise native Node loading.

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Construct destinations from trusted configuration only. Enforce HTTPS, expected origin and path, no URL credentials, redirects, query injection, proxy or private, link-local, loopback, reserved and mapped address access. Validate all DNS answers and pin the validated destination at connection with hostname and TLS verification intact. Keep authorization specific to one provider.
- [ ] Bound request and response bytes, time and cancellation across all stages. No hidden retries or telemetry. Return closed error codes. Test hostile URLs, DNS changes, private answers, decompression and stream errors, timeout, malformed JSON and redaction without making network calls.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Keep model transport independent of provider dialects.

- in_progress — Assigned configured HTTPS model transport. Pin DNS and TLS destinations and test deadlines and denial with mocked connections only.

- in_progress — Scope clarification for Node 24. Add allowImportingTsExtensions in packages/agent/tsconfig.json so local production imports can include the required .ts suffix. Exercise native Node loading.

- in_review — PR #255 at d4e59b5. Hosted run 49665490182 passed. Independent review assigned. Check configured destinations, TLS binding, cancellation, redacted failures and bounded replies. T53 covers exact JSON usage values.

- in_review — APPROVE. Hosted run 49665490182 passed. Round 1 approved. Verified configured HTTPS origins, DNS checks, TLS identity, size limits and cancellation. T53 follows with exact usage decoding.

- done — PR #255 squash-merged at 2abbcb1. Round 1 approved. Verified configured HTTPS origins, DNS checks, TLS identity, size limits and cancellation. T53 follows with exact usage decoding.
