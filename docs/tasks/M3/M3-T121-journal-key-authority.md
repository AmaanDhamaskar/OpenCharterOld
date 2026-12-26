# M3-T121 Authorize the existing wrapped company key for agent journals

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T121-journal-key-authority |
| Base | milestone/M3 |
| Depends on | T55, T77, T105 |
| Requirements | AG-1, AG-3, AG-5, AG-6, AG-9, ROLE-3 |
| Security-sensitive | yes |

## Goal

Allow the private worker to use the same wrapped key as Vault only under verified journal authority. Preserve the direct access denial in migration 00700.

## Scope

Migration 05210 after T105, rollback tests and docs/agent-journal-keys.md. No worker changes, direct key table grants, extra key storage, new secrets or application roles.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Provide service-only RPCs for the exact T17 interactive and T55 leased journal bindings. Use live T105 provenance, current session and grant for interactive reads, including historical runs. Verify the exact leased job, invocation fence, action and decision or sweep enrollment via T55. Return only the exact company and run identifiers and corresponding wrapped envelope. Check authority after waits. Never expose this capability to the browser.
- [ ] On the first eligible active invocation allow a validated wrapped candidate for a company that has no Vault key, preserving any concurrent winner exactly as in 00700. Never replace or rotate an existing envelope. Require original session for initialization by an interactive run and a verified active job for sweeps. Never provision a new key for existing encrypted journal data or through historical access. Handle lock ordering and check expiry at the point of release.
- [ ] Exercise fresh and pre-existing keys, exact reuse and a competing candidate, missing or malformed envelopes, cross-company and cross-run denial, restored grants, expired sessions, lost lease or fence, wrong decision, disabled enrollment, terminal read-only access and direct access denial across roles. Keep fixture data synthetic and all sensitive values out of diagnostics.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T120 reproduced migration 00700 denying the worker direct access to company_keys. T38 uses the same resolver. Preserve the denial and the one canonical company key.

- in_progress — Implement migration 05210 for the canonical wrapped company key with exact interactive and leased journal checks.

- in_review — PR #357 at 9bb6d57. Hosted run 51710398858 passed. Independent review assigned. Review service-only wrapped key access and first-use authority after waits.

- changes_requested — Round 1 on PR #357. Verify competing initialization and expiry during actual lock waits.

- changes_requested — Fix 1 assigned at 9bb6d57. Extend scripts/db/agent_job_history_race_cases.sh with separate connections and a dedicated fixture after the T103 assertions. Apply through 05210 there. Preserve the workflow and main race launcher.

- in_review — PR #357 at efb4ccb. Hosted run 51713956612 passed. Independent review assigned. Round 2 checks the Vault winner and session expiry while the journal waits for the same key.

- in_review — APPROVE. Hosted run 51713956612 passed. Round 2 approved. Private journal RPCs preserve the canonical Vault envelope and enforce expiry during contention.

- done — PR #357 squash-merged at c67295e. Round 2 approved. Private journal RPCs preserve the canonical Vault envelope and enforce expiry during contention.
