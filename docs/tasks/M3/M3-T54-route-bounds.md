# M3-T54 Bind verified billing ceilings to each configured model route

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T54-route-bounds |
| Base | milestone/M3 |
| Depends on | T06, T09 |
| Requirements | AG-7, INT-7 |
| Security-sensitive | yes |

## Goal

Give the model guard a conservative, explicitly configured upper bound per attempt, including provider additions and hidden output. Keep run limits independent.

## Scope

Internal packages/agent/src/models/settings modules and tests, .env.example with blank placeholders and docs/agent-model-settings.md. No changes to the public package exports, existing transport or provider adapters.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Accept a pair of worst-case billable input and output token counts for each route through private environment configuration. Use the same strict token units as T06. An absent pair keeps a route unavailable for actual calls while permitting existing offline configuration checks. Reject partial, malformed and ambiguous settings. Only an inherited full route may inherit the default bounds.
- [ ] Provide a helper that returns frozen evidence for T09 tied to the original validated route and task. Deny disabled, missing, copied or unverified settings. Test real T09 reservations against these values including over-budget and override cases. A run allowance or a character estimate cannot substitute for a billable ceiling.
- [ ] Document how the deployer verifies the maximum charged for a whole request including provider overhead, caches and reasoning. Unsupported billing schemes must remain disabled. T18 must deny before I/O without these bounds. T19 through T21 must keep requests within the verified route contract.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T06 configures run limits. T09 requires independent worst-case billing evidence for a single provider attempt.

- in_progress — Bind worst-case billing evidence to the selected provider, model and credential configuration. Exercise the reservation helper with verified bounds.

- in_review — PR #258 at b3372f8. Hosted run 49671478973 passed. Independent review assigned. Review paired deployment limits, verified route identity and denial of invalid or over-budget attempts.

- in_review — APPROVE. Hosted run 49671478973 passed. Round 1 approved. Verified independent route limits, frozen evidence and denial of excess spend. Each deployer must verify billable ceilings before use.

- done — PR #258 squash-merged at 69e905d. Round 1 approved. Verified independent route limits, frozen evidence and denial of excess spend. Each deployer must verify billable ceilings before use.
