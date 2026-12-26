# M3-T144 Isolate credentialed Agent HTTPS from the global pool

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T144-agent-verified-fetch |
| Base | milestone/M3 |
| Depends on | T138 |
| Requirements | AG-1, AG-5, AG-9, ROLE-4 |
| Security-sensitive | yes |

## Goal

Provide one reusable Node-only request path for the [T139 finding](../../reviews/tasks/M3-T139.md) and related Agent reads. Node can reuse an earlier pooled connection even after certificate verification has been re-enabled.

## Scope

New modules under packages/core/src for a narrowly scoped Agent Supabase fetch helper, the Node-only export in packages/core/package.json, dedicated tests and docs/agent-https.md. Leave the existing diagnostic guard and all application clients unchanged. No browser exports, general purpose HTTP client or dependencies.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Confirm native cancellation state before trusting a signal. Reject malformed or shadowed signals with a fixed error before any request. Use trusted cancellation state during dispatch, stream handling and cleanup. Never propagate an accessor exception, cause or raw abort reason.
- [ ] Test a signal prototype without native state, a throwing override and genuine cancellation before and after dispatch. Preserve SDK compatibility, deadlines and previously verified protections.
- [ ] Use the T138 diagnostics guard before dispatch and reject insecure ambient TLS for HTTPS. Use a fresh, explicitly certificate- and hostname-verified native HTTPS request independent of all global pools, with no redirects, caching or retries. Limit destinations to caller-configured HTTPS or existing 127.0.0.1 HTTP development endpoints. Preserve ordinary local fetch behavior for the latter. Avoid logging request information, returning raw errors or exposing secrets.
- [ ] Provide a documented, fetch-compatible surface for the actual Supabase Auth and Data API inputs used by the worker and web, including URL and string inputs, GET and JSON POST, headers and abort signals. Preserve statuses, response headers and streaming byte limits imposed by consumers. Fail closed for unsupported inputs. Request identity encoding, reject unexpected content coding and clean up on cancellation, abort or incomplete replies. Keep the new API Node-only and narrowly scoped.
- [ ] Test with synthetic local peers and mocks. Warm the default pool without credentials against an untrusted HTTPS peer with certificate verification disabled in isolation. Restore verification and demonstrate that no protected request reaches it. Check verified success, refusal under unsafe settings, redirect denial, response and cancellation behavior. Generate and discard any ephemeral keys without logging or committing them.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Shared prerequisite for T139 and related credentialed Agent transports. Keep peer verification independent of prior connections.

- in_progress — Provide and test a reusable verified transport for T139 and the other Agent clients.

- in_review — PR #388 at 5ac85a8. Hosted run 51851427291 passed. Independent review assigned. Verify TLS isolation, caller compatibility, cancellation and failure behavior.

- changes_requested — Round 1 on PR #388. Reject unsupported request options including inherited and non-enumerable properties.

- changes_requested — Fix 1 assigned at 5ac85a8. Validate and snapshot options at the Zod boundary and test both unsupported forms without dispatch. Preserve SDK inputs and redaction.

- in_review — PR #388 at 63129f5. Hosted run 51855575258 passed. Independent review assigned. Verify options validation, credential isolation and compatibility in round 2.

- changes_requested — Round 2 on PR #388. Reject non-ASCII methods before normalization.

- changes_requested — Fix 2 assigned at 63129f5. Enforce ASCII HTTP methods before normalization. Test malformed and valid forms and confirm the rest of the input boundary handles unsupported requests safely.

- in_review — PR #388 at 6484577. Hosted run 51859416423 passed. Independent review assigned. Verify the ASCII method fix and assess signal validation and fixed failure handling at the callback boundary.

- changes_requested — Round 3 on PR #388. The error handler can read an invalid signal twice and surface a raw exception.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I checked the full PR and both fixes at 6484577. Method and options validation pass, but the failure path still consults an unverified signal accessor. Keep #388 open and reassign signal validation and redaction for a fresh review.

- in_review — PR #388 at ddb5cb1. Hosted run 51863621581 passed. Independent review assigned. Round 4 checks cancellation, fixed failures and prior coverage on the rewritten task.

- changes_requested — Round 4 on PR #388. Check native URL state before reading the destination.

- changes_requested — Rewritten task fix 1 assigned at ddb5cb1. Reject URL lookalikes before dispatch, validate configured origin and check other object conversions such as native Headers for the same class of error. Preserve valid Supabase requests and all protections.

- in_review — PR #388 at a155a2a. Hosted run 51868866677 passed. Independent review assigned. Round 5 checks native URL and header validation and prior protections.

- in_review — APPROVE. Hosted run 51868866677 passed. Round 5 approved. Each protected HTTPS request verifies its peer on a fresh connection. All four validation findings closed.

- done — PR #388 squash-merged at d9db78d. Round 5 approved. Each protected HTTPS request verifies its peer on a fresh connection. All four validation findings closed.
