# M4-T136 Match the exact Auth bearer to the broker session and issuer

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T136-signing-member-bearer |
| Base | milestone/M4 |
| Depends on | T87, T88, T109, T111 |
| Requirements | SIG-1, SIG-4, SIG-7, SIG-8, SIG-9 |
| Security-sensitive | yes |

## Goal

Check the member bearer inside the private worker against the verified Auth user and the broker's bound session before SQL eligibility.

## Scope

Private TypeScript and synthetic tests under apps/worker/src/signing/member/ and docs/signing-member-bearer.md. Use the qualified server transport boundary and T88. Do not add dependencies, public exports, routes, SQL, runtime configuration, real network access or a new authentication scheme.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use a fixed verified Auth user lookup for the exact submitted bearer at the configured origin through a narrowly typed private dependency. Inspect the pinned getUser contract and existing verified transport before defining the adapter. Reject an unavailable or inconsistent profile, redirect, timeout, cancellation, malformed reply or mismatched identity. No caller-selected URL, key, role, issuer or company. Do not refresh or replace credentials. Document what the mTLS broker, verified lookup and subsequent SQL session check each establish.
- [ ] Require exact T88 issuer, audience, role, bounded UUID subject and session, non-anonymous status and current JWT deadlines. Bind both verified user and session to the independent broker evidence. Validate bounded, unambiguous claim encoding, time values and units. Reject contradictory claims and enforce strict expiry after waits. Only consume claims of the very token Auth verified. Return the minimal frozen projection needed for T111 or a fixed denial. Keep credentials, raw Auth metadata and private errors out of diagnostics.
- [ ] Use synthetic Auth lookup tests for a normal verified session, identity substitutions, malformed claims, duplicate keys, stale sessions, issuer and time boundaries, non-anonymous checks, mutation during lookup, aborts, failures and diagnostic privacy. Assert no command or access results from the projection. Cover transport call count and the absence of credential forwarding to unconfigured destinations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Require the verified worker-side lookup before accepting a broker's member request.

- in_progress — Bind the verified member identity to its exact broker session and T88 Auth profile using synthetic lookups only.

- in_review — PR #621 at 9bb79d1. Hosted run 52790156916 passed. Independent review assigned. Check the pinned Auth contract, configured transport, session matching and bounded failure behavior.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #621. The public API key configuration accepts legacy elevated keys.

- changes_requested — Fix 1 assigned at 9bb79d1. Only allow a publishable key or an unambiguous legacy anon key. Test synthetic acceptance and denial before creating any transport.

- in_review — PR #621 at e4ae1f4. Hosted run 52798245322 passed. Independent review assigned. Check public key classification and rejection of elevated and ambiguous keys before transport creation.

- in_review — APPROVE. Round 2 on PR #621. Round 2 approved. Synthetic lookups verify exact member and session binding and deny elevated keys before transport creation.

- done — PR #621 squash-merged at d589353. Round 2 approved. Synthetic lookups verify exact member and session binding and deny elevated keys before transport creation.
