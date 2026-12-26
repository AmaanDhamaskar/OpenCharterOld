# M3-T146 Protect worker authorization and reads for current Vault citations

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T146-vault-citation-dispatch |
| Base | milestone/M3 |
| Depends on | T139, T141, T144 |
| Requirements | AG-1, AG-9, REC-4, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Resolve finding 1 from [security audit round 3](../../reviews/M3-security.md). Current-only reviews must use the Agent safeguards on both sides of the web-to-worker boundary.

## Scope

apps/worker/src/worker-vault.ts, vault.ts, vault-auth.ts and directly related worker term review wiring, focused tests and docs/agent-readers.md. No edits to other operations, web, schema or Core.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Trace the currentOnly citation review from the Agent source route to the worker. Bind protected Auth and membership verification before dispatch, and use the guarded commit-only service client on all inherited RPCs, including any subsequent reauthorization. Never fall back to an ordinary client when a protected path is unavailable. Validate the operation and payload consistently. Keep ordinary Vault workflows and existing deadlines, response limits, authority, current-version and audit checks intact.
- [ ] Exercise the actual worker entry through the Vault route with synthetic credentials and mocked or loopback gateway requests. Show pre-dispatch refusal under unsafe TLS and diagnostics, including a settings change between Auth and service dispatch, and no partial response. Include successful guarded and standalone controls, including standalone use without procfs.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Worker-side fix for audit 3 finding 1.

- in_progress — Guard the worker side of current-only Vault citation review, including Auth and service requests.

- in_progress — PR #391 workspace checks continue. The repository-wide scanner flagged the T147 synthetic fixture. Rerun secret scanning after T147's correction.

- in_progress — PR #391 workspace verification continues. Full-history scan cleared on T147 at 663c28e. Recheck the failed secrets job on this PR.

- in_review — PR #391 at 252dd70. Hosted run 51893645965 passed. Independent review assigned. The scanner rerun passed. Check worker-side current-only citation authorization and RPC dispatch.

- in_review — APPROVE. Hosted run 51893645965 passed. Round 1 approved. Current Vault citations use protected Auth, membership and commit-only worker requests through final reauthorization.

- done — PR #391 squash-merged at bde3842. Round 1 approved. Current Vault citations use protected Auth, membership and commit-only worker requests through final reauthorization.
